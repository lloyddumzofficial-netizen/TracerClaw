import { sharpenDetails } from "./sharpen";

self.onmessage = async ({ data }) => {
  try {
    const bitmap = await createImageBitmap(data);
    const { width, height } = bitmap;
    if (width * height > 24_000_000) throw new Error("Image too large for local sharpening");
    const canvas = new OffscreenCanvas(width, height);
    const context = canvas.getContext("2d", { willReadFrequently: true });
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const image = context.getImageData(0, 0, width, height);
    sharpenDetails(image.data, width, height);
    context.putImageData(image, 0, 0);
    self.postMessage(await canvas.convertToBlob({ type: "image/png" }));
  } catch {
    self.postMessage(null);
  }
};
