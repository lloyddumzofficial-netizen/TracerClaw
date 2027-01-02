import { SIDE_EXTENSIONS } from "./garmentSides";

// Physical units are consistent throughout. The center is never scaled to
// cover missing bleed. Round up to an available preset, even between stops.
export function panelFit(center, panel, bleed, factor, sourceRatio, panelRatio) {
  if (![center, panel, factor, sourceRatio].every(n => Number.isFinite(n) && n > 0) ||
      !Number.isFinite(bleed) || bleed < 0 ||
      (panelRatio != null && (!Number.isFinite(panelRatio) || panelRatio <= 0))) return null;
  const required = panel + 2 * bleed;
  if (!Number.isFinite(required + center * factor + center / sourceRatio + panel / (panelRatio || 1))) return null;
  const short = Math.max(0, (required - center * factor) / 2);
  const vertical = panelRatio ? Math.max(0, (panel / panelRatio + 2 * bleed - center / sourceRatio) / 2) : null;
  const preset = SIDE_EXTENSIONS.find(p => center * (1 + p / 50) >= required - 1e-9);
  return { short, vertical, preset, required };
}

// Compare matching *center* tiles. Color drift and changes in local contrast
// are review cues. Removing an emblem or a fold can be intentional.
export function reviewTiles(source, result, width, height) {
  const tiles = Array.from({ length: 24 }, (_, index) => ({ index, sum: 0, count: 0 }));
  let details = 0, left = 0, right = 0;
  for (let y = 1; y < height; y++) {
    for (let x = 1; x < width; x++) {
      const tile = tiles[Math.floor(y * 6 / height) * 4 + Math.floor(x * 4 / width)];
      let detail = 0, change = 0;
      for (let c = 0; c < 3; c++) {
        const i = (y * width + x) * 4 + c;
        const dx = source[i] - source[i - 4], dy = source[i] - source[i - width * 4];
        detail = Math.max(detail, Math.abs(dx), Math.abs(dy));
        if (result) {
          const shift = Math.abs(source[i] - result[i]);
          const edge = Math.abs(dx - (result[i] - result[i - 4])) + Math.abs(dy - (result[i] - result[i - width * 4]));
          change += shift + edge * 0.5;
        }
      }
      if (detail > 42) {
        details++;
        if (x < width / 8) left++;
        if (x >= width * 7 / 8) right++;
      }
      tile.sum += change / 3;
      tile.count++;
    }
  }
  const area = width * height;
  const score = tile => tile.sum / Math.max(1, tile.count);
  return {
    precision: details > area * 0.12,
    busy: [left, right].map(n => n > area * 0.012),
    regions: tiles.filter(t => score(t) > 24).sort((a, b) => score(b) - score(a)).slice(0, 3).map(t => t.index),
  };
}
