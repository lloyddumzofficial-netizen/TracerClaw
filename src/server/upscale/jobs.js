import { uploadToR2 } from "@/lib/cloudflare";
import { DEFAULT_MAX_UPSCALED_IMAGE_BYTES, fetchWithSSRFProtection, getAllowedProviderHosts } from "@/lib/ssrf";
import { getUpscaleTier, parseUpscaleJobMarker, UPSCALE_ENDPOINT } from "@/lib/standaloneUpscale";
import { logger } from "@/lib/logger";

export const UPSCALE_JOB_FIELDS = "id, user_id, created_at, ai_prompt, generated_image_url, credit_deducted, refunded, upscale_resolution, upscale_output_width, upscale_output_height";

export function upscaleJobSnapshot(project) {
  const dimensions = project.upscale_output_width && project.upscale_output_height
    ? { width: project.upscale_output_width, height: project.upscale_output_height }
    : null;
  if (project.refunded || project.generated_image_url === "REFUNDED") {
    return {
      status: "FAILED", refunded: true,
      ...(dimensions ? { error: `The model returned ${dimensions.width} × ${dimensions.height} instead of ${project.upscale_resolution}. Your Upscale Credits were returned.` } : {}),
    };
  }
  if (project.generated_image_url) {
    return { status: "COMPLETED", upscaledUrl: project.generated_image_url, ...(dimensions && { dimensions }) };
  }
  const job = parseUpscaleJobMarker(project.ai_prompt);
  return { status: "IN_QUEUE", ...(job ? { requestId: job.requestId } : {}) };
}

export async function readUpscaleJob(db, projectId, userId) {
  const { data, error } = await db.from("projects").select(UPSCALE_JOB_FIELDS)
    .eq("id", projectId).eq("user_id", userId).eq("trace_type", "upscale").maybeSingle();
  if (error) throw error;
  return data;
}

export async function refundUpscaleJob(db, project, action = "Refund (Upscale Error)", dimensions) {
  if (project.upscale_resolution) {
    const { data, error } = await db.rpc("refund_upscale_credits", {
      target_user_id: project.user_id, target_project_id: project.id,
      output_width: dimensions?.width ?? null, output_height: dimensions?.height ?? null,
    });
    if (error) throw error;
    return data === true;
  }
  // The RPC locks the row and refuses to refund delivered/already-refunded jobs.
  const { data, error } = await db.rpc("refund_project_credit", {
    target_user_id: project.user_id,
    target_project_id: project.id,
    refund_action: action,
    failed_step_value: "upscale",
    mark_generated_refunded: true,
  });
  if (error) throw error;
  const refund = Array.isArray(data) ? data[0] : data;
  return refund?.status === "refunded";
}

export function isTerminalUpscaleError(error) {
  // Network errors, timeouts, rate limits and provider/server outages are retryable.
  return error?.name === "ValidationError" || error?.status === 422 ||
    error?.message === "Unprocessable Entity";
}

function isExpiredOutput(error, project) {
  // Allow time for a newly submitted request/result to propagate. A gone (410)
  // asset or an old missing (404) asset can no longer be delivered.
  return error?.status === 410 || (error?.status === 404 &&
    Date.now() - new Date(project.created_at).getTime() >= 30 * 60_000);
}

async function settleFailure(db, project, refundAction, dimensions) {
  const refunded = await refundUpscaleJob(db, project, refundAction, dimensions);
  if (refunded) return upscaleJobSnapshot({
    ...project, refunded: true, upscale_output_width: dimensions?.width, upscale_output_height: dimensions?.height,
  });
  // Another poll may have delivered the output while the refund waited.
  const latest = await readUpscaleJob(db, project.id, project.user_id);
  if (!latest) throw new Error("Upscale request not found");
  return upscaleJobSnapshot(latest);
}

