import { NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase";
import { enforceRateLimit } from "@/lib/rateLimit";
import { uploadToR2 } from "@/lib/cloudflare";
import { resolveImageUploadLimit } from "@/lib/uploadLimits";
import {
  fetchWithSSRFProtection,
  getAllowedStorageHosts,
  isOwnedStorageUrl,
  normalizeUserImageUrl,
  validateUrlForSSRF,
} from "@/lib/ssrf";
import { logger } from "@/lib/logger";
import { UPSCALE_ENDPOINT, getUpscaleInputError, getUpscaleTier, buildUpscaleJobMarker, parseUpscaleJobMarker } from "@/lib/standaloneUpscale";
import { readUpscaleJob, refundUpscaleJob, settleUpscaleJob, upscaleJobSnapshot, UPSCALE_JOB_FIELDS } from "@/server/upscale/jobs";

export const runtime = 'nodejs';
// 60s, not 30s: the completed result is now downloaded from the provider and
// re-uploaded to R2 before it is recorded, which needs headroom on large output.
export const maxDuration = 60;

function isAiGenerationConfigured() {
  return Boolean(process.env.FAL_KEY);
}

async function getAuthenticatedUser(request) {
  const authHeader = request.headers.get('authorization');
  if (!authHeader) {
    return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  }

  const token = authHeader.replace('Bearer ', '').trim();
  const { data: { user }, error: authError } = await adminSupabase.auth.getUser(token);
  if (authError || !user) {
    return { error: NextResponse.json({ error: 'Unauthorized: invalid session' }, { status: 401 }) };
  }

  return { user };
}

export async function POST(request) {
  let userId;
  let projectId;
  let creditDeducted = false;
  let queuedRequestId;
  let resolution;
  try {
    const { user, error: authResponse } = await getAuthenticatedUser(request);
    if (authResponse) return authResponse;
    userId = user.id;

    const rateLimit = await enforceRateLimit({
      namespace: "api:upscale:user",
      identifier: userId,
      max: 3,
      window: "60 s",
      windowMs: 60_000,
    });
    if (!rateLimit.success) return rateLimit.response;

    const body = await request.json();
    const { imageUrl, idempotencyKey } = body;
    resolution = body.resolution;
    const projectName = typeof body.projectName === "string" ? body.projectName.trim().slice(0, 100).trimEnd() : "";

    if (!imageUrl) {
      return NextResponse.json({ error: "Missing imageUrl" }, { status: 400 });
    }
    const requestKey = String(idempotencyKey || "").trim();
    if (!requestKey || requestKey.length > 120) {
      return NextResponse.json({ error: "Missing or invalid idempotency key" }, { status: 400 });
    }
    const existing = await adminSupabase.from("projects").select(UPSCALE_JOB_FIELDS)
      .eq("user_id", userId).eq("trace_type", "upscale").eq("client_request_id", requestKey).maybeSingle();
    if (existing.error) throw existing.error;
    if (existing.data) {
      return NextResponse.json({ success: true, projectId: existing.data.id, ...upscaleJobSnapshot(existing.data) });
    }
    if (typeof resolution !== "string" || !getUpscaleTier(resolution)) {
      return NextResponse.json({ error: "Choose 2K or 4K to start a new upscale.", retryable: false }, { status: 400 });
    }

    const finalImageUrl = normalizeUserImageUrl(imageUrl, new URL(request.url).origin);
    if (!isOwnedStorageUrl(finalImageUrl, { userId }) || !(await validateUrlForSSRF(finalImageUrl, { allowedHosts: getAllowedStorageHosts() }))) {
      return NextResponse.json({ error: "Invalid or unauthorized image URL" }, { status: 400 });
    }

    const sharp = (await import('sharp')).default;
    let sourceMeta, source;
    try {
      const fetched = await fetchWithSSRFProtection(finalImageUrl, {
        allowedHosts: getAllowedStorageHosts(),
        maxBytes: resolveImageUploadLimit(),
        allowedContentTypes: ['image/'],
      });
      source = sharp(fetched.buffer, { limitInputPixels: 67_108_864 });
      sourceMeta = await source.metadata();
    } catch (measureErr) {
      console.warn('[API Upscale] Could not read source image:', measureErr.message);
      sourceMeta = null;
    }

    if (!sourceMeta?.width || !sourceMeta?.height) {
      return NextResponse.json({ error: "Could not read that image. Please try another file.", retryable: false }, { status: 400 });
    }

    const { width, height } = sourceMeta.autoOrient || sourceMeta;
    const inputError = getUpscaleInputError(width, height, resolution);
    const convertToPng = sourceMeta.format === "gif" || (sourceMeta.format === "heif" && sourceMeta.compression === "av1");
    if (inputError || (sourceMeta.pages || 1) > 1 || (!convertToPng && !["png", "jpeg", "webp"].includes(sourceMeta.format))) {
      return NextResponse.json({
        error: inputError || "Choose a still PNG, JPG, WebP, AVIF or GIF. Animated images aren't supported.",
        code: "UPSCALE_INPUT_LIMIT",
        retryable: false,
      }, { status: 400 });
    }

    if (!isAiGenerationConfigured()) {
      logger.error("[API Upscale] AI provider is not configured; refusing to charge", { userId });
      return NextResponse.json({
        error: "AI processing is temporarily unavailable. Please try again shortly.",
        code: "AI_PROVIDER_UNAVAILABLE",
      }, { status: 503 });
    }

    // Small inputs can yield only a 2×/4× result below the selected tier.
    // Prepare one lossless working copy, retaining the original in the project.
    let prepared;
    const needsResize = Math.max(width, height) < 1024;
    if (needsResize || convertToPng) {
      try {
        source.autoOrient();
        if (needsResize) source.resize({ width: 1024, height: 1024, fit: "inside" });
        prepared = await source.png().toBuffer();
      } catch {
        return NextResponse.json({ error: "Could not prepare this image. Try exporting it as a PNG.", retryable: false }, { status: 400 });
      }
    }

    logger.info("[API Upscale] Plan", {
      source: `${sourceMeta.width}x${sourceMeta.height}`,
      endpoint: UPSCALE_ENDPOINT,
      resolution,
    });

    const { data: claimRows, error: claimErr } = await adminSupabase
      .rpc('claim_upscale_credits', {
        target_user_id: userId,
        source_image_url: finalImageUrl,
        request_key: requestKey,
        target_resolution: resolution,
      });

    if (claimErr) {
      throw new Error(`Failed to claim upscale charge: ${claimErr.message}`);
    }

    const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
    if (claim?.status === 'insufficient_credits') {
      return NextResponse.json({ code: "INSUFFICIENT_UPSCALE_CREDITS", error: "Add Upscale Credits to continue." }, { status: 403 });
    }
    if (!claim?.project_id) {
      throw new Error("Failed to claim upscale request.");
    }
    projectId = claim.project_id;
    if (claim.status === 'already_claimed') {
      const project = await readUpscaleJob(adminSupabase, projectId, userId);
      if (!project) throw new Error("Upscale request not found");
      return NextResponse.json({ success: true, projectId, ...upscaleJobSnapshot(project) });
    }

    creditDeducted = true;

    // Process via fal.ai
    if (!process.env.FAL_KEY) throw new Error("FAL_KEY missing");
    const { fal } = await import("@fal-ai/client");

    const providerUrl = prepared
      ? await uploadToR2(prepared, `projects/${projectId}/upscale_input.png`, "image/png")
      : finalImageUrl;
    if (!providerUrl) throw new Error("Could not store the prepared image.");
    const queued = await fal.queue.submit(UPSCALE_ENDPOINT, {
      input: {
        image_urls: [providerUrl], resolution, output_format: "png",
      },
    });

    if (!queued?.request_id) {
      throw new Error("Upscaler failed to queue the request.");
    }
    queuedRequestId = queued.request_id;

    // A brief DB failure after provider submission must not trigger a second
    // submission/refund while the paid job is running.
    const projectUpdate = { ai_prompt: buildUpscaleJobMarker(queuedRequestId), ...(projectName && { name: projectName }) };
    for (let attempt = 0; attempt < 3; attempt++) {
      const { error: markerErr } = await adminSupabase.from('projects')
        .update(projectUpdate)
        .eq('id', projectId).eq('user_id', userId).eq('client_request_id', requestKey);
      if (!markerErr) break;
      if (attempt === 2) throw new Error("Failed to save upscale request.");
      await new Promise(resolve => setTimeout(resolve, 150 * (attempt + 1)));
    }

    return NextResponse.json({
      success: true,
      status: queued.status || "IN_QUEUE",
      requestId: queued.request_id,
      projectId,
    });

  } catch (error) {
    console.error(`[Upscale API Error]:`, error.message);
    let didRefund = false;
    if (creditDeducted && projectId && !queuedRequestId) {
      try {
        didRefund = await refundUpscaleJob(adminSupabase, { id: projectId, user_id: userId, upscale_resolution: resolution });
      } catch (refundError) {
        logger.error("[Upscale] Refund pending reconciliation", { projectId, error: refundError });
      }
    }
    const safeMessage = didRefund
      ? "AI processing failed. Your Upscale Credits were returned."
      : "Unable to start the upscale. Please try again.";
    return NextResponse.json({ error: safeMessage, projectId, refunded: didRefund, retryable: !didRefund }, { status: 500 });
  }
}

export async function GET(request) {
  try {
    const { user, error: authResponse } = await getAuthenticatedUser(request);
    if (authResponse) return authResponse;

    // The client polls this endpoint up to 120 times per job at 3s intervals,
    // and each call costs an auth round trip, a DB read and a provider status
    // call. Only POST was limited, so this was a free amplifier onto a paid API.
    // The ceiling is well above what the normal poll loop needs.
    const rateLimit = await enforceRateLimit({
      namespace: "api:upscale-status:user",
      identifier: user.id,
      max: 60,
      window: "60 s",
      windowMs: 60_000,
    });
    if (!rateLimit.success) return rateLimit.response;

    const { searchParams } = new URL(request.url);
    if (searchParams.get("balance") === "1") {
      const { data, error } = await adminSupabase.from("upscale_credit_balances").select("balance")
        .eq("user_id", user.id).maybeSingle();
      if (error) throw error;
      return NextResponse.json({ balance: data?.balance ?? 0 }, { headers: { "Cache-Control": "private, no-store" } });
    }
    const requestId = searchParams.get('requestId');
    const projectId = searchParams.get('projectId');
    if (!projectId) {
      return NextResponse.json({ error: "Missing projectId" }, { status: 400 });
    }

    const project = await readUpscaleJob(adminSupabase, projectId, user.id);

    // Resolve the endpoint from the stored marker rather than assuming the
    // current model: jobs queued before the model swap are still in flight and
    // must keep resolving to the model they were submitted to.
    const job = parseUpscaleJobMarker(project?.ai_prompt);
    if (!project || (requestId && job?.requestId !== requestId)) {
      return NextResponse.json({ error: "Upscale request not found" }, { status: 404 });
    }

    let snapshot = upscaleJobSnapshot(project);
    if (snapshot.status === "IN_QUEUE" && job) {
      if (!process.env.FAL_KEY) throw new Error("FAL_KEY missing");
      const { fal } = await import("@fal-ai/client");
      snapshot = await settleUpscaleJob({ db: adminSupabase, fal, project });
    }
    if (snapshot.status === "FAILED") {
      return NextResponse.json({ error: "Upscale failed and was refunded", ...snapshot }, { status: 500 });
    }
    return NextResponse.json({ success: true, projectId, ...snapshot });
  } catch (error) {
    logger.error("[Upscale Poll Error]", error);
    return NextResponse.json({ error: "Unable to check or save the upscale yet. Please retry shortly.", retryable: true }, { status: 503 });
  }
}
