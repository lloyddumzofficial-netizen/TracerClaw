import sharp from "sharp";

// Compare regions rather than individual pixels. Folds and flattening shift
// the print, and individual thread-sized strokes rarely register perfectly.
const GRID = 16;
const SAMPLES = 24;
const SIDE = GRID * SAMPLES;

async function samplePrint(buffer) {
  return sharp(buffer)
    .resize(SIDE, SIDE, { fit: "fill", kernel: "nearest" })
    .removeAlpha().toColourspace("srgb").raw().toBuffer();
}

function texture(data, tile) {
  const left = (tile % GRID) * SAMPLES;
  const top = Math.floor(tile / GRID) * SAMPLES;
  const tones = [];
  let changes = 0;
  for (let y = top; y < top + SAMPLES; y++) {
    for (let x = left; x < left + SAMPLES; x++) {
      const i = (y * SIDE + x) * 3;
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (Math.max(r, g, b) - Math.min(r, g, b) > 24) continue;
      const tone = (r + 2 * g + b) / 4;
      tones.push(tone);
      if (x > left && Math.abs(g - data[i - 2]) > 10) changes++;
      if (y > top && Math.abs(g - data[i - SIDE * 3 + 1]) > 10) changes++;
    }
  }
  // Reject colored areas, solid fills, isolated borders and gradual shadows.
  if (tones.length < SAMPLES ** 2 * 0.9 || changes < tones.length * 0.25) return null;
  tones.sort((a, b) => a - b);
  return { low: tones[Math.floor(tones.length * 0.1)], high: tones[Math.floor(tones.length * 0.9)] };
}

export async function matchGarmentContrast(source, flat) {
  const meta = await sharp(flat).metadata();
  if (meta.format !== "png" || meta.space !== "srgb" || meta.depth !== "uchar" ||
      meta.width * meta.height > 20e6 || meta.channels < 3 || meta.hasProfile) return flat;

  const original = await samplePrint(source);
  const extracted = await samplePrint(flat);
  const candidates = new Float32Array(GRID * GRID);
  const mask = Buffer.alloc(candidates.length);
  const reductions = [];
  for (let i = 0; i < mask.length; i++) {
    const a = texture(original, i);
    if (!a || a.high > 120 || a.high - a.low < 15) continue;
    const b = texture(extracted, i);
    if (!b || b.low > 45 || b.high > 165 ||
        b.high - b.low < (a.high - a.low) * 1.3 || b.high - a.high < 12) continue;
    candidates[i] = (b.high - a.high) / (b.high - b.low);
  }
  for (let i = 0; i < mask.length; i++) {
    if (!candidates[i]) continue;
    const neighbours = [i - GRID, i + GRID, i % GRID ? i - 1 : -1, (i + 1) % GRID ? i + 1 : -1];
    if (neighbours.filter(j => candidates[j]).length < 2) continue;
    mask[i] = 255;
    reductions.push(candidates[i]);
  }
  // A small badge or a single shadow is insufficient evidence. Apply one
  // robust correction across the texture to avoid copying folds back in.
  if (reductions.length < 8) return flat;
  reductions.sort((a, b) => a - b);
  const strength = Math.min(0.32, reductions[Math.floor(reductions.length / 2)]);
  const { data, info } = await sharp(flat).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const weights = await sharp(mask, { raw: { width: GRID, height: GRID, channels: 1 } })
    .resize(width, height, { fit: "fill", kernel: "linear" }).greyscale().raw().toBuffer();
  for (let i = 0; i < weights.length; i++) {
    if (!weights[i]) continue;
    const p = i * channels;
    if (channels === 4 && data[p + 3] !== 255) continue;
    const high = Math.max(data[p], data[p + 1], data[p + 2]);
    const low = Math.min(data[p], data[p + 1], data[p + 2]);
    // Fade out before colored ink and highlights. Keep the darkest ink,
    // alpha and pixel coordinates intact. Only the mask is resampled.
    if (high - low >= 24 || high >= 190 || low <= 16) continue;
    const fade = Math.min(1, (24 - (high - low)) / 12, (190 - high) / 30);
    const delta = Math.round((low - 16) * strength * fade * weights[i] / 255);
    data[p] -= delta;
    data[p + 1] -= delta;
    data[p + 2] -= delta;
  }
  // Palette quantization would also change pixels outside the mask.
  return sharp(data, { raw: { width, height, channels } }).png({ palette: false }).toBuffer();
}
