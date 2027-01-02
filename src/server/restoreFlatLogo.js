import sharp from "sharp";

// Only trust a clean, already isolated mark. Photos, fabric, tinted backgrounds
// and continuous tones must keep the provider's cleanup.
function flatPalette(rgb, width, height, interiorOnly = false) {
  const counts = new Map();
  let ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      if (rgb[i] === 255 && rgb[i + 1] === 255 && rgb[i + 2] === 255) continue;
      if (!x || !y || x === width - 1 || y === height - 1) return null;
      ink++;
      const color = rgb.readUIntBE(i, 3);
      if (interiorOnly && (rgb.readUIntBE(i - 3, 3) !== color || rgb.readUIntBE(i + 3, 3) !== color ||
        rgb.readUIntBE(i - width * 3, 3) !== color || rgb.readUIntBE(i + width * 3, 3) !== color)) continue;
      counts.set(color, (counts.get(color) || 0) + 1);
      if (counts.size > 16384) return null;
    }
  }
  if (ink < width * height * 0.02) return null;
  const solids = [...counts].filter(([, n]) => n >= (interiorOnly ? 4 : Math.max(16, ink / 1000)));
  if (solids.length > 32 || solids.reduce((sum, [, n]) => sum + n, 0) < ink * (interiorOnly ? 0.7 : 0.85)) return null;
  return new Set([0xffffff, ...solids.map(([color]) => color)]);
}

export async function logoFillReference(hd) {
  const { data, info } = await sharp(hd).flatten({ background: "#fff" }).toColourspace("srgb")
    .resize(640, 640, { fit: "inside", withoutEnlargement: true, kernel: sharp.kernel.nearest })
    .raw().toBuffer({ resolveWithObject: true });
  return flatPalette(data, info.width, info.height, true);
}

function distance(a, i, b, j) {
  return Math.max(Math.abs(a[i] - b[j]), Math.abs(a[i + 1] - b[j + 1]), Math.abs(a[i + 2] - b[j + 2]));
}

export async function restoreFlatLogo(source, result) {
  const { width, height, orientation, format } = await sharp(source).metadata();
  if (format !== "png" || orientation > 1 || Math.min(width, height) < 64 || width * height > 4e6) return result;
  const rgb = await sharp(source).flatten({ background: "#fff" }).toColourspace("srgb").raw().toBuffer();
  const palette = flatPalette(rgb, width, height);
  if (!palette) return result;

  const { width: w, height: h } = await sharp(result).metadata();
  if (w * h > 20e6 || Math.abs((w * height) / (h * width) - 1) > 0.01) return result;
  const proof = await sharp(result).flatten({ background: "#fff" }).resize(width, height, { fit: "fill" }).raw().toBuffer();
  // Check local disagreement at source scale. A whole missing stroke can be
  // insignificant in a global average. Never paste isolated patches of type.
  const stride = Math.ceil(width / 8);
  const changes = new Uint8Array(stride * Math.ceil(height / 8));
  for (let p = 0; p < width * height; p++) {
    if (distance(rgb, p * 3, proof, p * 3) < 112) continue;
    const cell = Math.floor(p / width / 8) * stride + Math.floor((p % width) / 8);
    if (++changes[cell] >= 3) {
      return sharp(rgb, { raw: { width, height, channels: 3 } })
        .resize(w, h, { fit: "fill" }).png({ compressionLevel: 3 }).toBuffer();
    }
  }

  // Only snap a fill when both images agree locally. Leave antialiasing,
  // intentional shading and new high-resolution edge detail intact.
  const pixels = await sharp(result).flatten({ background: "#fff" }).raw().toBuffer();
  const columns = Int32Array.from({ length: w }, (_, x) => Math.floor((x + 0.5) * width / w) * 3);
  for (let y = 0; y < h; y++) {
    const row = Math.floor((y + 0.5) * height / h) * width * 3;
    for (let x = 0, i = y * w * 3; x < w; x++, i += 3) {
      const j = row + columns[x];
      if (distance(pixels, i, rgb, j) > 20 || !palette.has(rgb.readUIntBE(j, 3))) continue;
      pixels[i] = rgb[j];
      pixels[i + 1] = rgb[j + 1];
      pixels[i + 2] = rgb[j + 2];
    }
  }
  return sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).png({ compressionLevel: 3 }).toBuffer();
}
