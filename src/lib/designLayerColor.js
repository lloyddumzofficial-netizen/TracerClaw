export const DEFAULT_LAYER_COLOR = { hue: 0, saturation: 100, brightness: 100 };

export function normalizeLayerColor(value) {
  if (value == null) return null;
  const { hue, saturation, brightness } = value;
  if (![hue, saturation, brightness].every(Number.isFinite) ||
      hue < -180 || hue > 180 || saturation < 0 || saturation > 200 || brightness < 0 || brightness > 200) {
    throw new Error("Invalid layer color adjustment");
  }
  if (hue === 0 && saturation === 100 && brightness === 100) return null;
  return { hue, saturation, brightness };
}

export function layerColorFilter(value) {
  const color = normalizeLayerColor(value);
  return color ? `hue-rotate(${color.hue}deg) saturate(${color.saturation}%) brightness(${color.brightness}%)` : undefined;
}

export async function renderLayerBitmap(blob, width, height, adjustments) {
  const image = await createImageBitmap(blob);
  try {
    const canvas = new OffscreenCanvas(width || image.width, height || image.height);
    const context = canvas.getContext("2d");
    const filter = layerColorFilter(adjustments);
    if (filter) {
      if (!("filter" in context)) throw new Error("Color-adjusted export requires canvas filter support.");
      context.filter = filter;
    }
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    image.close();
  }
}

export async function bakeLayerColor(blob, adjustments) {
  if (!normalizeLayerColor(adjustments)) return blob;
  const canvas = await renderLayerBitmap(blob, null, null, adjustments);
  return canvas.convertToBlob({ type: "image/png" });
}
