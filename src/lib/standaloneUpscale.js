// Standalone tool only. Garment and layer upscaling have separate pipelines.
export const UPSCALE_ENDPOINT = "google/nano-banana-3/upsample";
export const UPSCALE_RESOLUTIONS = {
  "2K": { pixels: 2048, credits: 1 },
  "4K": { pixels: 4096, credits: 2 },
};
export const DEFAULT_UPSCALE_RESOLUTION = "2K";
export const UPSCALE_IMAGE_TYPES = ["image/png", "image/jpeg", "image/jpg", "image/webp", "image/avif", "image/gif"];
export const UPSCALE_PACKS = [
  { key: "upscalepilot", label: "Essential", credits: 10, php: 8900, usd: 249, dodoProductEnv: "DODO_PRODUCT_UPSCALE_ESSENTIAL" },
  { key: "upscaleplus", label: "Plus", credits: 25, php: 21900, usd: 549, dodoProductEnv: "DODO_PRODUCT_UPSCALE_PLUS" },
  { key: "upscalepro", label: "Studio", credits: 50, php: 42900, usd: 1049, dodoProductEnv: "DODO_PRODUCT_UPSCALE_STUDIO" },
];
export function getUpscaleOffer(key, provider = "paymongo") {
  const pack = UPSCALE_PACKS.find(item => item.key === key);
  if (!pack || !["paymongo", "dodo"].includes(provider)) return null;
  const currency = provider === "dodo" ? "USD" : "PHP";
  const amount = currency === "USD" ? pack.usd : pack.php;
  return { ...pack, amount, currency, catalogVersion: "upscale_v1",
    price: currency === "USD" ? `$${(amount / 100).toFixed(2)}` : `₱${amount / 100}` };
}
export const UPSCALE_CREDIT_PACK = getUpscaleOffer("upscalepilot");

export function getUpscaleTier(resolution) {
  return Object.hasOwn(UPSCALE_RESOLUTIONS, resolution) ? UPSCALE_RESOLUTIONS[resolution] : null;
}

export function getUpscaleInputError(width, height, resolution) {
  const tier = getUpscaleTier(resolution);
  if (!tier) return "Choose 2K or 4K.";
  const shortSide = Math.min(width, height);
  const longSide = Math.max(width, height);
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || shortSide < 1 ||
      longSide > 16_384 || width * height > 67_108_864) {
    return "Choose a still image up to 67 MP and 16,384 px on its longest side.";
  }
  if (longSide > shortSide * 8) return "Crop the image to an aspect ratio between 1:8 and 8:1.";
  if (longSide >= tier.pixels) return longSide < UPSCALE_RESOLUTIONS["4K"].pixels
    ? "This image already meets the 2K target. Select 4K to enlarge it."
    : "This image already meets the 4K target. Choose a smaller image to upscale.";
  return null;
}

export function buildUpscaleJobMarker(requestId) {
  return `fal:${UPSCALE_ENDPOINT}:${requestId}`;
}

export function parseUpscaleJobMarker(marker) {
  const match = String(marker || "").match(/^fal:([a-z0-9./-]+):([^:]+)$/i);
  if (!match) return null;
  const endpoint = match[1].includes("/") ? match[1] : `fal-ai/${match[1]}`;
  if (![UPSCALE_ENDPOINT, "topaz/upscale/image/precision", "fal-ai/esrgan", "fal-ai/aura-sr"].includes(endpoint)) return null;
  return { endpoint, requestId: match[2] };
}
