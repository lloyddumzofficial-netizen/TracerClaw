import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  buildNanoBananaPrompt,
  buildNanoBananaSystemPrompt,
  getNanoBananaInputTuning,
  NANO_BANANA_EDIT_MODEL,
  resolveTracePromptMode,
} from "@/lib/tracePrompts";
import { buildFlatTraceRequest } from "@/lib/flatTraceRequest";

describe("garment flat extraction provider input", () => {
  it.each(["ERASE_LOGOS", "PRESERVE_LOGOS"])("uses the existing %s provider contract for each crop", aiPrompt => {
    for (const [side, metadata, aspectRatio] of [
      ["front", { width: 600, height: 800 }, "3:4"],
      ["back", { width: 800, height: 600 }, "4:3"],
    ]) {
      const sourceUrl = `https://example.test/${side}.jpg`;
      expect(buildFlatTraceRequest({ traceType: "mockup", aiPrompt, sourceUrl, metadata })).toEqual({
        model: "google/nano-banana-3/edit",
        input: {
          image_urls: [sourceUrl],
          prompt: buildNanoBananaPrompt(aiPrompt),
          system_prompt: buildNanoBananaSystemPrompt(aiPrompt),
          aspect_ratio: aspectRatio,
          ...getNanoBananaInputTuning(aiPrompt),
          resolution: "1K",
        },
      });
    }
  });
});

