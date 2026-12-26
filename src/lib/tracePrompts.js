export const NANO_BANANA_EDIT_MODEL = "fal-ai/nano-banana-pro/edit";

// Garment Extract uses a shared geometry contract for both sides and both modes.
// Keep the edit itself in the user prompt so it stands on its own.
const GARMENT_SYSTEM_PROMPT = `Recover the original flat print from one photographed torso panel. Follow this priority order.
1. Preserve the visible print. The selected mode determines which marks to retain. Keep their relative positions, colors, contours and overlaps. Fidelity takes priority over visual balance or cleanup.
2. Undo physical distortion and photographic lighting only. A fabric fold may bend several neighboring edges together. Correct that shared displacement while preserving each printed turn, taper and offset.
3. Repair only gaps left by construction, occlusion or the requested removals. Never change visible artwork to accommodate a guess. Leave plain areas plain.
Return a single full-bleed rectangular print without a garment silhouette, added frame, photo background or mockup.`;

const GARMENT_GEOMETRY = `Follow the visible print
Identify the selected front or back by its torso seams, independently of the crop edges. Never combine panels. Exclude sleeves, cuffs, inner neck labels, hanger and backdrop even where their colors match the torso. Keep genuine printed bands and all print colors, including white, gray and black.

Trace each stripe from end to end along both edges independently. Preserve the number and order of color bands, each border color and thickness, the gaps between bands, and the exact sequence of corners and curves. Keep the position, angle and direction of each turn relative to the panel. Preserve asymmetry and intentional offsets. Never mirror one side onto the other.
If a band only turns at the sides, keep its center continuous. Do not add a center notch, step, outline or parallel stripe. Preserve any such feature already visible in the print. Keep a thin colored trim in place without darkening it or copying it to the opposite edge.

Flatten the fabric
Remove perspective, weave, wrinkles, cast shadows, glare and lighting falloff. Distinguish lighting that crosses unrelated shapes from printed shading confined to a motif. Sample base colors from unshaded parts of the same region. Keep solid fills uniform and edges crisp with smooth anti-aliasing. Preserve printed gradients, textures, halftone spacing, fine lines and illustration details.

Fill only missing areas
Remove the collar, neck opening including its interior, binding, placket, buttons, seams and hem stitching. Fill the neck gap on every garment. On sleeveless jerseys also close both armhole gaps through the corners. Use the nearest proven torso base field. Exclude exterior margins without cropping, stretching or repositioning the print.
Continue a hidden line, gradient or motif only between matching fragments on opposite sides of a gap, with consistent color, width and direction. A single endpoint is insufficient. Otherwise use the local base field. Never borrow sleeve or collar artwork.

Before returning the image, compare each retained boundary with the source. Check the upper chest, center spans and side transitions for missing trim, extra bends or duplicate lines. Keep the full panel as one uncut rectangle without tiling. Return one image only.`;

const ERASE_LOGOS = `Clean Pattern Only
Remove only logos (including sponsor marks, badges and crests), text and numbers from the torso print. Remove their attached outlines, shadows, glows and text containers without leaving ghosts. Preserve independent stripes and borders even where they touch a mark. Keep standalone mascots, character art, scenery and all background graphics. Remove an icon embedded in a small identifying badge with the badge. If a standalone illustration is ambiguous, keep it.

${GARMENT_GEOMETRY}`;

const PRESERVE_LOGOS = `Keep Complete Design
Preserve every printed torso element, including player names, numbers, sponsor marks, logos, crests, mascots and their outlines, shadows and effects. Copy lettering as visible shapes with the same spelling, spacing, size and placement. Never retype, autocorrect, translate or guess obscured characters. Exclude lettering on the collar, sleeves or labels.

${GARMENT_GEOMETRY}`;

const LOGO_REGISTRATION_LOCK = `Keep the original canvas and the foreground logo at its original position, size, orientation, and aspect ratio. Do not crop, move, center, stretch, or enlarge any foreground element. Change background pixels only where they are clearly outside the logo.`;

const LOGO_FLATTEN = `Edit the supplied image conservatively. The visible logo is the source of truth, including its text, illustration, internal colors, and intentional background shapes inside the mark. Preserve it as the same artwork; do not generate a new interpretation.

${LOGO_REGISTRATION_LOCK}

Keep every visible letter, numeral, accent, icon, mascot, outline, overlap, gap, and small stroke. Match each visible letterform and its position; do not typeset, autocorrect, complete an unreadable word, or replace custom lettering with a font. If a tiny or blurry detail cannot be resolved from the image, retain its visible form instead of guessing a cleaner one. Do not add missing symbols, objects, or decorative shapes.

Preserve the foreground palette and all intentional gradients and shading drawn within the logo. Clean only photographic shadows, glare, JPEG noise, and blur when the underlying foreground boundary is clearly visible. Keep the boundary in place with natural anti-aliasing; avoid halos, jagged edges, doubled outlines, and artificial sharpness. Output a clean PNG at the requested resolution.

Identify the outer background separately from the complete foreground mark. Replace only that outer background with uniform white #FFFFFF through all four canvas edges. Keep enclosed colored fields, badges, plates, and shapes that are visibly part of the logo. Never erase a pale letter or thin stroke because it resembles the background.

Before output, compare the edited image to the input: same element count, text shapes, color regions, proportions, spacing, and foreground placement. When any proposed cleanup changes identity or an uncertain detail, leave that foreground detail as it appears in the input. Output one image only.`;

