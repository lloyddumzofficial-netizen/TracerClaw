// Use the stored output, never the scaled, split preview. Preserve PNG bytes
// (including transparency and metadata) and convert older JPEG/WebP results.
async function renderPng(image, width, height) {
  const canvas = document.createElement("canvas");
  try {
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d").drawImage(image, 0, 0, width, height);
    const png = await new Promise(resolve => canvas.toBlob(resolve, "image/png"));
    if (!png) throw new Error("Could not encode the full-size PNG.");
    return png;
  } finally {
    canvas.width = canvas.height = 0;
  }
}

async function asPng(file) {
  const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
  if ([137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => header[i] === byte)) {
    return file.slice(0, file.size, "image/png");
  }

  const image = new Image();
  image.src = URL.createObjectURL(file);
  try {
    await image.decode();
    return await renderPng(image, image.naturalWidth, image.naturalHeight);
  } catch {
    throw new Error("Could not convert the full-size artwork to PNG.");
  } finally {
    URL.revokeObjectURL(image.src);
  }
}

export async function exportGarmentPng(url, project, palette) {
  const name = String(project.name || "Garment").replace(/[^a-z0-9_-]/gi, "_");
  const version = palette ? "Palette" : url === project.generated_image_url ? "Flat" : "Upscaled";
  let png;
  if (palette) {
    // Draw the decoded SVG at the saved raster resolution, independent of the preview size.
    png = await renderPng(palette.image, palette.width, palette.height);
  } else {
    const response = await fetch(`/api/proxy?url=${encodeURIComponent(url)}`, { signal: AbortSignal.timeout(60000) });
    if (!response.ok) throw new Error("Could not download the artwork. Please try again.");
    png = await asPng(await response.blob());
  }
  const link = document.createElement("a");
  link.download = `DesaynClaw_${name}_${version}.png`;
  link.href = URL.createObjectURL(png);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
