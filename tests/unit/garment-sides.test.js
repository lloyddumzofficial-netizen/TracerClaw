import sharp from "sharp";
import { expect, it, vi } from "vitest";
import { garmentWidthFactor } from "@/lib/garmentSides";
import { extendGarmentSides } from "@/server/extendGarmentSides";
import { prepareFlatTraceOutput } from "@/server/flatTraceOutput";
import { fetchWithSSRFProtection } from "@/lib/ssrf";

vi.mock("@/lib/ssrf", () => ({
  fetchWithSSRFProtection: vi.fn(), getAllowedProviderHosts: () => [],
  DEFAULT_MAX_UPSCALED_IMAGE_BYTES: 120 * 1024 * 1024,
}));

// A 350px center like the torso example, with an asymmetric badge, diagonal
// stripes in opposite directions, solid fills and partially transparent ink.
const width = 350;
const height = 620;
function color(x, y) {
  if (x > 89 && x < 144 && y > 56 && y < 173) return [240, 50, 30, 255];
  const offset = y - Math.abs(x - 175);
  if (offset < 111) return [195, 11, 14, 255];
  if (offset < 126) return [235, 188, 112, 255];
  if (y < 440) return [254, 252, 235, 255];
  return [23, 13, 31, 127];
}
const input = Buffer.alloc(width * height * 4);
for (let y = 0; y < height; y++) {
  for (let x = 0; x < width; x++) input.set(color(x, y), (y * width + x) * 4);
}
const flat = await sharp(input, { raw: { width, height, channels: 4 } }).png().toBuffer();

it.each([5, 10, 15, 20])("adds %i percent on both sides with no seam or change to the crop", async percent => {
  const png = await extendGarmentSides(flat, percent);
  const pad = Math.round(width * percent / 100);
  const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
  expect(info).toMatchObject({ width: width + 2 * pad, height, channels: 4 });
  const center = await sharp(png).extract({ top: 0, left: pad, width, height }).raw().toBuffer();
  expect(center.equals(input)).toBe(true);
  for (let y = 0; y < height; y++) {
    for (const x of [-pad, -1, width, width + pad - 1]) {
      const p = (y * info.width + x + pad) * 4;
      expect([...data.subarray(p, p + 4)], `pixel ${x}, ${y}`).toEqual(color(x, y));
    }
  }
  expect(garmentWidthFactor(width / height, info.width / height)).toBeCloseTo(info.width / width);
});

it("continues repeating trim from the print instead of stretching the last column", async () => {
  const trim = Buffer.alloc(128 * 100 * 3, 245);
  function ink(x, y) {
    const band = y - 20;
    if (band < 0 || band >= 60) return 245;
    if (band < 6 || band >= 54) return 25;
    return (Math.floor(band / 6) + Math.floor(x / 5)) % 2 ? 140 : 210;
  }
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 128; x++) {
      const p = (y * 128 + x) * 3;
      trim.fill(ink(x, y), p, p + 3);
    }
  }
  const base = await sharp(trim, { raw: { width: 128, height: 100, channels: 3 } }).png().toBuffer();
  const expanded = await sharp(await extendGarmentSides(base, 20)).raw().toBuffer();
  for (let x = 128; x < 154; x++) {
    expect(expanded[(35 * 180 + x + 26) * 3]).toBe(ink(x, 35));
  }
});

async function expandPrint(w, h, paint, percent = 20) {
  const pixels = Buffer.alloc(w * h * 3);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) pixels.set(paint(x, y), (y * w + x) * 3);
  }
  const source = await sharp(pixels, { raw: { width: w, height: h, channels: 3 } }).png().toBuffer();
  const result = await extendGarmentSides(source, percent);
  const pad = Math.round(w * percent / 100);
  const center = await sharp(result).extract({ left: pad, top: 0, width: w, height: h }).raw().toBuffer();
  expect(center.equals(pixels)).toBe(true);
  const { data, info } = await sharp(result).raw().toBuffer({ resolveWithObject: true });
  return (x, y) => {
    const p = (y * info.width + pad + x) * 3;
    return [...data.subarray(p, p + 3)];
  };
}