// Pattern Workspace has a deliberately separate contract from Garment Workspace.
// These prompts operate on already-flat artwork and must never inherit garment
// reconstruction, perspective correction, panel, seam, sleeve, or collar rules.
const PATTERN_SYSTEM_PROMPT = `You are editing an already-flat pattern or production artwork. The cropped source is the complete canvas and the only source of truth. Preserve its exact crop, aspect ratio, composition, registration, palette, gradients, shapes, strokes, spacing, and layer relationships. Never interpret the source as a garment or mockup. Never add sleeves, collars, seams, panels, perspective, lighting, fabric, folds, or a presentation scene. Do not search for or substitute a more familiar design. Output one flat, front-facing PNG only.`;

const PATTERN_PRESERVE = `Faithfully restore and retrace the supplied flat pattern artwork without redesigning it. Keep every visible element: background pattern, typography, spelling, numerals, logos, badges, sponsors, mascots, icons, borders, gradients, shadows that are part of the artwork, and small decorative marks.

Match the source canvas exactly. Preserve every element's position, size, orientation, proportions, overlap, color, and spacing. Do not typeset, autocorrect, translate, complete, or replace any letterform. If text or a small detail is unclear, preserve its visible form rather than guessing. Do not simplify a detailed graphic or replace custom artwork with a plausible alternative.

Clean only obvious scan noise, JPEG artifacts, and accidental blur where the underlying boundary is clearly visible. Do not change an intentional texture, gradient, glow, highlight, halftone, or color variation. Keep the original background and all four canvas edges. Return one maximum-fidelity flat PNG and nothing else.`;

const PATTERN_CLEAN = `Create a clean, branding-free version of the supplied already-flat pattern artwork. Remove all text, names, numbers, logos, badges, sponsor marks, brand marks, crests, mascots, and foreground identifiers. Preserve the underlying abstract pattern, color fields, gradients, lines, textures, borders, and decorative geometry.

Reconstruct only the artwork directly underneath removed branding. Continue nearby lines, gradients, textures, and repeated shapes using visible surrounding evidence. Do not invent a new motif, recolor the artwork, rearrange the composition, or simplify unrelated details. Keep the exact crop, canvas, aspect ratio, palette, proportions, and registration of every retained element.

The input is already flat artwork, not a garment or mockup. Do not add garment anatomy, seams, sleeves, collars, folds, lighting, perspective, or presentation scenery. Return one clean, flat PNG and nothing else.`;

const TRACE_PROMPTS = {
  ERASE_LOGOS,
  PRESERVE_LOGOS,
  LOGO_FLATTEN,
  PATTERN_PRESERVE,
  PATTERN_CLEAN,
  // Legacy projects and any unrecognized mode fall back to the non-destructive
  // behavior: keep the artwork rather than silently deleting the customer's design.
  DEFAULT: PRESERVE_LOGOS,
};

export function isPatternOnlyPrompt(aiPrompt) {
  return aiPrompt === "ERASE_LOGOS";
}

export function isLogoPrompt(aiPrompt) {
  return aiPrompt === "LOGO_FLATTEN";
}

export function isPatternPrompt(aiPrompt) {
  return aiPrompt === "PATTERN_PRESERVE" || aiPrompt === "PATTERN_CLEAN";
}

export function resolveTracePromptMode(traceType, aiPrompt) {
  if (traceType === "logo") return "LOGO_FLATTEN";
  if (traceType === "pattern") {
    return isPatternPrompt(aiPrompt) ? aiPrompt : "PATTERN_PRESERVE";
  }
  return aiPrompt;
}

export function buildNanoBananaPrompt(aiPrompt) {
  // Own-property check only — never resolve inherited keys like "constructor".
  return Object.hasOwn(TRACE_PROMPTS, aiPrompt ?? "")
    ? TRACE_PROMPTS[aiPrompt]
    : TRACE_PROMPTS.DEFAULT;
}

export function buildNanoBananaSystemPrompt(aiPrompt) {
  if (isLogoPrompt(aiPrompt)) {
    return `You are editing an existing logo image. Preserve the visible foreground artwork and its identity. Do not redraw, redesign, typeset, infer hidden details, or substitute a plausible logo. The only permitted changes are isolating the outer background to white #FFFFFF and cleaning clearly identifiable photographic or compression artifacts without shifting foreground edges, colors, text, or layout. If a foreground detail is ambiguous, preserve its visible pixels instead of guessing.`;
  }

  if (isPatternPrompt(aiPrompt)) {
    return PATTERN_SYSTEM_PROMPT;
  }

  return GARMENT_SYSTEM_PROMPT;
}

/**
 * Valid input fields for fal-ai/nano-banana-pro/edit only.
 *
 * NOTE: guidance_scale / num_inference_steps / image_strength are NOT part of this
 * endpoint's schema (it is a Gemini-class image editor, not a diffusion sampler).
 * They were previously sent and silently discarded. The real fidelity lever is
 * `resolution` — the 1K default is what was losing fine shape pixels.
 */
export function getNanoBananaInputTuning(aiPrompt) {
  return {
    // buildFlatTraceRequest overrides the garment default with the selected tier.
    resolution: isLogoPrompt(aiPrompt) || isPatternPrompt(aiPrompt) ? "4K" : "2K",
    // PNG keeps hard shape boundaries crisp for the downstream vectorizer;
    // JPEG ringing along high-contrast edges becomes stray vector paths.
    output_format: "png",
    num_images: 1,
    // Web search would let the model "correct" a team crest against an official
    // version found online. We want the crest that is actually in the photo.
    enable_web_search: false,
  };
}
