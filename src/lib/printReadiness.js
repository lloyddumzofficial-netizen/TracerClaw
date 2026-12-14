// One dimension scales proportionally. Two dimensions describe a fixed print area.
export function inspectPrintSize(image, width, height, unit, target) {
  const factor = unit === "cm" ? 2.54 : 1;
  const w = width === "" ? null : Number(width) / factor;
  const h = height === "" ? null : Number(height) / factor;
  const goal = Number(target);
  if (!Number.isSafeInteger(goal) || goal < 1 ||
      [w, h].some(value => value !== null && (!Number.isFinite(value) || value <= 0))) {
    return null;
  }

  const ppiX = w === null ? null : image.width / w;
  const ppiY = h === null ? null : image.height / h;
  const both = ppiX !== null && ppiY !== null;
  const ppi = both ? Math.min(ppiX, ppiY) : ppiX ?? ppiY;
  if (ppi !== null && !Number.isFinite(ppi)) return null;
  // Allow a half-percent difference for rounded print dimensions.
  const mismatch = both && Math.abs(ppiX - ppiY) / Math.max(ppiX, ppiY) > 0.005;
  return {
    ppi,
    meetsTarget: ppi !== null && ppi + 1e-8 >= goal,
    mismatch,
    autoWidth: ppiY && image.width / ppiY * factor,
    autoHeight: ppiX && image.height / ppiX * factor,
    maxWidth: image.width / goal * factor,
    maxHeight: image.height / goal * factor,
  };
}
