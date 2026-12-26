import sharp from "sharp";
import { fal } from "@fal-ai/client";
import { adminSupabase as db } from "@/lib/supabase";
import { fetchWithSSRFProtection, getAllowedStorageHosts } from "@/lib/ssrf";
import { buildFlatTraceRequest } from "@/lib/flatTraceRequest";
import { AI_CONTENT_BLOCKED, getTraceProviderFailure } from "@/lib/traceProviderErrors";
import { completeGenerationAttempt, refundGenerationAttempt } from "@/server/billing/generationAttempts";
import { prepareFlatTraceOutput } from "@/server/flatTraceOutput";
import { uploadToR2 } from "@/lib/cloudflare";
import { logger } from "@/lib/logger";

const REFUND_PENDING_CODES = ["REVIEW_REQUIRED", "REFUND_PENDING", AI_CONTENT_BLOCKED];

export function isGarmentPairRefundPending(attempt) {
  return attempt?.status === "processing" && REFUND_PENDING_CODES.includes(attempt.error_code);
}

export function checked(result) {
  if (result.error) throw result.error;
  return result.data;
}

async function loadGarmentCrop(url) {
  const { buffer } = await fetchWithSSRFProtection(url, {
    allowedHosts: getAllowedStorageHosts(), allowedContentTypes: ["image/"], maxBytes: 10 * 1024 * 1024,
  });
  const metadata = await sharp(buffer, { limitInputPixels: 1536 ** 2 }).metadata();
  if (!metadata.width || !metadata.height || metadata.width > 1536 || metadata.height > 1536) {
    throw new Error("Invalid crop dimensions");
  }
  return { metadata, buffer };
}

export async function readGarmentCrop(url) {
  return (await loadGarmentCrop(url)).metadata;
}

async function refundFailedSide(attempt, errorCode) {
  const result = await refundGenerationAttempt({
    userId: attempt.user_id, attemptId: attempt.id, action: "Refund (Garment side failed)", errorCode,
  });
  if (["refunded", "already_refunded"].includes(result?.status)) return "refunded";
  const current = checked(await db.from("generation_attempts").select("status").eq("id", attempt.id).single());
  if (["refunded", "completed"].includes(current.status)) return current.status;
  throw new Error("Garment side refund could not be confirmed");
}

export async function settleGarmentPairFailure(attemptId) {
  const attempt = checked(await db.from("generation_attempts").select("id,user_id,project_id,status,error_code")
    .eq("id", attemptId).eq("operation", "garment_pair").single());
  if (attempt.status !== "processing") return attempt.status;
  const project = checked(await db.from("projects").select("generated_image_url")
    .eq("id", attempt.project_id).eq("user_id", attempt.user_id).single());
  if (project.generated_image_url && project.generated_image_url !== "REFUNDED") {
    await completeGenerationAttempt(attemptId, project.generated_image_url);
    return "completed";
  }
  return refundFailedSide(attempt, attempt.error_code === AI_CONTENT_BLOCKED ? AI_CONTENT_BLOCKED : "NO_SAVED_OUTPUT");
}

export async function recoverGarmentPairRefunds() {
  const result = await db.from("generation_attempts").select("id")
    .eq("operation", "garment_pair").eq("status", "processing")
    .in("error_code", REFUND_PENDING_CODES).limit(5);
  if (["42P01", "PGRST205"].includes(result.error?.code)) return;
  await Promise.all(checked(result).map(({ id }) => settleGarmentPairFailure(id)));
}

