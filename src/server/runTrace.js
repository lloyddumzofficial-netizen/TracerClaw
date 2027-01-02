import { NextResponse } from "next/server";
import { adminSupabase } from "@/lib/supabase";
import { enforceRateLimit } from "@/lib/rateLimit";
import { DEFAULT_MAX_IMAGE_BYTES, DEFAULT_MAX_UPSCALED_IMAGE_BYTES, fetchWithSSRFProtection, getAllowedProviderHosts, getAllowedStorageHosts, isOwnedStorageUrl, normalizeUserImageUrl, validateUrlForSSRF } from "@/lib/ssrf";
import { buildFlatTraceRequest } from "@/lib/flatTraceRequest";
import { logger } from "@/lib/logger";
import {
  claimGenerationAttempt,
  completeGenerationAttempt,
  isGenerationAttemptStale,
  refundGenerationAttempt,
} from "@/server/billing";
import { upscaleLogoDeterministically } from "@/server/logoProcessing";
import { prepareFlatTraceOutput } from "@/server/flatTraceOutput";
import { validAccuracy } from "@/lib/garmentAccuracy";
import { getFlatExtractMaxBytes } from "@/lib/traceAssetLimits";
import { GARMENT_CLAWS, vectorInputLimit } from "@/lib/traceResume";
import { SIDE_EXTENSIONS } from "@/lib/garmentSides";
import { getRecoverableAttemptOutput } from "@/server/billing/recoverAttemptOutput";
import { AI_CONTENT_BLOCKED, getTraceProviderFailure } from "@/lib/traceProviderErrors";
import { getTraceRequestDiagnostics } from "@/server/traceRequestDiagnostics";
import { garmentModerationPauseResponse, garmentTraceModerationCode, getGarmentModerationPause, isGarmentTraceModeration } from "@/server/garmentModeration";
import { guardArtworkRevision } from "@/server/artworkEdits/revision";
import { isPairedFinishPending } from "@/server/pairedTraceGuard";


const AI_PROVIDER_UNAVAILABLE = "AI_PROVIDER_UNAVAILABLE";

function isAiGenerationConfigured() {
  return Boolean(process.env.FAL_KEY);
}

function getProviderStatus(error) {
  return error?.status || error?.statusCode || error?.response?.status || null;
}

function isUpscaleSizeLimit(error) {
  if (getTraceProviderFailure(error).contentBlocked) return false;
  if (Number(getProviderStatus(error)) === 413) return true;
  const detail = error?.body?.detail ?? error?.detail;
  const items = Array.isArray(detail) ? detail : [detail];
  const messages = [error?.message, error?.error_type, error?.body?.message, error?.body?.error_type, error?.body?.error,
    ...items.flatMap(item => typeof item === "string" ? [item] : [item?.msg, item?.type, item?.message])];
  return messages.some(value => {
    if (typeof value !== "string") return false;
    const message = value.replace(/[_-]/g, " ");
    if (/content (?:policy|checker)|moderation|safety checker/i.test(message)) return false;
    const sizeField = /image|file|payload|resolution|dimension|width|height|pixel|size|\b(?:MB|MiB|MP)\b/i;
    const overLimit = /too (?:large|big|high|many pixels)|exceed|larger than|must be (?:less|smaller|at most)|maximum allowed/i;
    return (sizeField.test(message) && overLimit.test(message)) ||
      /(?:maximum|max) (?:input )?(?:pixels|megapixels|image size|file size|resolution|dimensions)|(?:size|resolution|dimension) limit/i.test(message);
  });
}

async function upscaleWithEsrgan(upscaleInputUrl, upscaleScale, model, projectId) {
  if (!process.env.FAL_KEY) throw new Error("FAL_KEY is missing in environment variables.");
  const { fal } = await import("@fal-ai/client");

  logger.info("[API Step 2] Upscaling with fal-ai/esrgan", {
    model,
    scale: upscaleScale,
  });

  const upscalerResult = await fal.subscribe("fal-ai/esrgan", {
    input: {
      image_url: upscaleInputUrl,
      scale: upscaleScale,
      model,
      tile: 400,
      face: false,
      output_format: "png",
    },
    logs: true,
    abortSignal: AbortSignal.timeout(70_000),
    onQueueUpdate: (update) => {
      if (update.status === "IN_PROGRESS") {
        logger.debug("[API Step 2] Provider progress", { status: update.status });
      }
    },
  });

  logger.debug("[ESRGAN response]", { hasImage: Boolean(upscalerResult?.data?.image || upscalerResult?.data?.image_url) });

  const upscaledUrl = upscalerResult?.data?.image?.url || upscalerResult?.data?.image_url;
  if (!upscaledUrl) {
    throw Object.assign(new Error("ESRGAN did not return an image."), { body: upscalerResult?.data });
  }

  const upscaledMimeType = upscalerResult?.data?.image?.content_type || "image/jpeg";

  // Persist the provider result before returning. The previous flow sent the
  // temporary fal URL back to the browser, which then called /api/save-asset
  // to download the same large PNG in a separate 60s request. That second
  // request had only a 15s provider fetch window and regularly failed after
  // the expensive upscale had already completed.
  logger.info("[API Step 2] Persisting upscale to R2", { projectId });
  const { response: upscaledResponse, buffer: upscaledBuffer } = await fetchWithSSRFProtection(upscaledUrl, {
    allowedHosts: getAllowedProviderHosts(),
    maxBytes: DEFAULT_MAX_UPSCALED_IMAGE_BYTES,
    timeoutMs: 30_000,
    allowedContentTypes: [
      'image/',
      'application/octet-stream',
      'binary/octet-stream',
      'application/binary',
    ],
  });
  if (!upscaledResponse.ok) {
    throw Object.assign(new Error("Upscale provider download failed"), { status: upscaledResponse.status });
  }
  return { upscaledResponse, upscaledBuffer, upscaledMimeType };
}