describe("trace prompt source fidelity", () => {
  describe.each(["ERASE_LOGOS", "PRESERVE_LOGOS"])("%s garment instructions", mode => {
    const prompt = buildNanoBananaPrompt(mode);
    const system = buildNanoBananaSystemPrompt(mode);

    it("keeps a single compact set of instructions with fidelity ahead of cleanup and repair", () => {
      expect(system).toMatch(/1\. Preserve the visible print[\s\S]*2\. Undo physical distortion[\s\S]*3\. Repair only gaps/);
      expect(system).toContain("Never change visible artwork to accommodate a guess");
      expect(system).toContain("shared displacement");
      expect(prompt.match(/Trace each stripe/g)).toHaveLength(1);
      expect(prompt.length + system.length).toBeLessThan(5000);
    });

    it("protects the polo chest band from added turns, mirrored detail and duplicate trim", () => {
      expect(prompt).toContain("both edges independently");
      expect(prompt).toContain("number and order of color bands");
      expect(prompt).toContain("border color and thickness");
      expect(prompt).toContain("exact sequence of corners and curves");
      expect(prompt).toContain("Never mirror one side");
      expect(prompt).toContain("If a band only turns at the sides, keep its center continuous");
      expect(prompt).toContain("Do not add a center notch, step, outline or parallel stripe");
      expect(prompt).toContain("Preserve any such feature already visible");
      expect(prompt).toContain("Keep a thin colored trim in place");
      expect(prompt).toContain("Check the upper chest, center spans and side transitions");
    });

    it("excludes the surrounding scene and garment construction while keeping real print", () => {
      expect(prompt).toContain("torso seams, independently of the crop edges");
      expect(prompt).toContain("Never combine panels");
      expect(prompt).toContain("Exclude sleeves, cuffs, inner neck labels, hanger and backdrop even where their colors match");
      expect(prompt).toContain("Keep genuine printed bands and all print colors, including white, gray and black");
      expect(prompt).toContain("neck opening including its interior, binding, placket, buttons, seams and hem stitching");
      expect(prompt).toContain("without cropping, stretching or repositioning the print");
      expect(prompt).toContain("Never borrow sleeve or collar artwork");
    });

    it("closes physical cutouts without inventing missing graphics or tiling the panel", () => {
      expect(prompt).toContain("Fill the neck gap on every garment");
      expect(prompt).toContain("close both armhole gaps through the corners");
      expect(prompt).toContain("nearest proven torso base field");
      expect(prompt).toContain("only between matching fragments on opposite sides");
      expect(prompt).toContain("A single endpoint is insufficient");
      expect(prompt).toContain("Otherwise use the local base field");
      expect(prompt).toContain("one uncut rectangle without tiling");
      expect(prompt.endsWith("Return one image only.")).toBe(true);
    });

    it("distinguishes lighting and folds from printed shading and texture", () => {
      expect(prompt).toContain("Remove perspective, weave, wrinkles, cast shadows, glare and lighting falloff");
      expect(prompt).toContain("printed shading confined to a motif");
      expect(prompt).toContain("base colors from unshaded parts of the same region");
      expect(prompt).toContain("smooth anti-aliasing");
      expect(prompt).toContain("Preserve printed gradients, textures, halftone spacing");
    });
  });

  it("changes only the identity edit between the two garment modes", () => {
    const clean = buildNanoBananaPrompt("ERASE_LOGOS");
    const keep = buildNanoBananaPrompt("PRESERVE_LOGOS");
    expect(clean).toMatch(/^Clean Pattern Only\nRemove only logos .* text and numbers/);
    expect(clean).toContain("Keep standalone mascots, character art");
    expect(clean).toContain("Remove an icon embedded in a small identifying badge");
    expect(clean).toContain("Preserve independent stripes and borders");
    expect(clean).not.toContain("Keep Complete Design");
    expect(keep).toMatch(/^Keep Complete Design\nPreserve every printed torso element/);
    expect(keep).toContain("player names, numbers, sponsor marks, logos, crests, mascots");
    expect(keep).toContain("Never retype, autocorrect, translate or guess");
    expect(keep).not.toContain("Remove only logos");
    expect(clean.split("\n\n").slice(1)).toEqual(keep.split("\n\n").slice(1));
    expect(buildNanoBananaSystemPrompt("ERASE_LOGOS")).toBe(buildNanoBananaSystemPrompt("PRESERVE_LOGOS"));
  });

  it.each([undefined, null, "legacy", "constructor"])("keeps all artwork for unknown mode %s", mode => {
    expect(buildNanoBananaPrompt(mode)).toBe(buildNanoBananaPrompt("PRESERVE_LOGOS"));
    expect(buildNanoBananaSystemPrompt(mode)).toBe(buildNanoBananaSystemPrompt("PRESERVE_LOGOS"));
  });

  it.each(["1K", "2K", "4K"])("retains the selected %s tier and one source image for both modes", resolution => {
    for (const aiPrompt of ["ERASE_LOGOS", "PRESERVE_LOGOS"]) {
      const sourceUrl = "https://example.test/torso.jpg";
      const { input, model } = buildFlatTraceRequest({ traceType: "mockup", aiPrompt, sourceUrl, resolution });
      expect(model).toBe("google/nano-banana-3/edit");
      expect(input).toMatchObject({
        image_urls: [sourceUrl], resolution, output_format: "png", num_images: 1, enable_web_search: false,
        prompt: buildNanoBananaPrompt(aiPrompt), system_prompt: buildNanoBananaSystemPrompt(aiPrompt),
      });
    }
  });

  it("keeps unrelated logo and flat-pattern prompts byte-for-byte unchanged", () => {
    const digest = (value) => createHash("sha256").update(value).digest("hex");
    const expected = {
      LOGO_FLATTEN: ["c3316d5ddcdb7a4c09f24e2d205e410d9ca417a72db916ad3b520f35f67dad95", "b7d359ea11f474f202166eb80cd8f2a961f67eff5f152e1f71b2fa9ac18917bc"],
      PATTERN_CLEAN: ["0adf40488f5efe925f73fd7f6011ce80bf8bc9ae39783e6910a3ecfdf6f78cc4", "22175b3b3b8195a2f55e7094fa64073737b409ea17df637611c65213f70f856b"],
      PATTERN_PRESERVE: ["c68cd376527c28b95f5e4af073f97353fb1fecf9b99ccc7ecc9d646e511f23bb", "22175b3b3b8195a2f55e7094fa64073737b409ea17df637611c65213f70f856b"],
    };
    for (const [mode, [promptHash, systemHash]] of Object.entries(expected)) {
      expect(digest(buildNanoBananaPrompt(mode))).toBe(promptHash);
      expect(digest(buildNanoBananaSystemPrompt(mode))).toBe(systemHash);
    }
  });

  it("keeps Pattern Workspace isolated, non-destructive by default, and at 4K", () => {
    expect(resolveTracePromptMode("pattern", "PATTERN_CLEAN")).toBe("PATTERN_CLEAN");
    expect(resolveTracePromptMode("pattern", "PATTERN_PRESERVE")).toBe("PATTERN_PRESERVE");
    expect(resolveTracePromptMode("pattern", "ERASE_LOGOS")).toBe("PATTERN_PRESERVE");
    expect(resolveTracePromptMode("pattern", null)).toBe("PATTERN_PRESERVE");

    const tuning = getNanoBananaInputTuning("PATTERN_PRESERVE");
    expect(tuning).toMatchObject({ resolution: "4K", output_format: "png", enable_web_search: false });
    expect(buildNanoBananaSystemPrompt("PATTERN_PRESERVE")).toContain("already-flat pattern");
    expect(buildNanoBananaSystemPrompt("PATTERN_PRESERVE")).not.toContain("TORSO ONLY");
    expect(buildNanoBananaPrompt("PATTERN_PRESERVE")).toContain("Do not typeset, autocorrect");
    expect(buildNanoBananaPrompt("PATTERN_CLEAN")).toContain("Remove all text, names, numbers, logos, badges");
    expect(buildNanoBananaPrompt("PATTERN_CLEAN")).toContain("Reconstruct only the artwork directly underneath removed branding");
  });

  it("locks logo restoration to Nano Banana Pro Edit", () => {
    expect(NANO_BANANA_EDIT_MODEL).toBe("fal-ai/nano-banana-pro/edit");
    expect(getNanoBananaInputTuning("LOGO_FLATTEN").resolution).toBe("4K");
    expect(getNanoBananaInputTuning("PRESERVE_LOGOS").resolution).toBe("2K");
    expect(resolveTracePromptMode("logo", null)).toBe("LOGO_FLATTEN");
    expect(resolveTracePromptMode("logo", "PRESERVE_LOGOS")).toBe("LOGO_FLATTEN");
    expect(resolveTracePromptMode("mockup", "ERASE_LOGOS")).toBe("ERASE_LOGOS");
  });

  it("keeps logo editing source-bound instead of requesting a redraw", () => {
    const prompt = buildNanoBananaPrompt("LOGO_FLATTEN");
    const systemPrompt = buildNanoBananaSystemPrompt("LOGO_FLATTEN");

    expect(prompt).toContain("The visible logo is the source of truth");
    expect(prompt).toContain("do not typeset, autocorrect, complete an unreadable word");
    expect(prompt).toContain("retain its visible form instead of guessing");
    expect(prompt).toContain("Keep enclosed colored fields, badges, plates");
    expect(prompt).toContain("white #FFFFFF through all four canvas edges");
    expect(systemPrompt).toContain("Do not redraw, redesign, typeset");
    expect(systemPrompt).toContain("preserve its visible pixels instead of guessing");
    expect(prompt).not.toContain("vector-style copy");
    expect(prompt).not.toContain("Mentally overlay a 10 x 10 grid");
    expect(prompt.length).toBeLessThan(2500);
  });
});
