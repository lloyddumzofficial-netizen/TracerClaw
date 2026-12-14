import {
  buildNanoBananaPrompt,
  buildNanoBananaSystemPrompt,
  getNanoBananaInputTuning,
  NANO_BANANA_EDIT_MODEL,
  resolveTracePromptMode,
} from "./tracePrompts";

const ASPECT_RATIOS = {
  "21:9": 21 / 9, "16:9": 16 / 9, "3:2": 3 / 2, "4:3": 4 / 3, "5:4": 5 / 4,
  "1:1": 1, "4:5": 4 / 5, "3:4": 3 / 4, "2:3": 2 / 3, "9:16": 9 / 16,
};

export function buildFlatTraceRequest({ traceType, aiPrompt, sourceUrl, metadata, resolution = "1K" }) {
  let aspectRatio = "auto";
  if (traceType !== "logo" && traceType !== "pattern" && metadata?.width && metadata?.height) {
    const sourceRatio = metadata.width / metadata.height;
    let closestDistance = Infinity;
    for (const [label, ratio] of Object.entries(ASPECT_RATIOS)) {
      const distance = Math.abs(sourceRatio - ratio);
      if (distance < closestDistance) {
        closestDistance = distance;
        aspectRatio = label;
      }
    }
  }

  const mode = resolveTracePromptMode(traceType, aiPrompt);
  const tuning = getNanoBananaInputTuning(mode);
  const garment = traceType === "mockup";
  return {
    model: garment ? "google/nano-banana-3/edit" : NANO_BANANA_EDIT_MODEL,
    input: {
      image_urls: [sourceUrl],
      prompt: buildNanoBananaPrompt(mode),
      system_prompt: buildNanoBananaSystemPrompt(mode),
      aspect_ratio: aspectRatio,
      ...tuning,
      ...(garment && { resolution }),
    },
  };
}
