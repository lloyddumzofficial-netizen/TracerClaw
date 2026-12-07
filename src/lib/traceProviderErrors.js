export const AI_CONTENT_BLOCKED = "AI_CONTENT_BLOCKED";
export const GARMENT_MODERATION_PAUSED = "GARMENT_MODERATION_PAUSED";

// Preserve structured provider diagnostics without logging prompts, images,
// URLs, or the provider's `input` field.
export function getTraceProviderFailure(error) {
  const detail = Array.isArray(error?.body?.detail) ? error.body.detail : [];
  const safeLabel = value => typeof value === "string" && /^[a-z0-9_-]{1,80}$/i.test(value);
  const types = [...new Set([error?.error_type, ...detail.map(item => item?.type)].filter(safeLabel))];
  const requestId = [error?.requestId, error?.request_id].find(safeLabel) || null;
  return {
    contentBlocked: types.includes("content_policy_violation"),
    types: types.slice(0, 10),
    categories: [...new Set(detail.flatMap(item => Array.isArray(item?.categories) ? item.categories : []).filter(safeLabel))].slice(0, 10),
    requestId,
  };
}