it.each([1, 3])("continues two-column racing checks without copying adjacent artwork at %ix", async scale => {
  const w = 400 * scale, h = 520 * scale, cell = 20 * scale;
  const teal = [2, 190, 184], white = [252, 252, 252], badge = [40, 12, 36];
  const read = await expandPrint(w, h, (x, y) => {
    const d = Math.min(x, w - 1 - x);
    if (y < 100 * scale) return [(x * 7 + y) % 180, (x + y * 9) % 180, 90];
    if (d >= cell * 2) return badge;
    if (y < 320 * scale) return teal;
    const row = Math.floor(y / cell);
    return (row + Math.floor(d / cell)) % 2 ? white : teal;
  });
  for (const edge of [0, w - 1]) {
    const dir = edge ? 1 : -1;
    expect(read(edge + dir * cell * 4, 240 * scale)).toEqual(teal);
    for (let col = 0; col < 4; col++) {
      for (let row = 16; row < 26; row++) {
        expect(read(edge + dir * (col + 0.5) * cell, (row + 0.5) * cell))
          .toEqual((row + col) % 2 ? teal : white);
      }
    }
  }
});

it("keeps thin high-contrast chevrons angled and parallel across both seams", async () => {
  const w = 760;
  const line = d => 222 + 0.68 * d;
  const read = await expandPrint(w, 600, (x, y) => {
    const d = Math.min(x, w - 1 - x);
    const ink = Math.min(1, Math.max(0, 2.5 - Math.abs(y - line(d))));
    const base = y < line(d) ? [18, 78, 195] : [14, 14, 18];
    return base.map(value => Math.round(value + (250 - value) * ink));
  }, 15);
  for (const extension of [1, 40, 80, 114]) {
    for (const x of [-extension, w - 1 + extension]) {
      const stripe = [];
      for (let y = 100; y < 300; y++) if (read(x, y)[0] > 130) stripe.push(y);
      expect(stripe.length).toBeGreaterThanOrEqual(3);
      expect(stripe.length).toBeLessThanOrEqual(5);
      expect(Math.abs((stripe[0] + stripe.at(-1)) / 2 - line(-extension))).toBeLessThan(2);
    }
  }
});

it("keeps the exact phase of multicolor stripes cropped between repeats", async () => {
  const paint = (x, y) => [((x + 400) % 16) * 14, y, 211];
  const read = await expandPrint(237, 40, paint, 15);
  for (let x = -36; x < 273; x++) expect(read(x, 10)).toEqual(paint(x, 10));
});

it("uses a two-dimensional patch on textured edges instead of dragging out the last pixel", async () => {
  const w = 300;
  const read = await expandPrint(w, 250, (x, y) => [x % 256, (y * 17) % 256, (x * 11 + y) % 230]);
  for (const edge of [0, w - 1]) {
    const samples = Array.from({ length: 60 }, (_, i) => read(edge + (edge ? 1 : -1) * (i + 1), 120)[0]);
    expect(samples[0]).toBe(edge % 256);
    expect(new Set(samples).size).toBeGreaterThan(25);
  }
});

// Short diagonal clusters on both sides look like the ends of a stripe
// over a few columns. Projecting them would draw a ray across the print.
function sky(d, y) {
  const haze = (d * 13 + y * 7) % 11;
  const fleck = d < 6 && (y === 64 - d * 3 || y === 89 - d * 3);
  const star = (37 * d + y * 23 + d * y) % 173 === 0;
  return fleck || star ? [170, 202, 255] : [3, 7 + haze, 25 + haze];
}

it("does not project short star trails across a dark textured margin", async () => {
  const w = 400, h = 320;
  const read = await expandPrint(w, h, (x, y) => sky(Math.min(x, w - 1 - x), y));
  for (const edge of [0, w - 1]) {
    let lost = 0, added = 0;
    for (let d = 0; d < 80; d++) {
      for (let y = 0; y < h; y++) {
        const expected = sky(d, y)[0] > 100;
        const actual = read(edge + (edge ? 1 : -1) * (d + 1), y)[0] > 100;
        if (expected && !actual) lost++;
        if (!expected && actual) added++;
      }
    }
    expect({ lost, added }).toEqual({ lost: 0, added: 0 });
  }
});

