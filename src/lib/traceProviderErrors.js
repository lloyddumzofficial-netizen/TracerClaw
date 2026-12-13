export const AI_CONTENT_BLOCKED = "AI_CONTENT_BLOCKED";
export const GARMENT_MODERATION_PAUSED = "GARMENT_MODERATION_PAUSED";

// fal may identify the checked fields, but this does not prove which
// content triggered moderation. Never copy arbitrary provider paths.
function checkedField({ loc } = {}) {
  if (!Array.isArray(loc) || loc[0] !== "body") return null;
  const [, field, index] = loc;
  if (field === "image_urls" && Number.isSafeInteger(index) && index >= 0) return `image_urls[${index}]`;
  return ["image_urls", "prompt", "system_prompt"].includes(field) ? field : null;
}

// Preserve structured provider diagnostics without logging prompts, images,
// URLs, or the provider's `input` field.
export function getTraceProviderFailure(error) {
  const detail = Array.isArray(error?.body?.detail) ? error.body.detail : [];
  const safeLabel = value => typeof value === "string" && /^[a-z0-9_-]{1,80}$/i.test(value);
  const types = [...new Set([error?.error_type, ...detail.map(item => item?.type)].filter(safeLabel))];
  const checkedFields = [...new Set(detail.filter(item => item?.type === "content_policy_violation")
    .map(checkedField).filter(Boolean))].slice(0, 10);
  const requestId = [error?.requestId, error?.request_id].find(safeLabel) || null;
  return {
    contentBlocked: types.includes("content_policy_violation"),
    ...(checkedFields.length > 0 && { checkedFields }),
    types: types.slice(0, 10),
    categories: [...new Set(detail.flatMap(item => Array.isArray(item?.categories) ? item.categories : []).filter(safeLabel))].slice(0, 10),
    requestId,
  };
}
