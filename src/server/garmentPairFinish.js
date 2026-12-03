import { adminSupabase as db } from "@/lib/supabase";
import { runTrace } from "@/server/runTrace";
import { runTraceSvg } from "@/server/runTraceSvg";
import { checked } from "@/server/garmentPair";

export async function finishGarmentSideStage(attemptId, stage) {
  const attempt = checked(await db.from("generation_attempts").select("id,user_id,project_id,status,error_code")
    .eq("id", attemptId).eq("operation", "garment_pair").single());
  if (attempt.status !== "completed") return false;
  const project = checked(await db.from("projects").select("generated_image_url,upscaled_image_url,svg_url")
    .eq("id", attempt.project_id).eq("user_id", attempt.user_id).single());
  if (project.svg_url || (stage === "hd" && project.upscaled_image_url)) return true;
  if (!project.generated_image_url || project.generated_image_url === "REFUNDED" || attempt.error_code === "PAIR_FINISH_FAILED") return false;
  const running = stage === "hd" ? "PAIR_HD_RUNNING" : "PAIR_SVG_RUNNING";
  const previous = attempt.error_code;
  if (previous === running) {
    // An interrupted provider request may already have been accepted.
    checked(await db.from("generation_attempts").update({ error_code: "PAIR_FINISH_FAILED" }).eq("id", attemptId).eq("error_code", running));
    return false;
  }
  const claim = db.from("generation_attempts").update({ error_code: running, updated_at: new Date().toISOString() })
    .eq("id", attemptId).eq("status", "completed");
  const claimed = checked(await (previous ? claim.eq("error_code", previous) : claim.is("error_code", null)).select("id").maybeSingle());
  if (!claimed) return false;

  let success = false;
  let rateLimited = false;
  try {
    const request = new Request("https://desaynclaw.com", {
      method: "POST",
      body: JSON.stringify({ projectId: attempt.project_id, step: 2, colors: "auto", svgEngine: "standard" }),
    });
    const response = await (stage === "hd" ? runTrace : runTraceSvg)(request, attempt.user_id);
    success = response.ok;
    rateLimited = response.status === 429;
    if (!success) console.warn("[Garment pair] Finish stage failed", { attemptId, stage, status: response.status });
  } catch (error) {
    console.warn("[Garment pair] Finish stage interrupted", { attemptId, stage, code: error?.code || error?.name });
  }
  checked(await db.from("generation_attempts").update({ error_code: success || rateLimited ? null : "PAIR_FINISH_FAILED" })
    .eq("id", attemptId).eq("error_code", running));
  return rateLimited ? "rate_limited" : success;
}

export async function markGarmentFinishFailed(attemptId) {
  checked(await db.from("generation_attempts").update({ error_code: "PAIR_FINISH_FAILED" })
    .eq("id", attemptId).eq("operation", "garment_pair").eq("status", "completed"));
}