function isAiProviderError(error) {
  const message = String(error?.message || "");
  const providerStatus = getProviderStatus(error);

  return (
    error?.code === AI_PROVIDER_UNAVAILABLE ||
    providerStatus === 401 ||
    providerStatus === 402 ||
    providerStatus === 403 ||
    /fal\.ai|fal-ai|FAL_KEY|Forbidden|Unauthorized|payment|required|insufficient|quota|credits?/i.test(message)
  );
}

function getClientTraceError(error, didRefund, refundPending = false) {
  if (error?.previousCropDeclined) {
    return {
      status: 409,
      body: {
        code: "PREVIOUS_CROP_DECLINED",
        error: didRefund
          ? "Your previous crop was refunded. Your new crop has not been submitted yet. Run Auto-Trace to start."
          : "The refund for your previous crop is still pending. Your new crop has not been submitted. Please try again later.",
        charged: false,
        refunded: didRefund,
        refundPending,
      },
    };
  }
  if (error?.code === AI_CONTENT_BLOCKED) {
    return {
      status: 422,
      body: {
        error: "The AI provider's automated content check stopped this generation. Your workspace is still available."
          + (didRefund ? " The charge for this attempt has been refunded." : refundPending ? " Your Claw refund is pending." : "")
          + (error.garmentContentBlock
            ? " Try a different source image or contact support if you believe this was flagged in error."
            : " If this seems incorrect, you can retry manually. The same image may still be declined; contact support if it continues.")
          + (error.providerRequestId ? ` Reference: ${error.providerRequestId}.` : ""),
        code: AI_CONTENT_BLOCKED,
        retryable: false,
        refunded: didRefund,
        ...(error.garmentContentBlock && error.providerRequestId && { reference: error.providerRequestId }),
        ...(refundPending && { refundPending }),
      },
    };
  }
  if (isAiProviderError(error)) {
    return {
      status: 503,
      body: {
        error: "The AI provider couldn't complete this request right now. Your workspace is still available."
          + (didRefund ? " The charge for this attempt has been refunded." : "")
          + " Please wait a moment before trying again.",
        code: AI_PROVIDER_UNAVAILABLE,
        refunded: didRefund,
      },
    };
  }

  return {
    status: 500,
    body: {
      error: error?.message || "Failed to process trace step",
      code: "TRACE_STEP_FAILED",
      refunded: didRefund,
    },
  };
}

