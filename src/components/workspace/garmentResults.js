import { isGarmentProject } from "@/lib/artworkEdits";

export function savedRaster(project) {
  return [project?.upscaled_image_url, project?.generated_image_url]
    .find(url => url && url !== "REFUNDED");
}

export function canCompareArtwork(project) {
  return Boolean(project?.svg_url || (isGarmentProject(project) && savedRaster(project)));
}

export function pendingOutputLabel(project) {
  const raster = savedRaster(project);
  if (!isGarmentProject(project) || !raster || project.svg_url) return "";
  if (!project.upscaled_image_url) return "Flat Extract saved · HD and SVG pending";
  return raster === project.generated_image_url
    ? "Native size saved · SVG pending"
    : "HD Upscale saved · SVG pending";
}
