import { randomUUID } from "node:crypto";
import { expect, it, vi } from "vitest";
import { jsonRequest, mockQuery } from "../helpers/routeTestUtils";

const mocks = vi.hoisted(() => ({ getUser: vi.fn(), from: vi.fn(), rpc: vi.fn(), launchRetries: vi.fn() }));
vi.mock("@/lib/supabase", () => ({ adminSupabase: { auth: { getUser: mocks.getUser }, from: mocks.from, rpc: mocks.rpc } }));
vi.mock("@/lib/rateLimit", () => ({ enforceRateLimit: async () => ({ success: true }) }));
vi.mock("@/lib/cloudflare", () => ({ uploadToR2: vi.fn() }));
vi.mock("@/server/garmentPairLauncher", () => ({ launchGarmentPair: vi.fn(), launchGarmentPairRetries: mocks.launchRetries }));
vi.mock("@/server/garmentPairFinishLauncher", () => ({ launchGarmentPairFinish: vi.fn() }));

it("pauses only the side with two moderation declines before claiming a retry", async () => {
  vi.stubEnv("FAL_KEY", "mock-key-no-provider-call");
  try {
    const pair = { project_id: randomUUID(), front_project_id: randomUUID(), back_project_id: randomUUID(),
      front_attempt_id: randomUUID(), back_attempt_id: randomUUID() };
    const owner = randomUUID();
    mocks.getUser.mockResolvedValue({ data: { user: { id: owner } } });
    const attempts = mockQuery({ data: null });
    const decline = { status: "refunded", error_code: "AI_CONTENT_BLOCKED", updated_at: new Date().toISOString(), provider_request_id: "fal-front" };
    attempts.limit.mockResolvedValueOnce({ data: [decline, decline] }).mockResolvedValueOnce({ data: [] });
    mocks.from.mockImplementation(table => {
      if (table === "generation_attempts") return attempts;
      return mockQuery({ data: table === "garment_pairs" ? pair : { id: pair.project_id } });
    });
    const newBackAttempt = randomUUID();
    mocks.rpc.mockResolvedValue({ data: { status: "charged", pair: { ...pair, back_attempt_id: newBackAttempt } } });
    const { PATCH } = await import("@/app/api/garment-pair/route.js");

    const front = await PATCH(jsonRequest({ id: pair.project_id, side: "front", attemptId: pair.front_attempt_id }));
    expect(front.status).toBe(429);
    expect(await front.json()).toMatchObject({ code: "GARMENT_MODERATION_PAUSED", charged: false, reference: "fal-front" });
    expect(attempts.eq).toHaveBeenCalledWith("user_id", owner);
    expect(attempts.eq).toHaveBeenCalledWith("project_id", pair.front_project_id);
    expect(mocks.rpc).not.toHaveBeenCalled();
    expect(mocks.launchRetries).not.toHaveBeenCalled();

    const back = await PATCH(jsonRequest({ id: pair.project_id, side: "back", attemptId: pair.back_attempt_id }));
    expect(back.status).toBe(202);
    expect(await back.json()).toEqual({ side: "back", attemptId: newBackAttempt });
    expect(attempts.eq).toHaveBeenCalledWith("project_id", pair.back_project_id);
    expect(mocks.rpc).toHaveBeenCalledExactlyOnceWith("claim_garment_pair_side_retry", {
      owner_id: owner, workspace_id: pair.project_id, retry_side: "back", failed_attempt_id: pair.back_attempt_id,
    });
  } finally {
    vi.unstubAllEnvs();
  }
});