export async function runTrace(request, trustedOwnerId) {
  let projectId;
  let userId;
  let failedStep = "unknown";
  let generationAttemptId = null;
  let usedIdempotentBilling = false;
  let stepOnePersisted = false;
  let garmentModerationCode;
  let chargeAmount = 1;
  try {
    // ─── Auth: verify caller identity server-side ─────────────────────────────
    let user = { id: trustedOwnerId };
    if (!trustedOwnerId) {
      const authHeader = request.headers.get('authorization');
      if (!authHeader) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
      }
      const token = authHeader.replace('Bearer ', '').trim();
      const { data: { user: authenticatedUser }, error: authError } = await adminSupabase.auth.getUser(token);
      if (authError || !authenticatedUser) {
        return NextResponse.json({ error: 'Unauthorized: invalid session' }, { status: 401 });
      }
      user = authenticatedUser;
    }
    userId = user.id;

    const rateLimit = await enforceRateLimit({
      namespace: "api:trace:user",
      identifier: userId,
      max: 6,
      window: "60 s",
      windowMs: 60_000,
    });
    if (!rateLimit.success) return rateLimit.response;
    // ─────────────────────────────────────────────────────────────────────────

    const body = await request.json();
    if (trustedOwnerId && (body.step !== 2)) return NextResponse.json({ error: "Invalid automatic finish stage" }, { status: 400 });
    projectId = body.projectId;
    const { step, croppedImageUrl, requestKey } = body;
    failedStep = String(step);

    if (!projectId || !step) {
      return NextResponse.json({ error: "Missing required fields (projectId, step)" }, { status: 400 });
    }

    // Fetch project AND verify ownership in one query — prevents IDOR attacks
    const { data: project, error: projError } = await adminSupabase
      .from('projects')
      .select('*')
      .eq('id', projectId)
      .eq('user_id', user.id) // ← ownership check: users can only trace their own projects
      .single();

    if (trustedOwnerId && project && !["front", "back"].includes(project.garment_pair_role)) {
      return NextResponse.json({ error: "Paired project required" }, { status: 403 });
    }

    if (projError || !project) {
      return NextResponse.json({ error: "Project not found or access denied" }, { status: 404 });
    }

    if (step === 1 && project.garment_pair_role) {
      return NextResponse.json({ error: "Use the Front + Back project to manage extraction." }, { status: 409 });
    }

    // HARD BLOCK: project must belong to a real user
    if (!project.user_id) {
      return NextResponse.json({ error: "Project has no owner. Please re-upload your image." }, { status: 403 });
    }

    const { resolution = "1K", sideExtension = 0 } = body;
    let accuracy;
    if (step === 1 && project.trace_type === "mockup") {
      if (body.accuracy != null && !validAccuracy(body.accuracy)) {
        return NextResponse.json({ error: "Check your locked details and crop.", charged: false }, { status: 400 });
      }
      if (body.accuracy) accuracy = { locks: body.accuracy.locks };
      if (!SIDE_EXTENSIONS.includes(sideExtension)) {
        return NextResponse.json({ error: "Choose a valid extension up to 20% per side.", charged: false }, { status: 400 });
      }
      if (typeof resolution !== "string" || !Object.hasOwn(GARMENT_CLAWS, resolution)) {
        return NextResponse.json({ error: "Choose 1K, 2K or 4K for Garment Extract.", charged: false }, { status: 400 });
      }
      chargeAmount = GARMENT_CLAWS[resolution];
    }

    if (step === 1 && !isAiGenerationConfigured()) {
      logger.error("[Trace] AI provider is not configured; refusing to charge", { projectId, userId });
      return NextResponse.json({
        error: "AI engine is temporarily unavailable. Please try again shortly.",
        code: AI_PROVIDER_UNAVAILABLE,
        refunded: false,
      }, { status: 503 });
    }

    let sourceUrl;
    let rawSourceBuffer;
    let sourceMetadata;
    if (step === 1) {
      sourceUrl = normalizeUserImageUrl(croppedImageUrl || project.original_image_url, new URL(request.url).origin);
      if (!isOwnedStorageUrl(sourceUrl, { userId: user.id, projectId }) || !(await validateUrlForSSRF(sourceUrl, { allowedHosts: getAllowedStorageHosts() }))) {
        return NextResponse.json({ error: "Invalid or unauthorized image URL" }, { status: 400 });
      }
      let sourceFetch;
      try {
        sourceFetch = await fetchWithSSRFProtection(sourceUrl, {
          allowedHosts: getAllowedStorageHosts(),
          maxBytes: DEFAULT_MAX_IMAGE_BYTES,
          allowedContentTypes: ['image/'],
        });
      } catch (sourceErr) {
        console.warn(`[Trace] Blocked or failed source image fetch for project ${projectId}:`, sourceErr.message);
        return NextResponse.json({ error: "Invalid or unauthorized image URL" }, { status: 400 });
      }
      if (!sourceFetch.response.ok) throw new Error("Failed to fetch source image");
      rawSourceBuffer = sourceFetch.buffer;
      sourceUrl = sourceFetch.finalUrl;
      if (sideExtension && accuracy && body.accuracy.reference) {
        const { source, rect } = body.accuracy.reference;
        const url = normalizeUserImageUrl(source, new URL(request.url).origin);
        const allowedHosts = getAllowedStorageHosts();
        if (!isOwnedStorageUrl(url, { userId: user.id, projectId }) || !(await validateUrlForSSRF(url, { allowedHosts }))) {
          return NextResponse.json({ error: "Invalid source for side extensions.", charged: false }, { status: 400 });
        }
        try {
          const full = await fetchWithSSRFProtection(url, {
            allowedHosts, maxBytes: DEFAULT_MAX_IMAGE_BYTES, allowedContentTypes: ["image/"],
          });
          if (!full.response.ok) throw new Error();
          accuracy.reference = { buffer: full.buffer, rect };
        } catch {
          return NextResponse.json({ error: "Reopen your full image or turn off source edges in Pattern fit.", charged: false }, { status: 400 });
        }
      }
      // Reject unreadable images before claiming credits or calling the model.
      try {
        const sharp = (await import('sharp')).default;
        sourceMetadata = await sharp(rawSourceBuffer).metadata();
        if (!sourceMetadata?.width || !sourceMetadata?.height) throw new Error('Missing image dimensions');
      } catch {
        return NextResponse.json({
          error: "This image could not be read. Please upload a valid image and crop it again. No Claws were charged.",
          code: "INVALID_SOURCE_IMAGE",
          refunded: false,
          retryable: false,
        }, { status: 400 });
      }
    }

    const extraction = step === 1 ? buildFlatTraceRequest({
      traceType: project.trace_type, aiPrompt: project.ai_prompt, sourceUrl, metadata: sourceMetadata, resolution,
    }) : null;
    const diagnostics = extraction && getTraceRequestDiagnostics({ ...extraction, sourceBuffer: rawSourceBuffer });
    if (extraction && project.trace_type === "mockup") {
      garmentModerationCode = garmentTraceModerationCode(diagnostics.requestFingerprint);
      const pause = await getGarmentModerationPause({
        userId, projectId, operation: "trace", errorCode: garmentModerationCode, requestKey,
      });
      if (pause) return NextResponse.json(garmentModerationPauseResponse(pause), { status: 429 });
    }

    // ============================================================
    // ATOMIC CREDIT DEDUCTION — Step 1 ONLY, MANDATORY check
    // project.user_id is guaranteed non-null from check above.
    // ============================================================
    if (step === 1) {
      const idempotentClaim = await claimGenerationAttempt({
        userId: project.user_id,
        projectId,
        operation: "trace",
        requestKey,
        chargeAction: "Extract & Vectorize",
        chargeAmount,
      });

      // Legacy refunds only cover one Claw. Require an amount-tracked attempt for HD.
      if (idempotentClaim.mode === "error" || (chargeAmount > 1 && idempotentClaim.mode !== "idempotent")) {
        return NextResponse.json({
          error: "Billing verification failed. No retry charge was attempted.",
          code: "BILLING_VERIFICATION_FAILED",
        }, { status: 503 });
      }
      if (idempotentClaim.mode === "idempotent") {
        usedIdempotentBilling = true;
        generationAttemptId = idempotentClaim.attempt_id;
        if (idempotentClaim.status === "already_claimed") {
          if (idempotentClaim.attempt_status === "completed" && idempotentClaim.result_url) {
            return NextResponse.json({
              success: true,
              step: 1,
              fileUrl: idempotentClaim.result_url,
              mimeType: idempotentClaim.result_mime_type || "image/png",
              replayed: true,
              persisted: Boolean(project.generated_image_url === idempotentClaim.result_url),
            });
          }
          if (idempotentClaim.attempt_status === "processing") {
            const prior = garmentModerationCode && (await adminSupabase.from("generation_attempts")
              .select("error_code,provider_request_id,charge_amount").eq("id", generationAttemptId).eq("user_id", userId).maybeSingle()).data;
            if (prior?.charge_amount) chargeAmount = prior.charge_amount;
            if (isGarmentTraceModeration(prior?.error_code)) {
              // A replay settles the prior request only. A new crop has not
              // been reviewed by the provider and must not inherit its block.
              const previousCropDeclined = prior.error_code !== garmentModerationCode;
              garmentModerationCode = prior.error_code;
              throw Object.assign(new Error("Provider content check declined extraction"), {
                code: AI_CONTENT_BLOCKED,
                garmentContentBlock: true,
                previousCropDeclined,
                providerRequestId: getTraceProviderFailure({ requestId: prior.provider_request_id }).requestId,
              });
            }
            const recoveredUrl = getRecoverableAttemptOutput({
              operation: 'trace', attempt_created_at: idempotentClaim.attempt_created_at,
            }, project);
            if (recoveredUrl) {
              await completeGenerationAttempt(generationAttemptId, recoveredUrl, 'image/png');
              return NextResponse.json({ success: true, step: 1, fileUrl: recoveredUrl, mimeType: 'image/png', replayed: true, persisted: true });
            }
            if (isGenerationAttemptStale(idempotentClaim.attempt_created_at)) {
              const refund = await refundGenerationAttempt({
                userId,
                attemptId: generationAttemptId,
                action: 'Refund (Interrupted Generation)',
                errorCode: 'INTERRUPTED_GENERATION',
              });
              return NextResponse.json({
                error: "The interrupted generation was closed. Please check your Claw balance before starting again.",
                refundedClaws: chargeAmount,
                code: "GENERATION_ATTEMPT_CLOSED",
                refunded: refund?.status === 'refunded' || refund?.status === 'already_refunded',
              }, { status: 409 });
            }
            return NextResponse.json({
              error: "This generation is still processing. Please wait a moment, then retry.",
              code: "GENERATION_IN_PROGRESS",
            }, { status: 409 });
          }
          return NextResponse.json({
            error: "The previous attempt was closed. Please start the generation again.",
            code: "GENERATION_ATTEMPT_CLOSED",
          }, { status: 409 });
        }
        if (idempotentClaim.status === "insufficient_credits") {
          return NextResponse.json({ error: "INSUFFICIENT_CREDITS", creditsRemaining: idempotentClaim.credits_remaining }, { status: 403 });
        }
        if (idempotentClaim.status !== "charged") {
          return NextResponse.json({ error: "Billing error. Please try again." }, { status: 500 });
        }
      } else {
        const { data: claimRows, error: claimErr } = await adminSupabase
          .rpc('claim_project_credit', {
            target_user_id: project.user_id,
            target_project_id: projectId,
            charge_action: 'Extract & Vectorize',
            charge_amount: 1,
          });
        if (claimErr) {
          logger.error('[Billing] Claim RPC error', claimErr);
          return NextResponse.json({ error: "Billing error. Please try again." }, { status: 500 });
        }
        const claim = Array.isArray(claimRows) ? claimRows[0] : claimRows;
        if (claim?.status === 'insufficient_credits') {
          return NextResponse.json({ error: "INSUFFICIENT_CREDITS" }, { status: 403 });
        }
        if (claim?.status !== 'charged') {
          return NextResponse.json({ error: "Billing error. Please try again." }, { status: 500 });
        }
      }
    }

    if (step === 1) {
      // ==========================================
      // STAGE 1: Nano Banana Pro reference restoration / garment extraction
      // ==========================================

      const metadata = sourceMetadata;
      const { model: flatExtractionModel, input: providerInput } = extraction;

      let generatedImageBuffer;
      let sourceSides;
      let generatedMimeType = "image/png";
      let geminiThinking = "Generated via fal.ai";

      try {
        if (!process.env.FAL_KEY) {
          throw new Error("FAL_KEY is missing in environment variables. Please add it to your .env file.");
        }

        const { fal } = await import("@fal-ai/client");

        logger.debug("[fal.ai Input ready]", { projectId });

        // ── Step 1: Extract flat design using the workspace's configured edit model ──
        // Feed original source image directly — no pre-upscale step.
        // Flow: Extract → Upscale (step 2) → Vectorize (step 3)
        logger.info(`[API Step 1] Restoring source with ${flatExtractionModel}`, {
          projectId,
          traceType: project.trace_type,
          resolution: providerInput.resolution,
        });

        // fal.subscribe polls the queue with no timeout of its own. Left
        // unbounded it can outlive maxDuration, and when the platform kills the
        // function mid-flight the catch block never runs — so the user is
        // charged with no server-side refund. Bound it with headroom for the
        // download, resize and R2 upload that still have to happen after this.
        const FAL_BUDGET_MS = chargeAmount > 1 ? 180_000 : 85_000;
        logger.info("[fal.ai] Request diagnostics", { projectId, ...diagnostics });
        const result = await fal.subscribe(flatExtractionModel, {
            input: providerInput,
            logs: true,
            abortSignal: AbortSignal.timeout(FAL_BUDGET_MS),
            onQueueUpdate: (update) => {
              if (update.status === "IN_PROGRESS") {
                logger.debug("[API Step 1] Provider progress", { status: update.status });
              }
            },
          });

        logger.debug("[fal.ai response images]", { count: result?.data?.images?.length ?? 0 });
        logger.info("[fal.ai] Generation returned", { projectId, requestId: getTraceProviderFailure(result).requestId });

        if (typeof result?.data?.images?.[0]?.url !== "string" || !result.data.images[0].url) {
          throw new Error("fal.ai did not return a valid image URL.");
        }

        ({ generatedImageBuffer, generatedMimeType, sourceSides } = await prepareFlatTraceOutput(
          result.data.images[0], metadata, project.trace_type, providerInput.resolution, rawSourceBuffer, sideExtension, accuracy,
        ));
        geminiThinking = `Generated via fal.ai ${flatExtractionModel}`;

      } catch (err) {
        const failure = getTraceProviderFailure(err);
        logger.error("[fal.ai] Generation failed", {
          projectId,
          ...(!failure.contentBlocked && { message: String(err?.message || "Unknown provider error").slice(0, 300) }),
          status: getProviderStatus(err),
          model: flatExtractionModel,
          ...failure,
        });
        const providerError = new Error(failure.contentBlocked ? "Provider content check declined extraction"
          : err?.message || "Failed to generate image with fal.ai");
        providerError.code = failure.contentBlocked ? AI_CONTENT_BLOCKED : AI_PROVIDER_UNAVAILABLE;
        providerError.garmentContentBlock = Boolean(failure.contentBlocked && garmentModerationCode);
        providerError.status = getProviderStatus(err);
        providerError.providerRequestId = failure.requestId;
        throw providerError;
      }

      // Upload server-side and hand the client a URL.
      // Returning multi-MB base64 for the browser to POST back to /api/save-asset
      // blows the platform's ~4.5MB serverless request body cap and fails with a
      // 413 before the function even runs — which is invisible locally, where no
      // such cap exists. Step 2 already worked this way; step 1 now matches it.
      const extractExt = generatedMimeType === 'image/jpeg'
        ? 'jpg'
        : (generatedMimeType.split('/')[1] || 'png');
      const { uploadToR2 } = await import("@/lib/cloudflare");
      const extractedUrl = await uploadToR2(
        generatedImageBuffer,
        `projects/${projectId}/generated_flat_${Date.now()}.${extractExt}`,
        generatedMimeType
      );
      const { data: savedProject, error: saveError } = await adminSupabase
        .from('projects')
        .update({
          generated_image_url: extractedUrl,
          upscaled_image_url: null,
          svg_url: null,
          zip_url: null,
          zip_signature: null,
          zip_generated_at: null,
        })
        .eq('id', projectId)
        .eq('user_id', user.id)
        .select('id')
        .single();
      if (saveError || !savedProject) throw new Error('Failed to save extracted image to project');
      stepOnePersisted = true;
      await completeGenerationAttempt(generationAttemptId, extractedUrl, generatedMimeType);

      return NextResponse.json({
        success: true,
        step: 1,
        fileUrl: extractedUrl,
        persisted: true,
        mimeType: generatedMimeType,
        sourceSides,
        thinking: geminiThinking,
      });
    }

    if (step === 2) {
      if (project.upscaled_image_url && project.garment_pair_role) {
        return NextResponse.json({ success: true, step: 2, fileUrl: project.upscaled_image_url, persisted: true, replayed: true });
      }
      if (!trustedOwnerId && await isPairedFinishPending(project)) {
        return NextResponse.json({ error: "HD Upscale is scheduled in the Front + Back workspace." }, { status: 409 });
      }
      // ==========================================
      // STAGE 2: AI UPSCALE WITH fal-ai/esrgan
      // ==========================================
      // User preferred an AI upscaler over local Sharp, but Clarity was too expensive ($0.13).
      // Real-ESRGAN (fal-ai/esrgan) provides excellent quality and is billed per compute second
      // ($0.00111/s). A typical upscale takes ~2s, costing ~$0.002 (₱0.10) per image.
      // ==========================================
      if (!project.generated_image_url || project.generated_image_url === 'REFUNDED') {
        return NextResponse.json({ error: "Step 1 (Auto-Trace) must be completed before upscaling." }, { status: 403 });
      }
      const upscaleInputUrl = normalizeUserImageUrl(project.generated_image_url, new URL(request.url).origin);
      if (!isOwnedStorageUrl(upscaleInputUrl, { userId: user.id, projectId }) || !(await validateUrlForSSRF(upscaleInputUrl, { allowedHosts: getAllowedStorageHosts() }))) {
        return NextResponse.json({ error: "Invalid or unauthorized generated image URL" }, { status: 400 });
      }

      // Mirror the stable fal.ai ESRGAN playground settings, but keep scale
      // adaptive so large garment outputs do not exceed save/upload limits.
      const UPSCALE_MODEL = "RealESRGAN_x4plus";
      const UPSCALE_TARGET_EDGE = 8192;
      const UPSCALE_TARGET_PIXELS = 32e6;
      const UPSCALE_MAX_SCALE = 8;
      let upscaleScale = UPSCALE_MAX_SCALE;
      let stepOneBuffer = null;
      const garment = project.trace_type === "mockup";
      let nativeMime;
      // Step 3 and retries read upscaled_image_url. Point it to the already
      // owned extract without copying or recompressing the original pixels.
      async function retainExtract(reason) {
        const { error } = await guardArtworkRevision(adminSupabase.from("projects")
          .update({ upscaled_image_url: project.generated_image_url, zip_url: null, zip_signature: null, zip_generated_at: null })
          .eq("id", projectId).eq("user_id", user.id)
          .eq("generated_image_url", project.generated_image_url), project).select("id").single();
        if (error) throw new Error("Could not save the original resolution for SVG. Reopen the project to resume.");
        logger.info("[API Step 2] Retained garment extract", { projectId, reason });
        return NextResponse.json({
          success: true, step: 2, persisted: true, processingMode: "native", reason,
          fileUrl: project.generated_image_url, mimeType: nativeMime,
        });
      }
      try {
        const sharp = (await import('sharp')).default;
        const fetchedStepOne = await fetchWithSSRFProtection(upscaleInputUrl, {
          allowedHosts: getAllowedStorageHosts(),
          // Step 1 accepts logo PNGs up to this limit. Reading that same saved
          // file with the smaller upload limit made Step 2 fail permanently.
          maxBytes: getFlatExtractMaxBytes(project.trace_type),
          allowedContentTypes: ['image/'],
        });
        stepOneBuffer = fetchedStepOne.buffer;
        const stepOneMeta = await sharp(stepOneBuffer).metadata();
        const longestEdge = Math.max(stepOneMeta.width || 0, stepOneMeta.height || 0);
        const area = (stepOneMeta.width || 0) * (stepOneMeta.height || 0);
        if (garment) {
          if (!fetchedStepOne.response.ok || !area) throw new Error("Unreadable saved extraction");
          nativeMime = `image/${stepOneMeta.format || "png"}`;
          if (longestEdge >= vectorInputLimit(body.svgEngine)) return retainExtract("resolution-sufficient");
          // Local transfer budget, independent of provider-side limits.
          if (stepOneBuffer.length > DEFAULT_MAX_IMAGE_BYTES) return retainExtract("large-input");
        }
        if (longestEdge > 0 && area > 0) {
          const byEdge = UPSCALE_TARGET_EDGE / longestEdge;
          const byArea = Math.sqrt(UPSCALE_TARGET_PIXELS / area);
          upscaleScale = Math.floor(Math.min(byEdge, byArea) * 2) / 2;
          upscaleScale = Math.min(UPSCALE_MAX_SCALE, Math.max(1, upscaleScale));
        }
        logger.info("[API Step 2] Measured step-1 image", {
          size: `${stepOneMeta.width}x${stepOneMeta.height}`,
          upscaleScale,
        });
      } catch (sizeErr) {
        if (garment || project.trace_type === "logo" || project.trace_type === "pattern") {
          throw new Error(`Could not prepare the preserved artwork for upscale: ${sizeErr.message}`);
        }
        upscaleScale = 2;
        console.warn("[API Step 2] Could not measure step-1 image, defaulting to 2x:", sizeErr.message);
      }

      // Keep Logo and Pattern workspaces non-generative after the edit pass.
      // Lanczos resampling adds vectorizer resolution without reinterpreting
      // text, colors, shapes, or composition.
      if (project.trace_type === "logo" || project.trace_type === "pattern") {
        const upscaledArtwork = await upscaleLogoDeterministically(stepOneBuffer, { pattern: project.trace_type === "pattern" });
        const { uploadToR2 } = await import("@/lib/cloudflare");
        const persistedUpscaledUrl = await uploadToR2(
          upscaledArtwork.buffer,
          `projects/${projectId}/upscaled_${Date.now()}.png`,
          upscaledArtwork.mimeType,
        );

        const { error: upscaleSaveError } = await guardArtworkRevision(adminSupabase
          .from('projects')
          .update({
            upscaled_image_url: persistedUpscaledUrl,
            zip_url: null,
            zip_signature: null,
            zip_generated_at: null,
          })
          .eq('id', projectId)
          .eq('user_id', user.id), project).select('id').single();
        if (upscaleSaveError) {
          logger.error("[API Step 2] Failed to record deterministic artwork upscale", {
            projectId,
            message: upscaleSaveError.message,
          });
          throw new Error("Failed to record persisted artwork upscale");
        }

        logger.info("[API Step 2] Artwork upscaled without generative reconstruction", {
          projectId,
          size: `${upscaledArtwork.width}x${upscaledArtwork.height}`,
          scale: upscaledArtwork.scale,
          bytes: upscaledArtwork.buffer.length,
        });

        return NextResponse.json({
          success: true,
          step: 2,
          fileUrl: persistedUpscaledUrl,
          mimeType: upscaledArtwork.mimeType,
          persisted: true,
          processingMode: project.trace_type === "pattern" ? "deterministic-pattern" : "deterministic-logo",
        });
      }

      let upscale;
      try {
        upscale = await upscaleWithEsrgan(upscaleInputUrl, upscaleScale, UPSCALE_MODEL, projectId);
      } catch (error) {
        if (garment && isUpscaleSizeLimit(error)) return retainExtract("upscale-size-limit");
        throw error;
      }
      const { upscaledResponse, upscaledBuffer, upscaledMimeType } = upscale;
      const responseMimeType = upscaledResponse.headers.get('content-type')?.split(';')[0] || '';
      const persistedMimeType = responseMimeType.startsWith('image/')
        ? responseMimeType
        : String(upscaledMimeType || '').startsWith('image/')
          ? upscaledMimeType
          : 'image/png';
      const upscaledExt = persistedMimeType === 'image/jpeg'
        ? 'jpg'
        : persistedMimeType === 'image/webp'
          ? 'webp'
          : 'png';
      const { uploadToR2 } = await import("@/lib/cloudflare");
      const persistedUpscaledUrl = await uploadToR2(
        upscaledBuffer,
        `projects/${projectId}/upscaled_${Date.now()}.${upscaledExt}`,
        persistedMimeType,
      );

      const { error: upscaleSaveError } = await guardArtworkRevision(adminSupabase
        .from('projects')
        .update({
          upscaled_image_url: persistedUpscaledUrl,
          zip_url: null,
          zip_signature: null,
          zip_generated_at: null,
        })
        .eq('id', projectId)
        .eq('user_id', user.id), project).select('id').single();
      if (upscaleSaveError) {
        logger.error("[API Step 2] Failed to record persisted upscale", {
          projectId,
          message: upscaleSaveError.message,
        });
        throw new Error("Failed to record persisted upscale");
      }

      logger.info("[API Step 2] Upscale persisted", {
        projectId,
        bytes: upscaledBuffer.length,
        mimeType: persistedMimeType,
      });

      return NextResponse.json({
        success: true,
        step: 2,
        fileUrl: persistedUpscaledUrl,
        mimeType: persistedMimeType,
        persisted: true,
      });

    }

    return NextResponse.json({ error: "Invalid step parameter" }, { status: 400 });

  } catch (error) {
    logger.error("[Trace API] Request failed", { message: error?.message, projectId, failedStep });

    let didRefund = false;
    const chargedAttemptFailed = usedIdempotentBilling && generationAttemptId && failedStep === '1' && !stepOnePersisted;
    if (chargedAttemptFailed && error?.garmentContentBlock) {
      try {
        const { error: recordError } = await adminSupabase.from("generation_attempts").update({
          error_code: garmentModerationCode, provider_request_id: error.providerRequestId,
          updated_at: new Date().toISOString(),
        }).eq("id", generationAttemptId).eq("user_id", userId).eq("status", "processing");
        if (recordError) throw recordError;
      } catch (recordError) {
        logger.warn("[Garment] Could not save provider rejection before refund", { projectId, code: recordError?.code || recordError?.name });
      }
    }
    try {
      if (projectId) {
        // Record the failure. /api/refund requires this stamp, so a successful
        // run can no longer be passed off as a failed one.
        if (!error?.previousCropDeclined) {
          let stampQuery = adminSupabase
            .from('projects')
            .update({ failed_at: new Date().toISOString(), failed_step: `step${failedStep}` })
            .eq('id', projectId);
          if (userId) stampQuery = stampQuery.eq('user_id', userId);
          await stampQuery;
        }

        // Only refund when the run produced nothing the user can keep.
        // Step 1 succeeding and step 2 failing is NOT refundable: the flat
        // extract is already saved and downloadable. The old code refunded
        // anyway AND overwrote generated_image_url with the string 'REFUNDED',
        // destroying the pointer to an R2 object the user had paid for.
        const { data: current } = await adminSupabase
          .from('projects')
          .select('user_id, credit_deducted, refunded, generated_image_url, upscaled_image_url, svg_url')
          .eq('id', projectId)
          .single();

        const hasUsableOutput = Boolean(
          current?.svg_url ||
          current?.upscaled_image_url ||
          (current?.generated_image_url && current.generated_image_url !== 'REFUNDED')
        );

        // An older output belongs to an older charge. It must not prevent a
        // refund of this new attempt; only this attempt's saved output does.
        if (chargedAttemptFailed) {
          const refund = await refundGenerationAttempt({
            userId,
            attemptId: generationAttemptId,
            action: 'Refund (Failed Generation)',
            errorCode: error?.garmentContentBlock ? garmentModerationCode : error?.code || 'TRACE_STEP_FAILED',
          });
          didRefund = refund?.status === 'refunded' || refund?.status === 'already_refunded';
          if (error?.garmentContentBlock && refund?.status === 'not_eligible') {
            const { data: settled } = await adminSupabase.from("generation_attempts").select("status")
              .eq("id", generationAttemptId).eq("user_id", userId).maybeSingle();
            didRefund = settled?.status === 'refunded';
          }
        } else if (current?.credit_deducted && !current.refunded && !hasUsableOutput) {
          // Move the money FIRST, then mark it. The old order set refunded=true
          // before the transfer, so a failed transfer left the ledger and the
          // balance disagreeing with no way to retry.
          const { data: refundRows, error: refundRpcErr } = await adminSupabase
            .rpc('refund_project_credit', {
              target_user_id: current.user_id,
              target_project_id: projectId,
              refund_action: 'Refund',
              failed_step_value: `step${failedStep}`,
              mark_generated_refunded: false,
            });
          const refund = Array.isArray(refundRows) ? refundRows[0] : refundRows;
          if (!refundRpcErr && refund?.status === 'refunded') {
            didRefund = true;
          } else {
            logger.error("[Billing] Project refund failed; left eligible for retry", { projectId, error: refundRpcErr || refund });
          }
        }
      }
    } catch (refundErr) {
      logger.error("[Billing] Refund exception", { projectId, message: refundErr?.message });
    }

    // Never expose raw internal provider messages (API keys, billing details,
    // provider stack traces) to the client. fal.ai can surface account/billing
    // problems as a plain "Forbidden"; classify that as an operational outage
    // and keep the user's project recoverable/refundable.
    const clientError = getClientTraceError(error, didRefund, Boolean(chargedAttemptFailed && error?.garmentContentBlock && !didRefund));
    if (didRefund && chargedAttemptFailed) clientError.body.refundedClaws = chargeAmount;
    return NextResponse.json(clientError.body, { status: clientError.status });
  }
}
