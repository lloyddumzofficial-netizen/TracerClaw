import { paintGarmentMargins } from "@/lib/garmentMargins";
import { stripBox, stripsMatch } from "@/lib/garmentAccuracy";

export function surface(width, height) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  return canvas.getContext("2d", { willReadFrequently: true });
}

export async function decodeArtwork(url) {
  const image = new Image();
  image.src = url.startsWith("blob:") ? url : "/api/proxy?url=" + encodeURIComponent(url);
  await image.decode();
  if (!image.naturalWidth || !image.naturalHeight) throw new Error("Missing dimensions");
  return image;
}

export function sideSizes(width, factor, edits) {
  const existing = Math.round(width * (factor - 1) / (2 * factor));
  const center = width - existing * 2;
  const [left, right] = edits.map(value => value === null ? existing : Math.round(center * value / 100));
  return { existing, center, left, right, total: center + left + right };
}

// A null edit retains that whole side from the saved file. Never synthesize
// from an already extended edge, even after multiple slider changes.
export function renderSides(image, factor, edits, locks, reference, preview = false) {
  const w = image.naturalWidth || image.width;
  const h = image.naturalHeight || image.height;
  const scale = preview ? Math.min(1, 850 / Math.max(w, h)) : 1;
  const height = Math.max(1, Math.round(h * scale));
  const actual = sideSizes(w, factor, edits);
  const { existing, center, left, right, total } = sideSizes(Math.round(w * scale), factor, edits);
  if (total * height > 32_000_000) throw new Error("Too large");
  const used = [false, false];
  const out = surface(total, height);
  out.drawImage(image, left - existing, 0, center + 2 * existing, height);
  const skip = [!edits[0] || !left, !edits[1] || !right];
  if (reference) {
    const { full, rect } = reference;
    for (const side of [0, 1]) {
      if (skip[side]) continue;
      const size = side ? right : left;
      const requested = side ? actual.right : actual.left;
      const box = stripBox(rect, full.naturalWidth, full.naturalHeight, actual.center, requested, side);
      if (!box) continue;
      // Validate at native resolution. Resampling the crop and strip at
      // different preview scales can shift a fine diagonal by a pixel.
      const { area, overlap } = box;
      const probe = surface(overlap, h);
      const start = actual.existing + (side ? actual.center - overlap : 0);
      probe.drawImage(image, -start, 0);
      const seam = probe.getImageData(0, 0, overlap, h).data;
      probe.clearRect(0, 0, overlap, h);
      probe.drawImage(full, area.left, area.top, area.width, area.height,
        side ? 0 : -requested, 0, overlap + requested, h);
      const bytes = probe.getImageData(0, 0, overlap, h).data;
      probe.canvas.width = 0;
      const stride = overlap * 4;
      if (!stripsMatch(seam, 0, stride, bytes, 0, stride, stride, h)) continue;
      used[side] = skip[side] = true;
      const extent = area.width * requested / (requested + overlap);
      const x = side ? area.left + area.width - extent : area.left;
      const dst = side ? left + center : 0;
      out.clearRect(dst, 0, size, height);
      out.drawImage(full, x, area.top, extent, area.height, dst, 0, size, height);
    }
  }
  if (skip.every(Boolean)) return { canvas: out.canvas, used };
  const pixels = out.getImageData(0, 0, total, height);
  paintGarmentMargins(pixels.data, { width: total, height, channels: 4 }, [left, right], skip, locks);
  if (!skip[0]) out.putImageData(pixels, 0, 0, 0, 0, left, height);
  if (!skip[1]) out.putImageData(pixels, 0, 0, left + center, 0, right, height);
  return { canvas: out.canvas, used };
}

export async function downloadSides(image, factor, edits, locks, reference) {
  await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
  const { canvas } = renderSides(image, factor, edits, locks, reference);
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Could not encode PNG.");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = "DesaynClaw_Sides_" + canvas.width + "x" + canvas.height + ".png";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  canvas.width = 0;
}
