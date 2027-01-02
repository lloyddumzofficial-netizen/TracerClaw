import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { restoreFlatLogo, logoFillReference } from "@/server/restoreFlatLogo";
import { upscaleLogoDeterministically } from "@/server/logoProcessing";
import { optimizeLogoSvg } from "@/server/logoSvg";

const mark = (fill = "#112642", details = true, background = "white") => sharp(Buffer.from(
  `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128">
    <rect width="128" height="128" fill="${background}"/>
    <circle cx="64" cy="64" r="54" fill="${fill}"/>
    <path fill="#f6ac16" d="M40 25H88L64 48Z"/>
    ${details ? '<path fill="white" d="M45 60h1v26h-1ZM56 60h10v26H56Z"/><path fill="#112642" d="M61 65h1v16h-1Z"/>' : ""}
  </svg>`
)).png().toBuffer();

async function pixel(buffer, left, top) {
  return (await sharp(buffer).extract({ left, top, width: 1, height: 1 }).removeAlpha().raw().toBuffer()).toString("hex");
}

describe("logo fidelity", () => {
  it("keeps one-pixel stems and narrow counters through HD", async () => {
    const { buffer, scale } = await upscaleLogoDeterministically(await mark());
    expect(scale).toBe(5);
    // Non-integer source sampling can blend a few levels of the adjacent fill.
    for (const [x, color] of [[45, "ffffff"], [61, "112642"]]) {
      const actual = Buffer.from(await pixel(buffer, x * scale + 2, 352), "hex");
      Buffer.from(color, "hex").forEach((value, i) => expect(Math.abs(actual[i] - value)).toBeLessThanOrEqual(8));
    }
    expect((await sharp(buffer).metadata()).isPalette).toBe(false);
  });

  it("recovers omitted lettering at provider resolution without moving the mark", async () => {
    const lost = await sharp(await mark("#112642", false)).resize(512).png().toBuffer();
    const restored = await restoreFlatLogo(await mark(), lost);
    expect((await sharp(restored).metadata()).width).toBe(512);
    expect(await pixel(restored, 182, 281)).toBe("ffffff");
    expect(await pixel(restored, 246, 281)).toBe("112642");
    expect(await pixel(restored, 20, 250)).toBe("ffffff");
  });

  it("restores the source fills without quantizing the image", async () => {
    const restored = await restoreFlatLogo(await mark(), await mark("#1b2949"));
    expect(await pixel(restored, 80, 70)).toBe("112642");
    expect(await pixel(restored, 64, 35)).toBe("f6ac16");
    expect((await sharp(restored).metadata()).isPalette).toBe(false);
    expect(await logoFillReference(restored)).toContain(0x112642);
  });

  it("leaves photographic, gradient and colored-background cleanup to the provider", async () => {
    const result = await mark();
    const gradient = await sharp(Buffer.from('<svg width="128" height="128"><linearGradient id="g"><stop stop-color="red"/><stop offset="1" stop-color="blue"/></linearGradient><rect width="128" height="128" fill="white"/><rect x="8" y="8" width="112" height="112" fill="url(#g)"/></svg>')).png().toBuffer();
    for (const source of [await sharp(result).jpeg().toBuffer(), gradient, await mark("#112642", true, "#cccccc")]) {
      expect(await restoreFlatLogo(source, result)).toBe(result);
    }
  });

  it("compacts path data without changing pixels, holes, transforms or gradients", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><defs><linearGradient id="g"><stop stop-color="red"/></linearGradient></defs><g id="crest" transform="translate(2 3)"><path fill="#1b2949" fill-rule="evenodd" d="M 0 0 L 100 0 L 100 100 L 0 100 Z M 20 20 C 30 3 56 8 70 26 L 50 80 Z"/></g></svg>';
    const compact = optimizeLogoSvg(svg, new Set([0x112642]));
    expect(compact.length).toBeLessThan(svg.length);
    expect(compact).toContain('id="crest"');
    const render = s => sharp(Buffer.from(s)).resize(512).raw().toBuffer();
    expect((await render(compact)).equals(await render(svg))).toBe(true);
  });

  it("matches only unambiguous solid path fills and preserves other XML", () => {
    const svg = '<svg><path fill="rgb(26,40,72)" d="M0 0H2"/><path fill="#fefefe"/><text fill="#1a2848">A8</text></svg>';
    expect(optimizeLogoSvg(svg, new Set([0x112642, 0xffffff]))).toBe(svg.replace("rgb(26,40,72)", "#112642"));
    expect(optimizeLogoSvg(svg, new Set([0x112642, 0x1c294a]))).toBe(svg);
    expect(optimizeLogoSvg(svg)).toBe(svg);
    expect(optimizeLogoSvg(svg.slice(0, -2))).toBe(svg.slice(0, -2));
  });
});
