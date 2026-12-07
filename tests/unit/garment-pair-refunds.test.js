import { beforeEach, expect, it, vi } from "vitest";
import { advanceGarmentPairSide, settleGarmentPairFailure } from "@/server/garmentPair";

const mocks = vi.hoisted(() => ({
  from: vi.fn(), refund: vi.fn(), complete: vi.fn(), submit: vi.fn(), status: vi.fn(), result: vi.fn(),
}));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { from: mocks.from } }));
vi.mock("@/lib/cloudflare", () => ({ uploadToR2: vi.fn() }));
vi.mock("@fal-ai/client", () => ({ fal: { queue: { submit: mocks.submit, status: mocks.status, result: mocks.result } } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn() } }));
vi.mock("@/lib/ssrf", () => ({ getAllowedStorageHosts: () => [], fetchWithSSRFProtection: async () => ({ buffer: Buffer.from("crop") }) }));
vi.mock("sharp", () => ({ default: () => ({ metadata: async () => ({ width: 800, height: 1200 }) }) }));
vi.mock("@/server/billing/generationAttempts", () => ({
  refundGenerationAttempt: mocks.refund, completeGenerationAttempt: mocks.complete,
}));

function mockSide(status, generatedImageUrl = null, providerRequestId = null) {
  const tables = {
    generation_attempts: { id: "front-attempt", user_id: "owner", project_id: "front-project", status, provider_request_id: providerRequestId },
    projects: { id: "front-project", trace_type: "mockup", original_image_url: "https://example.test/front-crop.jpg", generated_image_url: generatedImageUrl },
  };
  mocks.from.mockImplementation(table => {
    const query = {
      select: () => query,
      eq: () => query,
      is: () => query,
      or: () => query,
      update: patch => {
        Object.assign(tables[table], patch);
        return query;
      },
      single: async () => ({ data: tables[table] }),
      maybeSingle: async () => ({ data: tables[table] }),
    };
    return query;
  });
  return tables.generation_attempts;
}

beforeEach(() => vi.resetAllMocks());

it("refunds only the failed side with no saved output", async () => {
  mockSide("processing");
  mocks.refund.mockResolvedValue({ status: "refunded" });
  await expect(settleGarmentPairFailure("front-attempt")).resolves.toBe("refunded");
  expect(mocks.refund).toHaveBeenCalledExactlyOnceWith({
    userId: "owner", attemptId: "front-attempt", action: "Refund (Garment side failed)", errorCode: "NO_SAVED_OUTPUT",
  });
});

it("keeps a saved output when attempt bookkeeping did not finish", async () => {
  mockSide("processing", "https://example.test/front.jpg");
  await expect(settleGarmentPairFailure("front-attempt")).resolves.toBe("completed");
  expect(mocks.complete).toHaveBeenCalledWith("front-attempt", "https://example.test/front.jpg");
  expect(mocks.refund).not.toHaveBeenCalled();
});

it("does not refund an already settled side twice", async () => {
  mockSide("refunded");
  await expect(settleGarmentPairFailure("front-attempt")).resolves.toBe("refunded");
  expect(mocks.refund).not.toHaveBeenCalled();
});

it.each(["submit", "queue status", "queue result"])("keeps a moderation decline from %s through refund recovery", async source => {
  const attempt = mockSide("processing", null, source === "submit" ? null : "fal-reference");
  const failure = { status: 422, requestId: "fal-reference", body: { detail: [{ type: "content_policy_violation" }] } };
  if (source === "submit") mocks.submit.mockRejectedValueOnce(failure);
  if (source === "queue status") mocks.status.mockResolvedValueOnce({ status: "COMPLETED", error_type: "content_policy_violation" });
  if (source === "queue result") {
    mocks.status.mockResolvedValueOnce({ status: "COMPLETED", error_type: "user_error" });
    mocks.result.mockRejectedValueOnce(failure);
  }
  mocks.refund.mockRejectedValueOnce(new Error("Temporary refund error")).mockResolvedValueOnce({ status: "refunded" });

  await expect(advanceGarmentPairSide("front-attempt")).resolves.toBe("refund_pending");
  expect(attempt).toMatchObject({ error_code: "AI_CONTENT_BLOCKED", provider_request_id: "fal-reference" });
  const providerCalls = [mocks.submit, mocks.status, mocks.result].map(mock => mock.mock.calls.length);
  expect(providerCalls).toEqual(source === "submit" ? [1, 0, 0] : source === "queue status" ? [0, 1, 0] : [0, 1, 1]);
  await expect(advanceGarmentPairSide("front-attempt")).resolves.toBe("refunded");
  expect(mocks.refund.mock.calls.map(([call]) => [call.attemptId, call.errorCode])).toEqual([
    ["front-attempt", "AI_CONTENT_BLOCKED"], ["front-attempt", "AI_CONTENT_BLOCKED"],
  ]);
  expect([mocks.submit, mocks.status, mocks.result].map(mock => mock.mock.calls.length)).toEqual(providerCalls);
});