it.each([400, 1200])("does not drag out a bright speck beside a real stripe at width %i", async w => {
  // At 1200px row 70 lies between two analysis rows.
  const read = await expandPrint(w, 520, (x, y) => {
    const d = Math.min(x, w - 1 - x);
    return (d === 0 && y === 70) || (y >= 280 && y < 300) ? [250, 250, 250] : [4, 7, 21];
  });
  for (const x of [-80, -20, w + 19, w + 79]) {
    expect(read(x, 70)).toEqual([4, 7, 21]);
    expect(read(x, 290)).toEqual([250, 250, 250]);
  }
});

it("does not turn alternating thin strokes into a checkerboard", async () => {
  const ink = [242, 242, 242], ground = [8, 8, 8];
  const read = await expandPrint(400, 320, (x, y) => {
    const d = Math.min(x, 399 - x);
    if (d >= 40 || y < 80 || y >= 240) return ground;
    // The centers alternate just like checks, but there are no filled cells.
    const alternating = (Math.floor(d / 20) + Math.floor(y / 20)) % 2;
    return alternating && (d < 2 || y % 20 === 10) ? ink : ground;
  });
  for (const x of [-35, 434]) {
    let bright = 0;
    for (let y = 80; y < 240; y++) if (read(x, y)[0] > 128) bright++;
    expect(bright).toBeLessThan(12);
  }
});

it.each([5, 10, 15, 20])("continues both wing outlines at %i percent without shearing nearby stars", async percent => {
  const w = 400, h = 520;
  const pad = w * percent / 100;
  const outline = d => 230 + 1.25 * d;
  const read = await expandPrint(w, h, (x, y) => {
    const d = Math.min(x, w - 1 - x);
    const band = y - outline(d);
    if (band < 0) return sky(d, y);
    if (band < 5) return [252, 252, 255];
    return band % 16 < 8 ? [6, 6, 6] : [147, 161, 178];
  }, percent);
  for (const edge of [0, w - 1]) {
    let error = 0, lost = 0;
    for (let d = 1; d <= pad; d++) {
      const x = edge + (edge ? d : -d);
      const start = Math.ceil(outline(-d));
      const stripe = [];
      for (let y = start - 6; y <= start + 10; y++) {
        if (read(x, y)[0] > 210) stripe.push(y);
      }
      expect(stripe.length).toBeGreaterThanOrEqual(4);
      expect(stripe.length).toBeLessThanOrEqual(6);
      error = Math.max(error, Math.abs(stripe[0] - start));
      for (let y = 0; y < 110; y++) {
        if (sky(d - 1, y)[0] > 100 && read(x, y)[0] < 100) lost++;
      }
    }
    expect(error).toBeLessThanOrEqual(2);
    expect(lost).toBe(0);
  }
});

it("does not re-encode disabled outputs or extend other tools", async () => {
  expect(await extendGarmentSides(flat, 0)).toBe(flat);
  for (const type of ["mockup", "pattern", "logo"]) {
    fetchWithSSRFProtection.mockResolvedValueOnce({ response: { ok: true }, buffer: flat });
    const result = await prepareFlatTraceOutput({ url: "test", content_type: "image/png" },
      { width, height }, type, "1K", null, type === "mockup" ? 0 : 15);
    expect(result.generatedImageBuffer).toBe(flat);
  }
  expect(garmentWidthFactor(0.5, 0.501)).toBe(1);
  expect(garmentWidthFactor(0.5, 1)).toBe(1);
});

it("extends the registered crop once, even if the provider returns a different aspect ratio and JPEG", async () => {
  const jpeg = await sharp(flat).resize(400, 600, { fit: "fill" }).jpeg().toBuffer();
  fetchWithSSRFProtection.mockResolvedValue({ response: { ok: true }, buffer: jpeg });
  const extract = percent => prepareFlatTraceOutput({ url: "test", content_type: "image/jpeg" },
    { width, height }, "mockup", "1K", flat, percent);
  const base = await extract(0);
  const result = await extract(15);
  const size = await sharp(base.generatedImageBuffer).metadata();
  const pad = Math.round(size.width * 0.15);
  expect(result.generatedMimeType).toBe("image/png");
  expect(await sharp(result.generatedImageBuffer).metadata()).toMatchObject({ width: size.width + pad * 2, height: size.height });
  const center = await sharp(result.generatedImageBuffer).extract({ top: 0, left: pad, width: size.width, height: size.height }).raw().toBuffer();
  expect(center.equals(await sharp(base.generatedImageBuffer).raw().toBuffer())).toBe(true);
});
