import sharp from "sharp";
import { fetchWithSSRFProtection, getAllowedProviderHosts } from "@/lib/ssrf";
import { getFlatExtractMaxBytes } from "@/lib/traceAssetLimits";
import { logger } from "@/lib/logger";
import { matchGarmentContrast } from "./garmentContrast";
import { finishGarment } from "./extendGarmentSides";
import { restoreFlatLogo } from "./restoreFlatLogo";

export async function prepareFlatTraceOutput(image, metadata, traceType, resolution, sourceBuffer, sideExtension = 0, accuracy) {
  const outputUrl = image.url;
  const { response: imgRes, buffer: generatedBuffer } = await fetchWithSSRFProtection(outputUrl, {
    allowedHosts: getAllowedProviderHosts(),
    maxBytes: getFlatExtractMaxBytes(traceType),
    allowedContentTypes: ['image/'],
  });
  if (!imgRes.ok) throw new Error("Failed to download generated image from fal.ai URL");
  // A successful HTTP response is not proof of a usable image. Validate
  // before persistence; otherwise corrupted output can consume a Claw.
  const genMeta = await sharp(generatedBuffer).metadata();
  if (!genMeta?.width || !genMeta?.height) throw new Error("The AI provider returned an unreadable image.");

  let generatedImageBuffer = generatedBuffer;
  let sourceSides;
  let generatedMimeType = image.content_type || "image/jpeg";

  // ── Re-registration: restore the source aspect ratio ──
  // fal only accepts a fixed enum of aspect ratios, so `targetAspectRatio` is the
  // *nearest* match and can be several percent off the real source ratio. That
  // offset makes the before/after slider tear. Stretch the output back onto the
  // exact source ratio so the two layers register pixel-for-pixel. We scale up
  // rather than down so none of the 2K detail is thrown away.
  if (metadata?.width && metadata?.height) {
    try {
      const sourceRatio = metadata.width / metadata.height;
      const generatedRatio = genMeta.width / genMeta.height;

      if (Math.abs(generatedRatio - sourceRatio) / sourceRatio > 0.005) {
        // Area-preserving reshape: keep roughly the same pixel budget the model
        // produced and just redistribute it onto the source ratio. Growing the
        // short edge instead (the obvious approach) inflates the image, and that
        // inflation then gets multiplied by the step-2 upscaler.
        const genArea = genMeta.width * genMeta.height;
        let targetH = Math.round(Math.sqrt(genArea / sourceRatio));
        let targetW = Math.round(targetH * sourceRatio);

        const MAX_EDGE = traceType === "mockup" && resolution === "4K" ? 8192 : 4096;
        const longest = Math.max(targetW, targetH);
        if (longest > MAX_EDGE) {
          const shrink = MAX_EDGE / longest;
          targetW = Math.round(targetW * shrink);
          targetH = Math.round(targetH * shrink);
        }

        generatedImageBuffer = await sharp(generatedBuffer)
          .resize(targetW, targetH, { fit: 'fill', kernel: 'lanczos3' })
          // effort:1 like step 3 — full-effort PNG encoding on a 16MP
          // image costs seconds of the function's remaining budget for a
          // marginal size win.
          .png(traceType === "logo" ? { compressionLevel: 3 } : { effort: 1 })
          .toBuffer();
        generatedMimeType = "image/png";
        logger.info("[Trace] Re-registered generated image", { from: `${genMeta.width}x${genMeta.height}`, to: `${targetW}x${targetH}`, sourceRatio: sourceRatio.toFixed(4) });
      }
    } catch (registrationErr) {
      // Non-fatal: a slightly mis-registered image still beats a failed generation.
      console.warn("[Trace] Aspect re-registration skipped:", registrationErr.message);
    }
  }
  if (traceType === "logo" && sourceBuffer && generatedMimeType === "image/png") {
    try {
      const restored = await restoreFlatLogo(sourceBuffer, generatedImageBuffer);
      if (restored.length <= getFlatExtractMaxBytes(traceType)) generatedImageBuffer = restored;
    } catch (error) {
      logger.warn("[Trace] Skipped logo fidelity pass", { reason: error.name });
    }
  }
  if (traceType === "mockup" && sourceBuffer && generatedMimeType === "image/png") {
    try {
      generatedImageBuffer = await matchGarmentContrast(sourceBuffer, generatedImageBuffer);
    } catch (error) {
      // An optional tone adjustment must never invalidate a paid extraction.
      logger.warn("[Trace] Skipped garment contrast matching", { reason: error.name });
    }
  }
  // Register and match tone on the true crop first. All following stages read
  // the same expanded asset, including HD/SVG retries on a reopened project.
  if (traceType === "mockup" && (sideExtension || accuracy?.locks?.length)) {
    ({ buffer: generatedImageBuffer, sourceSides } = await finishGarment(
      generatedImageBuffer, sideExtension, accuracy, sourceBuffer,
    ));
    if (generatedImageBuffer.length > getFlatExtractMaxBytes(traceType)) {
      throw new Error("Expanded garment exceeds the processing limit.");
    }
    generatedMimeType = "image/png";
  }
  return { generatedImageBuffer, generatedMimeType, sourceSides };
}
