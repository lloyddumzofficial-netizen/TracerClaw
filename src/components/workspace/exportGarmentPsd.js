import { designPsdLimit } from "@/lib/designExtractExportPolicy";

export async function exportGarmentPsd(svgUrl, projectName) {
  if (typeof OffscreenCanvas === "undefined" || typeof Path2D !== "function") {
    throw new Error("PSD export requires a browser with canvas worker support.");
  }
  const response = await fetch(`/api/proxy?url=${encodeURIComponent(svgUrl)}`, { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error("Could not load the SVG for Photoshop export.");
  const svg = await response.blob();
  if (!svg.size || svg.size > 8 * 1024 * 1024) throw new Error("This SVG exceeds the browser PSD export limit.");

  const previewUrl = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  let psd;
  try {
    const image = new Image();
    image.src = previewUrl;
    await image.decode();
    const { naturalWidth: width, naturalHeight: height } = image;
    const layer = { kind: "svg", allowLinearGradients: true, name: "Garment artwork", width, height, visible: true, composition: { x: 0, y: 0, scale: 1 } };
    const manifest = { width, height, layers: [layer] };
    const limit = designPsdLimit(manifest);
    if (limit) throw new Error(limit);
    psd = await encodePsd(manifest, svg);
  } finally {
    URL.revokeObjectURL(previewUrl);
  }

  const downloadUrl = URL.createObjectURL(psd);
  const link = document.createElement("a");
  link.href = downloadUrl;
  link.download = `DesaynClaw_${String(projectName || "Garment").replace(/[^a-z0-9_-]/gi, "_")}.psd`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(downloadUrl), 1000);
}

function encodePsd(manifest, file) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL("../../features/design-extract/export.worker.js", import.meta.url));
    const finish = (error, blob) => {
      clearTimeout(timeout);
      worker.terminate();
      if (error) reject(error);
      else resolve(blob);
    };
    const timeout = setTimeout(() => finish(new Error("PSD export timed out.")), 60000);
    worker.onmessage = ({ data }) => finish(data.error
      ? new Error(data.error)
      : null, data.blob);
    worker.onerror = () => finish(new Error("Could not create the Photoshop document."));
    try {
      worker.postMessage({ format: "psd", manifest, files: [file] });
    } catch (error) {
      finish(error);
    }
  });
}
