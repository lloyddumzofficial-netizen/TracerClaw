import { NextResponse } from "next/server";
import { adminSupabase as db } from "@/lib/supabase";
import { enforceRateLimit } from "@/lib/rateLimit";
import { isOwnedStorageUrl } from "@/lib/ssrf";
import { checked, readGarmentCrop, settleGarmentPairFailure } from "@/server/garmentPair";
import { launchGarmentPair } from "@/server/garmentPairLauncher";
import { launchGarmentPairFinish } from "@/server/garmentPairFinishLauncher";

const uuid = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;
const json = (body, status) => NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const [nodeMajor, nodeMinor] = process.versions.node.split(".").map(Number);
const localRuntimeUnsupported = process.env.NODE_ENV === "development" &&
  (nodeMajor < 22 || (nodeMajor === 22 && nodeMinor < 13));

async function getOwner(request) {
  const token = request.headers.get("authorization")?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  return error ? null : data.user?.id;
}

async function getPair(owner, id, bySide = false) {
  const project = checked(await db.from("projects").select("id").eq("id", id).eq("user_id", owner).maybeSingle());
  if (!project) return null;
  const query = db.from("garment_pairs").select("*");
  return checked(await (bySide
    ? query.or(`front_project_id.eq.${id},back_project_id.eq.${id}`)
    : query.eq("project_id", id)).maybeSingle());
}

export async function POST(request) {
  try {
    const owner = await getOwner(request);
    if (!owner) return json({ error: "Sign in to generate artwork." }, 401);
    if (localRuntimeUnsupported) return json({ error: "Restart the local server with Node.js 22.13 or later to start extraction." }, 503);
    const { id, name, mode, front, back } = await request.json().catch(() => ({}));
    if (typeof id !== "string" || !uuid.test(id)) return json({ error: "Invalid project ID." }, 400);
    let pair = await getPair(owner, id);
    if (!pair) {
      if (process.env.GARMENT_PAIR_ENABLED !== "1" && process.env.NODE_ENV !== "development") {
        return json({ error: "Front + Back generation is not available yet." }, 503);
      }
      if (!process.env.FAL_KEY) return json({ error: "Extraction is temporarily unavailable." }, 503);
      const limit = await enforceRateLimit({ namespace: "api:garment-pair:user", identifier: owner, max: 3, window: "60 s", windowMs: 60000 });
      if (!limit.success) return limit.response;
      const promptMode = mode === "mockup_erase" ? "ERASE_LOGOS" : mode === "mockup_preserve" ? "PRESERVE_LOGOS" : null;
      if (!promptMode || typeof front !== "string" || typeof back !== "string" || front === back ||
        ![front, back].every(url => isOwnedStorageUrl(url, { userId: owner }))) {
        return json({ error: "Upload a valid Front and Back crop." }, 400);
      }
      try { await Promise.all([readGarmentCrop(front), readGarmentCrop(back)]); }
      catch { return json({ error: "One of the crops could not be read. Try cropping it again." }, 400); }
      const result = checked(await db.rpc("claim_garment_pair", {
        owner_id: owner, workspace_id: id, front_crop: front, back_crop: back,
        project_name: typeof name === "string" ? name.trim().slice(0, 100) || "Untitled Design" : "Untitled Design",
        request_key: id, prompt_mode: promptMode,
      }));
      if (result.status === "insufficient_credits") return json({ error: "You need 2 Claws to generate both sides." }, 402);
      pair = result.pair;
      if (!pair) return json({ error: "The paired project could not be created." }, 409);
    }
    try {
      await launchGarmentPair(pair);
    } catch (error) {
      // The pair and its billing attempts have already been committed.
      // Open that same project so polling and the watchdog can retry startup.
      console.warn("[Garment pair] Startup will retry", error?.code || error?.name);
    }
    return json({ id }, 202);
  } catch (error) {
    console.error("[Garment pair] Could not start", error?.code || error?.name);
    if (["PGRST202", "PGRST205", "42883", "42P01"].includes(error?.code)) {
      return json({ error: "Front + Back database setup is unavailable. Check migration 047 on the configured Supabase project." }, 503);
    }
    return json({ error: "Could not confirm startup. Retry Generate both to resume this request." }, 503);
  }
}

export async function GET(request) {
  try {
    const owner = await getOwner(request);
    if (!owner) return json({ error: "Sign in to view these results." }, 401);
    const params = new URL(request.url).searchParams;
    const sideId = params.get("sideId");
    const id = sideId || params.get("id");
    if (!uuid.test(id || "")) return json({ error: "Invalid project ID." }, 400);
    const pair = await getPair(owner, id, Boolean(sideId));
    if (!pair) return json({ error: "Paired project not found." }, 404);
    if (sideId) return json({ pairId: pair.project_id }, 200);
    if (!pair.workflow_run_id && !localRuntimeUnsupported) await launchGarmentPair(pair);
    const attempts = checked(await db.from("generation_attempts").select("id,status,result_url,error_code,updated_at").eq("user_id", owner)
      .in("id", [pair.front_attempt_id, pair.back_attempt_id]));
    const projects = checked(await db.from("projects").select("id,trace_type,original_image_url,generated_image_url,upscaled_image_url,svg_url")
      .eq("user_id", owner).in("id", [pair.front_project_id, pair.back_project_id]));
    await Promise.all(attempts.filter(attempt => attempt.status === "processing" &&
      ["REVIEW_REQUIRED", "REFUND_PENDING"].includes(attempt.error_code)).map(async attempt => {
      try {
        attempt.status = await settleGarmentPairFailure(attempt.id);
      } catch (error) {
        console.warn("[Garment pair] Refund will retry", error?.code || error?.name);
      }
    }));
    const sides = ["front", "back"].map(side => {
      const attempt = attempts.find(row => row.id === pair[`${side}_attempt_id`]);
      const projectId = pair[`${side}_project_id`];
      const project = projects.find(row => row.id === projectId);
      const refundPending = attempt?.status === "processing" && ["REVIEW_REQUIRED", "REFUND_PENDING"].includes(attempt.error_code);
      const finishFailed = attempt?.error_code === "PAIR_FINISH_FAILED";
      const finishStage = attempt?.status === "completed" && project && !project.svg_url && !finishFailed
        ? project.upscaled_image_url ? "step3" : "step2"
        : null;
      return { side, status: refundPending ? "refund_pending" : attempt?.status, url: attempt?.result_url || project?.generated_image_url,
        projectId, project, finishStage, finishFailed };
    });
    if (!localRuntimeUnsupported && attempts.every(attempt => attempt.status !== "processing") && sides.some(side => side.finishStage)) {
      try {
        await launchGarmentPairFinish(pair.front_attempt_id, pair.back_attempt_id);
      } catch (error) {
        console.warn("[Garment pair] Automatic finishing will retry", error?.code || error?.name);
      }
    }
    return json({ pairId: pair.project_id, sides }, 200);
  } catch (error) {
    console.error("[Garment pair] Status unavailable", error?.code || error?.name);
    return json({ error: "Could not read paired results." }, 503);
  }
}
