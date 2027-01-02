// Coordinates are fractions of the saved crop, independent of preview and output size.
export function validBox(b) {
  return b && [b.x, b.y, b.width, b.height].every(Number.isFinite) &&
    b.x >= 0 && b.y >= 0 && b.width > 0 && b.height > 0 &&
    b.x + b.width <= 1.000001 && b.y + b.height <= 1.000001;
}

export function validAccuracy(value) {
  return Array.isArray(value?.locks) && value.locks.length <= 5 && value.locks.every(validBox) &&
    (value.reference == null || (validBox(value.reference.rect) &&
      typeof value.reference.source === "string" && value.reference.source.length <= 4096));
}

export function cropBox(crop, image, parent = { x: 0, y: 0, width: 1, height: 1 }) {
  return {
    x: parent.x + parent.width * crop.x / image.width,
    y: parent.y + parent.height * crop.y / image.height,
    width: parent.width * crop.width / image.width,
    height: parent.height * crop.height / image.height,
  };
}

export function savedCrop(id, crop) {
  try {
    const item = JSON.parse(sessionStorage.getItem("garment:source:" + id));
    if (item?.crop === crop && validBox(item?.rect) && typeof item.source === "string") return item;
  } catch { /* A saved project also works without session storage. */ }
}

export function readAccuracy(id, crop) {
  try {
    const item = JSON.parse(sessionStorage.getItem("garment:accuracy:" + id));
    if (item?.crop === crop && validAccuracy(item)) {
      const original = item.useEdges && savedCrop(id, crop);
      if (item.locks.length || original) return {
        locks: item.locks,
        reference: original ? { source: original.source, rect: original.rect } : undefined,
      };
    }
  } catch { /* Optional settings from this tab only. */ }
}

export function writeAccuracy(id, crop, locks, useEdges) {
  sessionStorage.setItem("garment:accuracy:" + id, JSON.stringify({ crop, locks, useEdges }));
}

// Read only the requested margin and a narrow overlap, never a resized copy of
// the entire uncropped photo. Each side qualifies independently.
export function stripBox(rect, w, h, center, pad, right) {
  if (!pad || !validBox(rect) || center < 8) return null;
  const overlap = Math.min(center, Math.max(4, Math.round(center * .045)));
  const seam = (rect.x + (right ? rect.width : 0)) * w;
  const step = rect.width * w / center;
  const start = seam - (right ? overlap : pad) * step;
  const end = seam + (right ? pad : overlap) * step;
  if (start < -.5 || end > w + .5) return null;
  const left = Math.max(0, Math.round(start));
  const top = Math.round(rect.y * h);
  const width = Math.min(w, Math.round(end)) - left;
  const height = Math.min(h, Math.round((rect.y + rect.height) * h)) - top;
  if (width < 2 || height < 1) return null;
  return { area: { left, top, width, height }, overlap };
}

// Reject a mismatched seam before writing any pixels. A small whole-image
// average alone could hide a shifted stripe or a cut through a badge.
export function stripsMatch(data, a0, aStride, strip, b0, bStride, n, height) {
  const block = Math.max(4, Math.round(height / 80));
  let total = 0, local = 0, different = 0;
  for (let y = 0; y < height; y++) {
    const a = y * aStride + a0;
    const b = y * bStride + b0;
    for (let k = 0; k < n; k++) {
      const delta = Math.abs(data[a + k] - strip[b + k]);
      local += delta;
      if (delta > 48) different++;
    }
    if ((y + 1) % block === 0 || y === height - 1) {
      const count = (y % block + 1) * n;
      if (local > 22 * count || different > .08 * count) return false;
      total += local;
      local = different = 0;
    }
  }
  return total <= 12 * height * n;
}

export function useStrip(data, { width, height, channels }, pad, right, strip, overlap) {
  const stride = (pad + overlap) * channels;
  if (!pad || strip.length !== height * stride) return false;
  const edge = (right ? width - pad : pad) * channels;
  const join = right ? 0 : pad * channels;
  const n = overlap * channels;
  if (!stripsMatch(data, edge - (right ? n : 0), width * channels, strip, join, stride, n, height)) return false;
  for (let y = 0; y < height; y++) {
    const dst = y * width * channels + edge - (right ? 0 : pad * channels);
    const src = y * stride + (right ? n : 0);
    data.set(strip.subarray(src, src + pad * channels), dst);
  }
  return true;
}
