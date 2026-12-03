import { beforeEach, expect, it, vi } from "vitest";
import { processGarmentPairFinish } from "@/workflows/garmentPairFinish";

const mocks = vi.hoisted(() => ({ advance: vi.fn(), fail: vi.fn(), sleep: vi.fn() }));
vi.mock("workflow", () => ({ sleep: mocks.sleep }));
vi.mock("@/server/garmentPairFinish", () => ({
  finishGarmentSideStage: mocks.advance,
  markGarmentFinishFailed: mocks.fail,
}));

beforeEach(() => vi.resetAllMocks());

it("runs HD and SVG for each side without another user action", async () => {
  mocks.advance.mockResolvedValue(true);
  await processGarmentPairFinish("front", "back");
  expect(mocks.advance.mock.calls).toEqual([["front", "hd"], ["front", "svg"], ["back", "hd"], ["back", "svg"]]);
});

it("waits for the existing rate limit and keeps the other side independent", async () => {
  mocks.advance.mockResolvedValueOnce("rate_limited").mockResolvedValueOnce(false).mockResolvedValue(true);
  await processGarmentPairFinish("front", "back");
  expect(mocks.sleep).toHaveBeenCalledWith("60 seconds");
  expect(mocks.advance.mock.calls).toEqual([["front", "hd"], ["front", "hd"], ["back", "hd"], ["back", "svg"]]);
});
