export const GARMENT_CLAWS = Object.freeze({ "1K": 1, "2K": 2, "4K": 2 });

export function vectorInputLimit(svgEngine) {
  return svgEngine === "precision" ? 4096 : 3072;
}

// A saved raster is paid output. Continue the remaining stages without
// starting a second extraction or charging the base Claw again.
export function getTraceResumePlan(project, svgEngine = "standard", resolution = "1K") {
  const hasExtract = Boolean(project?.generated_image_url && project.generated_image_url !== "REFUNDED");
  const hasUpscale = Boolean(project?.upscaled_image_url);
  const hasSvg = Boolean(project?.svg_url);
  const resumeVectorization = hasUpscale && !hasSvg;
  const resumeUpscale = hasExtract && !hasUpscale && !hasSvg;
  const hasSavedOutput = resumeVectorization || resumeUpscale;

  const baseCost = project?.trace_type === "mockup" ? GARMENT_CLAWS[resolution] : 1;
  return {
    resumeVectorization,
    resumeUpscale,
    creditCost: (hasSavedOutput ? 0 : baseCost) + (svgEngine === "precision" ? 1 : 0),
  };
}
