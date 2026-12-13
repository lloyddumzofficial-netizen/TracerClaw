import { logger } from "@/lib/logger";
import { adminSupabase } from "@/lib/supabase";
import { AI_CONTENT_BLOCKED, GARMENT_MODERATION_PAUSED, getTraceProviderFailure } from "@/lib/traceProviderErrors";
import { isValidGenerationRequestKey } from "@/server/billing/generationAttempts";

const RETRY_WINDOW_MS = 10 * 60_000;

export function garmentTraceModerationCode(requestFingerprint) {
  return `${AI_CONTENT_BLOCKED}:${requestFingerprint}`;
}

export function isGarmentTraceModeration(code) {
  return typeof code === "string" && code.startsWith(`${AI_CONTENT_BLOCKED}:`);
}

export async function getGarmentModerationPause({ userId, projectId, operation, errorCode, requestKey }) {
  const now = Date.now();
  const attempts = () => adminSupabase.from("generation_attempts")
    .select("status,error_code,provider_request_id,updated_at")
    .eq("user_id", userId).eq("project_id", projectId).eq("operation", operation);
  try {
    // A single trace records the exact source, prompt and settings fingerprint.
    // Paired attempts only record a generic code and keep their existing threshold.
    const threshold = operation === "trace" && isGarmentTraceModeration(errorCode) ? 1 : 2;
    const { data, error } = await attempts().gte("updated_at", new Date(now - RETRY_WINDOW_MS).toISOString())
      .order("created_at", { ascending: false }).limit(threshold);
    if (error) throw error;
    // A successful or different request breaks the sequence of declines.
    if (data?.length !== threshold || data.some(attempt => attempt.error_code !== errorCode ||
      !["refunded", "processing"].includes(attempt.status))) return null;

    // Let the billing RPC replay an existing request without a new charge.
    if (isValidGenerationRequestKey(requestKey)) {
      const existing = await attempts().eq("request_key", requestKey).maybeSingle();
      if (existing.error) throw existing.error;
      if (existing.data) return null;
    }

    const retryAt = Math.min(...data.map(attempt => Date.parse(attempt.updated_at))) + RETRY_WINDOW_MS;
    if (!(retryAt > now)) return null;
    return {
      retryAt,
      reference: getTraceProviderFailure({ requestId: data[0].provider_request_id }).requestId,
    };
  } catch (error) {
    // History can be unavailable on legacy installations. Keep normal generation usable.
    logger.warn("[Garment] Moderation history unavailable", { projectId, operation, code: error?.code || error?.name });
    return null;
  }
}

export function garmentModerationPauseResponse({ retryAt, reference }) {
  return {
    error: "The AI provider's automated content check declined this request. Retries with this image are paused for a few minutes. No Claws were charged for this retry. Use a different source image or contact support for a review."
      + (reference ? ` Reference: ${reference}.` : ""),
    code: GARMENT_MODERATION_PAUSED,
    retryable: false,
    charged: false,
    retryAt,
    reference,
  };
}
