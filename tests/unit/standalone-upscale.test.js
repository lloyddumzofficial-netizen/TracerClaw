import { describe, expect, it } from "vitest";
import { getUpscaleInputError, getUpscaleTier, parseUpscaleJobMarker } from "../../src/lib/standaloneUpscale";

describe("standalone upscale pilot policy", () => {
  it("accepts small sources and rejects invalid, oversized or unnecessary upscales", () => {
    expect(getUpscaleInputError(1500, 1000, "2K")).toBeNull();
    expect(getUpscaleInputError(3000, 2000, "4K")).toBeNull();
    expect(getUpscaleInputError(3000, 2000, "2K")).toMatch(/already meets/);
    expect(getUpscaleInputError(512, 512, "4K")).toBeNull();
    expect(getUpscaleInputError(8, 8, "2K")).toBeNull();
    expect(getUpscaleInputError(640, 480, "2K")).toBeNull();
    expect(getUpscaleInputError(2048, 255, "4K")).toMatch(/aspect ratio/);
    expect(getUpscaleInputError(0, 100, "2K")).toBeTruthy();
    expect(getUpscaleInputError(NaN, 100, "2K")).toBeTruthy();
  });
  it("only offers the two pilot tariffs", () => {
    expect(getUpscaleTier("2K").credits).toBe(1);
    expect(getUpscaleTier("4K").credits).toBe(2);
    expect(getUpscaleTier("8K")).toBeNull();
    expect(getUpscaleTier("__proto__")).toBeNull();
  });
  it("rejects tampered endpoint markers", () => {
    expect(parseUpscaleJobMarker("fal:other/expensive/model:job")).toBeNull();
    expect(parseUpscaleJobMarker("fal:esrgan:")).toBeNull();
  });
});
