import { beforeEach, expect, it, vi } from "vitest";
import { settleGarmentPairFailure } from "@/server/garmentPair";

const mocks = vi.hoisted(() => ({ from: vi.fn(), refund: vi.fn(), complete: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { from: mocks.from } }));
vi.mock("@/lib/cloudflare", () => ({ uploadToR2: vi.fn() }));
vi.mock("@/fal-ai/client", () => ({ fal: {} }));
vi.mock("@/server/billing/generationAttempts", () => ({
  refundGenerationAttempt: mocks.refund, completeGenerationAttempt: mocks.complete,
}));

function mockSide(status, generatedImageUrl = null) {
  const tables = {
    generation_attempts: { id: "front-attempt", user_id: "owner", project_id: "front-project", status },
    projects: { generated_image_url: generatedImageUrl },
  };
  mocks.from.mockImplementation(table => {
    const query = {
      select: () => query,
      eq: () => query,
      single: async () => ({ data: tables[table] }),
    };
    return query;
  });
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
