import sharp from "sharp";
import { DESIGN_IMAGE_MAX_PIXELS, validateDesignImage } from "@/lib/designExtractImagePolicy";

export const DECOMPOSITION_MODEL = "google/nano-banana-3/layer-decomposition";
const layerCount = 6;
function invalid(message) {
  throw Object.assign(new Error(message), { status: 422, designExtractError: true });
}

export function decompositionFiles(data) {
  const files = data?.layers;
  if (!Array.isArray(files) || files.length < 3 || files.length > layerCount ||
      files.some(file => typeof file?.url !== "string" || !file.url)) {
    invalid("The provider returned an incomplete layer stack. Your original is unchanged.");
  }
  return files;
}

// Older jobs rejected an opaque plate anywhere except index zero.
export function canRestoreDecomposition(job, project) {
  return job?.model === DECOMPOSITION_MODEL && job.kind === "extract" &&
    job.status === "failed" && job.error === "A foreground layer is missing transparency. Your original is unchanged." &&
    Boolean(job.request_id) && ["local", "legacy"].includes(job.processor) &&
    job.base_revision === project.revision && project.manifest.layers.length === 0;
}

// Classify by pixels, not channel count. Even a solid plate can be RGBA.
// Retain only the placement metadata between decodes, not six raw bitmaps.
export async function decodeDecompositionLayer(bytes, index, width, height) {
  try {
    const image = sharp(bytes, { limitInputPixels: DESIGN_IMAGE_MAX_PIXELS });
    const metadata = await image.metadata();
    validateDesignImage(metadata);
    if (metadata.format !== "png" || metadata.pages > 1) invalid("The provider returned an invalid PNG layer.");
    if (index && (metadata.width !== width || metadata.height !== height)) {
      invalid("The extracted layers have different canvas sizes and cannot be aligned.");
    }
    const decoded = await image.ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let alpha = 3;
    while (alpha < decoded.data.length && decoded.data[alpha] === 255) alpha += 4;
    return { ...decoded, opaque: alpha >= decoded.data.length };
  } catch (error) {
    if (error.designExtractError && error.status === 422) throw error;
    invalid("An extracted layer could not be decoded safely. Your original is unchanged.");
  }
}

export function orderDecompositionLayers(entries, warnings) {
  // Some fal results append the background. Move only the opaque plate,
  // keeping the original relative order of all foreground graphics.
  const plates = entries.filter(entry => entry.opaque);
  const base = plates[0] || entries.find(entry => entry.index === 0);
  if (!base) invalid("The extracted background was empty. Your original is unchanged.");
  const graphics = entries.filter(entry => entry !== base && !entry.opaque);
  if (!graphics.length) invalid("No complete graphics could be separated from this artwork.");
  if (plates.length > 1) warnings.add("Extra opaque layers were omitted to keep the graphics visible. Check the composition against the original.");
  return [base, ...graphics].map(({ layer }, index) => ({
    ...layer, name: index === 0 ? "Background" : `Graphic ${index}`,
  }));
}
