import sharp from "sharp";
import { SIDE_EXTENSIONS } from "@/lib/garmentSides";
import { paintGarmentMargins } from "@/lib/garmentMargins";
import { stripBox, useStrip } from "@/lib/garmentAccuracy";

// Reinsert only the explicit selections after registration and tone matching.
// Raw copies keep overlapping selections idempotent, even with alpha.
async function lockGarmentDetails(data, info, padding, source, locks) {
  const width = info.width - 2 * padding;
  const { height } = info;
  const pixels = await sharp(source).autoOrient().resize(width, height, { fit: "fill" })
    .toColourspace("srgb").ensureAlpha().raw().toBuffer();
  for (const box of locks) {
    const start = Math.round(box.x * width);
    const end = Math.round((box.x + box.width) * width);
    const bottom = Math.round((box.y + box.height) * height);
    for (let y = Math.round(box.y * height); y < bottom; y++) {
      const from = (width * y + start) * 4;
      pixels.copy(data, (info.width * y + padding + start) * 4, from, (width * y + end) * 4);
    }
  }
}

async function sourceSides(data, info, padding, reference) {
  const used = [false, false];
  if (!reference) return used;
  try {
    const source = sharp(reference.buffer, { limitInputPixels: 64_000_000 }).autoOrient();
    const meta = await source.metadata();
    const { width, height } = meta.autoOrient || meta;
    for (const side of [0, 1]) {
      const box = stripBox(reference.rect, width, height, info.width - padding * 2, padding, side);
      if (!box) continue;
      const strip = source.clone().extract(box.area)
        .resize(padding + box.overlap, info.height, { fit: "fill" }).toColourspace("srgb");
      if (info.channels === 4) strip.ensureAlpha();
      else strip.removeAlpha();
      used[side] = useStrip(data, info, padding, side, await strip.raw().toBuffer(), box.overlap);
    }
  } catch {
    // An unreadable optional reference must not discard a successful extraction.
  }
  return used;
}

export async function extendGarmentSides(flat, percent, accuracy) {
  return (await finishGarment(flat, percent, accuracy)).buffer;
}

export async function finishGarment(flat, percent, accuracy, source) {
  if (!SIDE_EXTENSIONS.includes(percent)) throw new RangeError("Invalid garment extension");
  const locks = accuracy?.locks || [];
  if (!percent && !locks.length) return { buffer: flat };
  const image = sharp(flat);
  const { width, height } = await image.metadata();
  const padding = Math.round(width * percent / 100);
  if ((percent && !padding) || (width + 2 * padding) * height > 32_000_000) {
    throw new RangeError("Unsupported expanded garment size");
  }
  // One buffer for the full result. Never resize, blend or redraw its center.
  if (locks.length) image.toColourspace("srgb").ensureAlpha();
  if (padding) image.extend({ left: padding, right: padding, extendWith: "copy" });
  const { data, info } = await image.raw().toBuffer({ resolveWithObject: true });
  if (locks.length) await lockGarmentDetails(data, info, padding, source, locks);
  const used = padding ? await sourceSides(data, info, padding, accuracy?.reference) : undefined;
  paintGarmentMargins(data, info, padding, used, locks);
  const buffer = await sharp(data, { raw: info }).png({ palette: false, compressionLevel: 3 }).toBuffer();
  return { buffer, sourceSides: used };
}
