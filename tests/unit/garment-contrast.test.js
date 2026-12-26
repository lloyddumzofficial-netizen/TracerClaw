import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { matchGarmentContrast } from "@/server/garmentContrast";

// A solid chest stripe above a repeated two-tone print with a colored seam.
const size = 384;
function panel(light, dark = 16) {
  const pixels = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const offset = (y * size + x) * 3;
      if (y < size / 2 || x === size / 2) {
        pixels.set([180 + (x % 60), 220 + (y % 30), 8], offset);
      } else {
        pixels.fill((x + y) % 6 < 3 ? light : dark, offset, offset + 3);
      }
    }
  }
  return sharp(pixels, { raw: { width: size, height: size, channels: 3 } }).png().toBuffer();
}

describe("Garment flat extract contrast", () => {
  it("softens raised gray highlights without changing the pattern, dark ink or colored pixels", async () => {
    const original = await panel(83);
    const flat = await panel(120);
    const output = await matchGarmentContrast(original, flat);
    const before = await sharp(flat).raw().toBuffer();
    const after = await sharp(output).raw().toBuffer();
    expect(after.length).toBe(before.length);
    let changed = 0;
    for (let i = 0; i < before.length; i += 3) {
      if (before[i] === 120) {
        if (after[i] < 83 || after[i] > 120) throw Error("Lost a gray stroke");
        if (after[i] < 120) changed++;
      } else if (!before.subarray(i, i + 3).equals(after.subarray(i, i + 3))) {
        throw Error("Changed a protected pixel");
      }
    }
    expect(changed).toBeGreaterThan(size * size / 5);
  });

  it("leaves matched, flat and intentionally high-contrast artwork alone", async () => {
    const flat = await panel(120);
    for (const source of [flat, await panel(24, 24), await panel(195)]) {
      expect(await matchGarmentContrast(source, flat)).toBe(flat);
    }
  });
});
