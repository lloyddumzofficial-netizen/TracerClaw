// Percent of the registered artwork width added independently on each edge.
export const SIDE_EXTENSIONS = [0, 5, 10, 15, 20];

// Saved images also carry the extra width after reopening or retrying SVG.
// Allow for rounding in registration, upscaling and integer pixel margins.
export function garmentWidthFactor(sourceRatio, outputRatio) {
  if (!sourceRatio || !outputRatio) return 1;
  const factor = outputRatio / sourceRatio;
  return SIDE_EXTENSIONS.some(percent => percent && Math.abs(factor - (1 + percent / 50)) < 0.015)
    ? factor : 1;
}
