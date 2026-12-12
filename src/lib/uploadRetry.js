export function checkUploadRateLimit(response) {
  if (response.status !== 429) return;
  const header = response.headers.get("Retry-After");
  const now = Date.now();
  const retryAt = header && /^\d+$/.test(header) ? now + Number(header) * 1000 : Date.parse(header ?? "");
  throw Object.assign(new Error("Upload temporarily paused."), {
    retryAt: Number.isFinite(retryAt) ? Math.max(now, retryAt) : now + 3000,
  });
}
