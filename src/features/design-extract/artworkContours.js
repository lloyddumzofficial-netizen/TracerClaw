// Preview geometry only. Work on a bounded thumbnail of the decoded image,
// never the original pixels used for processing, downloads or exports.
export function artworkContours(image, source) {
  const scale = Math.min(1, (source ? 288 : 256) / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  let pixels;
  try {
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(image, 0, 0, w, h);
    pixels = context.getImageData(0, 0, w, h).data;
  } catch {
    // Some hosts permit display but not canvas reads. Use the scan motion.
    return { paths: [] };
  }

  // Prefer the cutout's alpha. On opaque artwork look for closed, high
  // contrast shapes, leaving low-contrast or very busy images unmarked.
  const tone = new Uint8Array(w * h);
  let transparent = 0, whiteBorder = 0, sum = 0, dark = 255, bright = 0;
  for (let i = 0; i < tone.length; i++) {
    const j = i * 4;
    if (pixels[j + 3] < 96) transparent++;
    if (i < w || i >= w * (h - 1) || i % w === 0 || i % w === w - 1) {
      if (Math.min(pixels[j], pixels[j + 1], pixels[j + 2]) >= 244) whiteBorder++;
    }
    tone[i] = (pixels[j] * 3 + pixels[j + 1] * 6 + pixels[j + 2]) / 10;
    sum += tone[i];
    dark = Math.min(dark, tone[i]);
    bright = Math.max(bright, tone[i]);
  }
  const alpha = transparent > tone.length * .015;
  // Automatic extraction returns a white matte on many production tiles.
  // An average luminance threshold loses pale ink and splits multi-colour art.
  const whiteMatte = whiteBorder >= (2 * w + 2 * h - 4) * .84;
  const silhouette = alpha || whiteMatte;
  if (!silhouette && bright - dark < 40) return { paths: [] };
  const threshold = sum / tone.length;
  const stride = w + 1;
  const mask = new Uint8Array(stride * (h + 1));
  let left = w, top = h, right = 0, bottom = 0;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const j = i * 4;
      mask[y * stride + x] = alpha ? pixels[j + 3] >= 96 :
        whiteMatte ? Math.min(pixels[j], pixels[j + 1], pixels[j + 2]) < 239 : tone[i] < threshold;
      if (mask[y * stride + x]) {
        left = Math.min(left, x);
        top = Math.min(top, y);
        right = Math.max(right, x + 1);
        bottom = Math.max(bottom, y + 1);
      }
    }
  }
  const bounds = silhouette && right > left ? {
    x: left / w, y: top / h, width: (right - left) / w, height: (bottom - top) / h,
  } : null;
  const shapes = contours(mask, w, h, silhouette, source);
  // A logo often has a single outer silhouette. Include interior details too.
  if (source && silhouette && shapes.length === 1 && bright - dark >= 40) {
    for (let i = 0; i < tone.length; i++) {
      const p = i + Math.floor(i / w);
      mask[p] = mask[p] && tone[i] > (dark + bright) / 2;
    }
    const details = contours(mask, w, h, true, true);
    shapes.push(...details.filter(s => s.area > .007 * w * h && s.area < shapes[0].area * .8));
  }
  // A second, brighter threshold separates adjacent letters on busy artwork.
  // Keep distinct edges only, so both passes don't trace the same shape.
  if (source && !silhouette) {
    for (let i = 0; i < tone.length; i++) {
      mask[i + Math.floor(i / w)] = tone[i] < threshold + (bright - dark) * .14;
    }
    const extra = contours(mask, w, h, false, true);
    const covered = new Uint8Array(w * h);
    const cell = ([x, y]) => Math.round(y * h) * w + Math.round(x * w);
    for (const shape of shapes) {
      for (const point of shape.points) {
        const p = cell(point);
        for (const row of [p - w, p, p + w]) covered.fill(1, Math.max(0, row - 1), row + 2);
      }
    }
    shapes.push(...extra.filter(({ points }) =>
      points.reduce((sum, point) => sum + covered[cell(point)], 0) < points.length * .5));
  }
  // Visit every retained contour in reading order, lifting across gaps.
  shapes.sort((a, b) => a.points[0][1] - b.points[0][1]);
  for (let i = 0; i < shapes.length;) {
    let j = i + 1;
    while (j < shapes.length && shapes[j].points[0][1] - shapes[i].points[0][1] < .08) j++;
    const row = shapes.slice(i, j).sort((a, b) => a.points[0][0] - b.points[0][0]);
    shapes.splice(i, j - i, ...row);
    i = j;
  }
  return { bounds, paths: shapes.map(smoothSamples), whiteMatte: whiteMatte && !alpha };
}

function contours(mask, w, h, silhouette, source) {
  const stride = w + 1;
  // Walk the exposed pixel edges clockwise, keeping diagonal islands separate.
  const edges = new Uint8Array(mask.length);
  for (let p = 0; p < mask.length; p++) {
    if (!mask[p]) continue;
    if (!mask[p - stride]) edges[p] |= 1;
    if (!mask[p + 1]) edges[p + 1] |= 2;
    if (!mask[p + stride]) edges[p + stride + 1] |= 4;
    if (!mask[p - 1]) edges[p + stride] |= 8;
  }
  const steps = [1, stride, -1, -stride];
  const shapes = [];
  for (let start = 0; start < edges.length; start++) {
    if (!edges[start]) continue;
    let p = start, direction = 0, area = 0, touchesBorder = false;
    const points = [];
    do {
      if (!edges[p]) return []; // Never keep searching an open contour.
      const x = p % stride, y = Math.floor(p / stride);
      if (!x || !y || x === w || y === h) touchesBorder = true;
      points.push([x / w, y / h]);
      direction = (direction + 1) % 4;
      while (!(edges[p] & (1 << direction))) direction = (direction + 3) % 4;
      edges[p] &= ~(1 << direction);
      p += steps[direction];
      area += x * (Math.floor(p / stride) - y);
    } while (p !== start);
    // On opaque designs, both light and dark islands count, but not the
    // background connected to the frame. Ignore specks and winding noise.
    if (!silhouette && touchesBorder) continue;
    if (!silhouette) area = Math.abs(area);
    const minimum = silhouette ? .001 : source ? .0015 : .006;
    if (area >= Math.max(4, w * h * minimum) && area < w * h * .97 &&
        points.length < (silhouette ? 30 : 13) * Math.sqrt(area)) {
      shapes.push({ area, points });
    }
  }
  return shapes.sort((a, b) => b.area - a.area);
}

function smoothSamples({ points }) {
  const samples = Math.min(320, Math.ceil(points.length / 1.6));
  return Array.from({ length: samples }, (_, i) => {
    const first = Math.floor(i * points.length / samples);
    const end = Math.floor((i + 1) * points.length / samples);
    let x = 0, y = 0;
    for (let p = first; p < end; p++) { x += points[p][0]; y += points[p][1]; }
    return [x / (end - first), y / (end - first)];
  });
}