export async function advanceGarmentPairSide(attemptId) {
  const attempt = checked(await db.from("generation_attempts").select("*").eq("id", attemptId).eq("operation", "garment_pair").single());
  if (attempt.status !== "processing") return attempt.status;
  const project = checked(await db.from("projects").select("id, trace_type, ai_prompt, original_image_url, generated_image_url")
    .eq("id", attempt.project_id).eq("user_id", attempt.user_id).single());
  if (project.generated_image_url && project.generated_image_url !== "REFUNDED") {
    await completeGenerationAttempt(attempt.id, project.generated_image_url);
    return "completed";
  }

  if (isGarmentPairRefundPending(attempt)) return settleGarmentPairFailure(attemptId);
  const refund = async (code, reference) => {
    let record = db.from("generation_attempts").update({
      error_code: code === AI_CONTENT_BLOCKED ? AI_CONTENT_BLOCKED : "REFUND_PENDING",
      ...(reference && !attempt.provider_request_id && { provider_request_id: reference }),
      updated_at: new Date().toISOString(),
    }).eq("id", attemptId).eq("status", "processing");
    if (code !== AI_CONTENT_BLOCKED) record = record.or(`error_code.is.null,error_code.neq.${AI_CONTENT_BLOCKED}`);
    const marked = checked(await record.select("id").maybeSingle());
    if (!marked) return settleGarmentPairFailure(attemptId);
    if (code !== AI_CONTENT_BLOCKED) return refundFailedSide(attempt, code);
    try {
      return await refundFailedSide(attempt, code);
    } catch (error) {
      // The refund watchdog can settle this side while extraction continues on the other side.
      logger.warn("[Garment pair] Content check refund pending", { attemptId, code: error?.code || error?.name });
      return "refund_pending";
    }
  };
  const refundModerated = (failure, model) => {
    const requestId = failure.requestId || attempt.provider_request_id;
    logger.warn("[Garment pair] Provider content check declined extraction", { attemptId, model, ...failure, requestId });
    return refund(AI_CONTENT_BLOCKED, requestId);
  };
  if (!attempt.provider_request_id && attempt.error_code === "SUBMITTING") return "unconfirmed";
  const { metadata, buffer } = await loadGarmentCrop(project.original_image_url);
  const { model, input } = buildFlatTraceRequest({
    traceType: project.trace_type, aiPrompt: project.ai_prompt, sourceUrl: project.original_image_url, metadata,
  });

  if (!attempt.provider_request_id) {
    const claim = checked(await db.from("generation_attempts").update({ error_code: "SUBMITTING" })
      .eq("id", attemptId).eq("status", "processing").is("error_code", null).select("id").maybeSingle());
    if (!claim) return "unconfirmed";
    try {
      const receipt = await fal.queue.submit(model, { input });
      if (!receipt?.request_id) return "unconfirmed";
      checked(await db.from("generation_attempts").update({ provider_request_id: receipt.request_id, error_code: null }).eq("id", attemptId));
    } catch (error) {
      const failure = getTraceProviderFailure(error);
      if (failure.contentBlocked) return refundModerated(failure, model);
      if ([400, 422].includes(error?.status)) return refund("PROVIDER_REJECTED");
      // The provider may have accepted an interrupted submission. Never send a second paid request.
      return "unconfirmed";
    }
    return "pending";
  }

  let image;
  try {
    const options = { requestId: attempt.provider_request_id };
    const status = await fal.queue.status(model, options);
    const failure = getTraceProviderFailure(status);
    if (failure.contentBlocked) return refundModerated(failure, model);
    if (["FAILED", "CANCELLED", "CANCELED"].includes(status.status)) return refund("PROVIDER_FAILED");
    if (status.status !== "COMPLETED") return "pending";
    const result = await fal.queue.result(model, options);
    image = result.data?.images?.[0];
  } catch (error) {
    const failure = getTraceProviderFailure(error);
    if (failure.contentBlocked) return refundModerated(failure, model);
    if ([400, 422].includes(error?.status)) return refund("PROVIDER_REJECTED");
    return "pending";
  }
  if (!image?.url) return refund("MISSING_OUTPUT");
  const { generatedImageBuffer, generatedMimeType } = await prepareFlatTraceOutput(
    image, metadata, project.trace_type, input.resolution, buffer,
  );
  const extension = generatedMimeType === "image/jpeg" ? "jpg" : "png";
  const url = await uploadToR2(generatedImageBuffer, `projects/${project.id}/generated_flat_${attemptId}.${extension}`, generatedMimeType);
  checked(await db.from("projects").update({ generated_image_url: url }).eq("id", project.id).eq("user_id", attempt.user_id));
  await completeGenerationAttempt(attemptId, url, generatedMimeType);
  return "completed";
}