async function persistResult(providerUrl, project, usage) {
  const { response, buffer } = await fetchWithSSRFProtection(providerUrl, {
    allowedHosts: getAllowedProviderHosts(),
    maxBytes: DEFAULT_MAX_UPSCALED_IMAGE_BYTES,
  });
  if (!response.ok) throw Object.assign(new Error(`Provider download returned ${response.status}`), { status: response.status });
  const contentType = response.headers.get("content-type")?.split(";")[0] || "image/png";
  if (!contentType.startsWith("image/") && contentType !== "application/octet-stream") throw new Error("Provider output is not an image");
  let dimensions;
  const tier = getUpscaleTier(project.upscale_resolution);
  if (tier) {
    const sharp = (await import("sharp")).default;
    const metadata = await sharp(buffer).metadata().catch(() => null);
    if (metadata?.format !== "png" || !metadata.width || !metadata.height) {
      return { rejected: true };
    }
    dimensions = { width: metadata.width, height: metadata.height };
    const minTokens = project.upscale_resolution === "4K" ? 3780 : 1680;
    const tokens = usage?.output_image_tokens;
    if (Math.max(dimensions.width, dimensions.height) < tier.pixels ||
        (Number.isFinite(tokens) && tokens > 0 && tokens < minTokens)) {
      return { rejected: true, dimensions };
    }
  }
  const extension = contentType === "image/jpeg" ? "jpg" : contentType === "image/webp" ? "webp" : "png";
  // Concurrent polls/reconciliation overwrite the same object, not new copies.
  const url = await uploadToR2(buffer, `projects/${project.id}/upscaled_result.${extension}`, tier ? "image/png" : contentType);
  if (!url) throw new Error("Upscale output could not be saved");
  return { url, dimensions };
}

export async function settleUpscaleJob({ db, fal, project, refundAction }) {
  const snapshot = upscaleJobSnapshot(project);
  if (snapshot.status !== "IN_QUEUE") return snapshot;
  const job = parseUpscaleJobMarker(project.ai_prompt);
  if (!job) return snapshot; // Submission may still be saving its queue marker.

  let result;
  let outputUrl;
  let failed = false;
  try {
    const status = await fal.queue.status(job.endpoint, { requestId: job.requestId, logs: true });
    if (status.status === "FAILED") failed = true;
    else if (status.status !== "COMPLETED") return { status: status.status, logs: status.logs || [] };
    else {
      result = await fal.queue.result(job.endpoint, { requestId: job.requestId });
      outputUrl = job.endpoint === UPSCALE_ENDPOINT ? result?.data?.images?.[0]?.url : result?.data?.image?.url;
      failed = !outputUrl;
    }
  } catch (error) {
    if (!isTerminalUpscaleError(error) && !isExpiredOutput(error, project)) throw error;
    failed = true;
  }

  if (failed) {
    return settleFailure(db, project, refundAction);
  }

  // Storage/DB failures deliberately propagate: the job stays pending and the
  // next browser poll or cron retries delivery. Temporary provider URLs never
  // become the recorded paid result.
  let output;
  try {
    const usage = job.endpoint === UPSCALE_ENDPOINT ? result.data.usage : null;
    if (Number.isFinite(usage?.cost)) logger.info("[Upscale] Provider usage", {
      projectId: project.id, resolution: project.upscale_resolution, listPriceUsd: usage.cost,
    });
    output = await persistResult(outputUrl, project, usage);
  } catch (error) {
    if (isExpiredOutput(error, project)) return settleFailure(db, project, refundAction);
    throw error;
  }
  if (output.rejected) return settleFailure(db, project, refundAction, output.dimensions);
  const { data: saved, error } = await db.from("projects")
    .update({
      generated_image_url: output.url,
      ...(output.dimensions && { upscale_output_width: output.dimensions.width, upscale_output_height: output.dimensions.height }),
    })
    .eq("id", project.id).eq("user_id", project.user_id)
    .eq("refunded", false).is("generated_image_url", null)
    .select(UPSCALE_JOB_FIELDS).maybeSingle();
  if (error) throw error;
  if (saved) return upscaleJobSnapshot(saved);
  // A refund or a concurrent completion won the conditional write.
  const latest = await readUpscaleJob(db, project.id, project.user_id);
  if (!latest) throw new Error("Upscale request not found");
  return upscaleJobSnapshot(latest);
}
