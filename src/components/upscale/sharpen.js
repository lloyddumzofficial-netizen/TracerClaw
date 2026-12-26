// Native-resolution luminance unsharp mask. One shared correction for RGB
// avoids colored edges around lettering. Leave transparent boundaries alone.
export function sharpenDetails(pixels, width, height) {
  const radius = Math.max(width, height) >= 3072 ? 4 : 2;
  const side = 2 * radius + 1;
  const area = side * side;
  const luma = new Uint8Array(width * height);
  const sums = new Uint16Array(width * height);
  for (let i = 0; i < luma.length; i++) {
    const p = 4 * i;
    luma[i] = (54 * pixels[p] + 183 * pixels[p + 1] + 19 * pixels[p + 2] + 128) >> 8;
  }

  // Rolling sums in each direction keep work linear even on 4K images.
  // A sentinel flags rows whose blur window touches non-opaque pixels.
  for (let y = 0; y < height; y++) {
    let sum = 0;
    let lastAlpha = -side;
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      sum += luma[i];
      if (x >= side) sum -= luma[i - side];
      if (pixels[4 * i + 3] !== 255) lastAlpha = x;
      if (x >= side - 1) sums[i - radius] = x - lastAlpha < side ? 65535 : sum;
    }
  }

  for (let x = radius; x < width - radius; x++) {
    let sum = 0;
    for (let y = 0; y < height; y++) {
      const end = y * width + x;
      sum += sums[end];
      if (y >= side) sum -= sums[end - side * width];
      if (y < side - 1 || sum >= 65535) continue;
      const i = end - radius * width;
      const value = luma[i];
      const detail = value - sum / area;
      // Ignore low-level noise and constrain overshoot to nearby tones.
      if (Math.abs(detail) <= 2) continue;
      const dx = radius;
      const dy = radius * width;
      const low = Math.min(value, luma[i - dx], luma[i + dx], luma[i - dy], luma[i + dy]);
      const high = Math.max(value, luma[i - dx], luma[i + dx], luma[i - dy], luma[i + dy]);
      const correction = Math.round(Math.max(low - value, -22,
        Math.min(high - value, 22, (detail - Math.sign(detail) * 2) * 0.95)));
      const p = 4 * i;
      pixels[p] += correction;
      pixels[p + 1] += correction;
      pixels[p + 2] += correction;
    }
  }
}
