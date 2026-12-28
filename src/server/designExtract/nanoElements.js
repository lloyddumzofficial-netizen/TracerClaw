import sharp from "sharp";
import { DESIGN_IMAGE_MAX_PIXELS, validateDesignImage } from "@/lib/designExtractImagePolicy";

const columns = 3;
const rows = 3;

export function canAutoAcceptNanoLayers(job, project) {
  return Boolean(job?.status === "ready" && job.kind === "extract" && ["local", "legacy"].includes(job.processor) &&
    job.input?._desaynclaw?.nanoElements && job.result?.layers?.length && project?.manifest &&
    job.base_revision === project.revision &&
    !(job.result.replaceExtraction && project.manifest.layers.length));
}

function whitenBackdrop(data, { width, height, channels }) {
  const total = width * height;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let length = 0;
  const add = index => {
    const p = index * channels;
    if (visited[index] || Math.min(data[p], data[p + 1], data[p + 2]) < 244) return;
    visited[index] = 1;
    queue[length++] = index;
  };
  for (let x = 0; x < width; x++) { add(x); add((height - 1) * width + x); }
  for (let y = 0; y < height; y++) { add(y * width); add((y + 1) * width - 1); }
  for (let head = 0; head < length; head++) {
    const i = queue[head], p = i * channels, x = i % width;
    data[p] = data[p + 1] = data[p + 2] = 255;
    if (x > 0) add(i - 1);
    if (x + 1 < width) add(i + 1);
    if (i >= width) add(i - width);
    if (i + width < total) add(i + width);
  }
}

export function nanoElementInput(sourceUrl, layout = "grid", sourceAspect = null) {
  const panels = layout === "columns";
  return {
    image_urls: [sourceUrl],
    prompt: [
      "Separate the supplied artwork for sublimation printing. Treat the reference as a finished print to lift pieces from. Every foreground mark must be traceable to the same visible mark in the reference. Source fidelity takes priority over a tidier silhouette or a fuller sheet. Return only the image sheet.",
      "For a person or character, locate the topmost, bottommost, leftmost and rightmost visible marks of the whole figure before fitting it into the cell. Follow the clothing below the hands and waist to its last visible edge, including sections visible again beyond an overlap. Keep the exact face, gaze, pose, hand placement, clothing folds and proportions. Uniformly shrink the entire figure to fit. Never turn it into a bust or supply hidden anatomy or fabric.",
      "Keep worn and held items in their original position on the figure. Preserve where fingers cover a handle and fabric covers a cord. A partly visible object is not evidence for a second, complete version of it. If separating overlapping artwork would require drawing a missing contour, lift that assembly together with its original front-to-back order. Only a separately visible instance can supply another copy.",
      panels
        ? "The reference contains exactly THREE independent tall crops separated by two vertical white gutters. Edit each crop in place. Follow its contours from top to bottom, including tapered tips, thin parallel strokes, disconnected accents and small lettering belonging to that panel. Preserve each crop's height, column center and internal spacing. Never mirror a side, exchange details between columns or extend a shape past its source edge."
        : "Plan a 3 by 3 sheet before drawing. Silently map the center, left edge, right edge, top, bottom and corners of the source. Assign each distinct reusable graphic to one of eight foreground cells. Reserve cell nine for the background. Account for the full design, including artwork running off the edges.",
      ...(!panels ? [
        "If distinct panels flank the design, reserve one cell for the complete left panel and another for the complete right panel. If only one exists, extract only that side. Trace each independently from its highest visible point to its lowest, from the outer cut edge to the innermost trim. Preserve each side's actual direction, width changes and asymmetry. Never mirror one side to make the other.",
        "Keep each panel's stepped rails, outlines, stripe runs, halftone fades, insets and corner tips together at their original spacing. Count the bands and follow every bend. A sample stripe, texture swatch or close-up cannot stand in for the whole panel. Fit tall narrow shapes by shrinking uniformly, leaving the extra white space at their sides. Keep a single connected frame intact.",
        "Visible standalone typography is mandatory foreground artwork. If the source contains a headline, title, slogan, subtitle, date, number, or caption, reserve foreground space for the text before placing illustrations or optional motifs. Keep a title, its small lead-in and its tagline together in one tile when they form a single lockup. Keep separately placed, independently reusable text blocks in their own tiles. Never split a word into letters or drop a smaller line because an illustration is more prominent. Any lettering printed inside a logo or badge stays with that complete logo or badge.",
        "Give each principal subject its own tile with all attached effects. Follow visible boundaries where a subject touches a panel. Keep the panel separate when its visible parts can be lifted intact. Preserve gaps from overlaps and the position of segments that reappear beyond them. Never invent hidden contours or copy a patch of scenery with the subject.",
        "Use available cells for distinct supporting graphics such as a bounded brush stroke, scratch cluster, separate border, corner ornament or silhouette group. Keep related marks together, preserving their count, shapes, poses and spacing. Leave continuous surface grain and the base field on the background. All examples are conditional. Include only marks visible in the source.",
        "Prioritize complete subjects, typography and full panels over small accents. If eight cells are full, retain any unassigned accents in place on the background. Never fill spare cells with duplicates, variations or fragments of a graphic already extracted.",
        "Use the bottom-right cell (row 3, column 3) only for the full rectangular background in the original framing. Remove the separated typography, subjects and entire lifted panels, including their outlines and patterned ends. Repair only their footprints using adjacent colors, gradients and texture. Join lines only where visible ends establish the path. Keep all other background detail in place. Leave no ghost copies, new motifs, seams or halos. Supply this plate even when mostly plain.",
        ...(sourceAspect ? [`Keep the background rectangle at the source width-to-height ratio of approximately ${sourceAspect.toFixed(3)}, surrounded by clean white space so all four edges are visible.`] : []),
        "Before delivery, mentally place the tiles back over the background at source scale. Compare the top, middle and bottom of both sides, then the center and corners. Every visible graphic must appear exactly once. Restore missing sections to their own tile. Check silhouettes, thin tips, negative spaces, partial glyphs and every line of text against the source.",
      ] : []),
      panels
        ? "Output one square image in the exact same three-column, one-row layout. Keep the white gutters clear, leave white margins around each asset, and remove all original dark background within each crop while preserving dark ink inside the graphic."
        : "Output one square image with a strict invisible grid of exactly 3 equally sized columns and 3 equally sized rows. Place foreground artwork, including text from the source, in the first eight cells, one asset or text group per cell, and the full background in the ninth. Center each asset within its cell, with at least 8% pure white padding on every side. Leave unused foreground cells pure white. Add no sheet labels, cell numbers, new headings, grid lines, frames, mockups, collages, or drop shadows. Never cross a cell boundary.",
      "Preserve the source glyph shapes, spelling, case, line breaks, spacing, and print effects. Retain the artwork's own outline or shadow on light text. If pure white lettering would disappear on white paper, keep only the minimum original dark surround needed to read the letters, with pure white padding outside it. Do not recolor or retype the lettering.",
      "Place each foreground asset on solid pure white #FFFFFF. Copy its visible contour, interior colors, lettering, highlights, deliberate shadows and line weights. Keep open gaps between spokes, feathers, letters and other fine details open. Preserve sharp ink edges and the original softness of gradients. Scale uniformly to fit the padding. Never zoom into a detail, crop tips for a larger preview, add an outline, or add specks to suggest sharpness.",
    ].join("\n"),
    aspect_ratio: "1:1", num_images: 1, resolution: "4K", output_format: "png",
    limit_generations: true, thinking_level: "medium", enable_web_search: false,
  };
}

export async function nanoColumnGuide(source, { withBackdrop = false } = {}) {
  const { data, info } = await sharp(source, { limitInputPixels: DESIGN_IMAGE_MAX_PIXELS }).toColourspace("srgb")
    .ensureAlpha().resize({ width: 750, height: 1200, fit: "inside", withoutEnlargement: true }).raw().toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  if (height < width * 1.25 || width < 120) return null;
  const colors = new Map();
  let mode = 0, most = 0, samples = 0;
  for (let y = 0; y < height; y += 4) for (let x = Math.floor(width * .34); x < width * .66; x += 4) {
    const p = (y * width + x) * 4;
    if (data[p + 3] < 250) continue;
    const color = data[p] * 65536 + data[p + 1] * 256 + data[p + 2];
    const count = (colors.get(color) || 0) + 1;
    colors.set(color, count); samples++;
    if (count > most) { most = count; mode = color; }
  }
  if (most < samples * .45 || samples < width * height * .012) return null;
  const r = mode >> 16, g = mode >> 8 & 255, b = mode & 255;
  const ink = new Uint16Array(width);
  for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += 4) {
    if (data[p + 3] >= 250 && Math.max(Math.abs(data[p] - r), Math.abs(data[p + 1] - g), Math.abs(data[p + 2] - b)) > 16) ink[x]++;
  }
  const gaps = [];
  let start = -1;
  for (let x = Math.floor(width * .32); x <= Math.ceil(width * .68); x++) {
    if (ink[x] <= height * .009) { if (start < 0) start = x; continue; }
    if (start >= 0 && x - start >= width * .012) gaps.push((start + x) >>> 1);
    start = -1;
  }
  const sides = [gaps.filter(x => x < width * .49).at(-1), gaps.find(x => x > width * .51)];
  if (sides.some(x => x === undefined) || sides[1] - sides[0] > width * .23 ||
      !ink.slice(sides[0], sides[1]).some(value => value > height * .12)) return null;
  const bounds = [0, ...sides, width];
  const size = 1536;
  const tiles = await Promise.all(bounds.slice(0, -1).map(async (x, index) => {
    const { data: bytes } = await sharp(data, { raw: info }).extract({ left: x, top: 0, width: bounds[index + 1] - x, height })
      .resize({ width: 470, height: 1420, fit: "contain", background: "#FFFFFF" }).png().toBuffer({ resolveWithObject: true });
    return { input: bytes, top: 58, left: index * 512 + 21 };
  }));
  const guide = await sharp({ create: { width: size, height: size, channels: 3, background: "#FFFFFF" } }).composite(tiles).png().toBuffer();
  return withBackdrop ? { guide, backdrop: { r, g, b } } : guide;
}

// Some sheets have printed rules instead of white gutters. Only trust a grid
// when all four dividers are thin, nearly continuous neutral lines.
function ruledCells(data, { width, height, channels }, vertical) {
  const length = vertical ? width : height;
  const span = vertical ? height : width;
  if (length < 24) return null;
  const ranges = [];
  let start = 0;
  for (const fraction of [1 / 3, 2 / 3]) {
    const center = Math.round(length * fraction);
    const radius = Math.max(3, Math.round(length * .02));
    let first = -1, last = -1;
    for (let x = center - radius; x <= center + radius; x++) {
      let dark = 0;
      for (let y = 0; y < span; y++) {
        const p = (vertical ? y * width + x : x * width + y) * channels;
        const max = Math.max(data[p], data[p + 1], data[p + 2]);
        if (max < 180 && max - Math.min(data[p], data[p + 1], data[p + 2]) < 24) dark++;
      }
      if (dark < span * .65) continue;
      if (last >= 0 && last !== x - 1) return null;
      if (first < 0) first = x;
      last = x;
    }
    if (first < 0 || last - first + 1 > Math.max(4, length * .009)) return null;
    ranges.push([start, first - 1]);
    start = last + 2; // Skip the antialiased fringe on each side.
  }
  return [...ranges, [start, length]];
}

// Some sheets pack three tall graphics above a bottom-right background.
// With no gutter the last graphic and plate form one connected component.
// Require a shared seam AND a rectangular plate before changing the grid.
function packedRowBoundary(data, info, horizontalInk) {
  const { width, height, channels } = info;
  const left = Math.round(width * 2 / 3);
  const cellWidth = width - left;
  if (height < 60 || !horizontalInk[Math.floor(height / 3)] || !horizontalInk[Math.floor(height * 2 / 3)]) return null;
  let seam = 0, best = 0;
  const stride = width * channels;
  // A resampled edge may span several rows. Confirm the neighboring panel
  // ends across that band, then cut at the sharpest row of the plate.
  const radius = Math.floor(height / 1200);
  const fringe = radius * stride;
  for (let y = Math.floor(height * .48); y <= Math.ceil(height * .52); y++) {
    let ending = 0, change = 0;
    for (let x = 0, p = y * stride; x < width; x++, p += channels) {
      const prev = p - stride;
      if (x < left) {
        const a = prev - fringe, b = p + fringe;
        if (Math.min(data[a], data[a + 1], data[a + 2]) < 235 &&
            Math.min(data[b], data[b + 1], data[b + 2]) >= 235) ending++;
      } else {
        change += Math.max(Math.abs(data[p] - data[prev]), Math.abs(data[p + 1] - data[prev + 1]), Math.abs(data[p + 2] - data[prev + 2]));
      }
    }
    if (ending > cellWidth * .10 && change > cellWidth * 8 / (1 + radius) && change > best) {
      best = change;
      seam = y;
    }
  }
  if (!seam || !hasRectangularEdges(data, info, { left, top: seam, width: cellWidth, height: height - seam })) return null;
  return seam;
}

export async function splitNanoElements(bytes, layout = "grid", sourceAspect = null) {
  const sheet = sharp(bytes, { limitInputPixels: DESIGN_IMAGE_MAX_PIXELS });
  const metadata = await sheet.metadata();
  validateDesignImage(metadata);
  if (!["jpeg", "png", "webp"].includes(metadata.format) || metadata.pages > 1 || Math.abs(metadata.width / metadata.height - 1) > .03) {
    throw Object.assign(new Error("The artwork sheet did not use the expected square layout."), { status: 422, designExtractError: true });
  }
  const { data, info } = await sheet.toColourspace("srgb").flatten({ background: "#FFFFFF" }).raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  let tiles = [];
  let clipped = 0;
  const ruledRows = layout === "grid" && ruledCells(data, info, false);
  const ruledColumns = ruledRows && ruledCells(data, info, true);
  const horizontalInk = new Uint32Array(height);
  if (layout !== "columns" && !ruledColumns) {
    for (let y = 0, p = 0; y < height; y++) for (let x = 0; x < width; x++, p += channels) {
      if (Math.min(data[p], data[p + 1], data[p + 2]) < 239) horizontalInk[y]++;
    }
  }
  const packed = layout === "grid" && sourceAspect && !ruledColumns && packedRowBoundary(data, info, horizontalInk);
  const rowCount = layout === "columns" ? 1 : packed ? 2 : rows;
  const rowEdges = packed ? [0, packed, height] : sheetEdges(height, rowCount, horizontalInk);
  for (let row = 0; row < rowCount; row++) {
    const [y0, y1] = ruledColumns ? ruledRows[row] : [rowEdges[row], rowEdges[row + 1]];
    const verticalInk = new Uint32Array(width);
    if (layout !== "columns" && !ruledColumns) {
      for (let y = y0; y < y1; y++) for (let x = 0, p = y * width * channels; x < width; x++, p += channels) {
        if (Math.min(data[p], data[p + 1], data[p + 2]) < 239) verticalInk[x]++;
      }
    }
    const columnEdges = sheetEdges(width, columns, verticalInk);
    for (let column = 0; column < columns; column++) {
      const [x0, x1] = ruledColumns ? ruledColumns[column] : [columnEdges[column], columnEdges[column + 1]];
      const slot = (packed && row === 1 ? rows - 1 : row) * columns + column + 1;
      let left = x1, top = y1, right = -1, bottom = -1, ink = 0, edgeInk = 0;
      const border = Math.max(2, Math.round(Math.min(x1 - x0, y1 - y0) * (layout === "columns" ? .025 : .006)));
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const p = (y * width + x) * channels;
        if (Math.min(data[p], data[p + 1], data[p + 2]) >= 239) continue;
        const nearEdge = layout === "columns"
          ? column > 0 && x < x0 + border || column < columns - 1 && x >= x1 - border
          : x < x0 + border || x >= x1 - border || y < y0 + border || y >= y1 - border;
        // Measure packed graphics without a neighboring tile's antialiased
        // fringe. The padding below still includes the actual artwork edges.
        if (packed && slot !== 9 && nearEdge) continue;
        left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
        ink++;
        if (nearEdge) edgeInk++;
      }
      if (ink < Math.max(16, (x1 - x0) * (y1 - y0) * .00012)) continue;
      if (!ruledColumns && !packed && edgeInk > Math.max(5, border * .35)) { clipped++; continue; }
      const artWidth = right - left + 1, artHeight = bottom - top + 1;
      const background = sourceAspect && layout === "grid" && slot === 9 &&
        (Math.abs(artWidth / artHeight / sourceAspect - 1) < .16 ||
          (ruledColumns || packed) && artWidth >= (x1 - x0) * .98 && artHeight >= (y1 - y0) * .98) && ink > artWidth * artHeight * .70 &&
        hasRectangularEdges(data, info, { left, top, width: artWidth, height: artHeight });
      const padding = background ? 0 : Math.max(6, Math.round(Math.max(artWidth, artHeight) * .035));
      const bounds = {
        left: Math.max(x0, left - padding), top: Math.max(y0, top - padding),
        width: Math.min(x1, right + padding + 1) - Math.max(x0, left - padding),
        height: Math.min(y1, bottom + padding + 1) - Math.max(y0, top - padding),
      };
      tiles.push({ slot, bounds, ...(background && { background: true }) });
    }
  }
  if (clipped && sourceAspect && layout === "grid") {
    const recovered = await recoverSeparatedGraphics(data, info, sourceAspect);
    if (recovered.length > tiles.length || recovered.length === tiles.length &&
        recovered.some(tile => tile.background) && !tiles.some(tile => tile.background)) {
      clipped = 0;
      tiles = recovered;
    }
  }
  const elements = [];
  for (const { slot, bounds, background } of tiles) {
    const crop = await sharp(data, { raw: info }).extract(bounds).raw().toBuffer({ resolveWithObject: true });
    if (!background) whitenBackdrop(crop.data, crop.info);
    const png = await sharp(crop.data, { raw: crop.info }).png().toBuffer();
    elements.push({ slot, width: bounds.width, height: bounds.height, bytes: png, ...(background && { background: true }) });
  }
  return { elements, clipped };
}

async function recoverSeparatedGraphics(data, info, sourceAspect) {
  const preview = await sharp(data, { raw: info }).resize(720, 720, { fit: "inside", withoutEnlargement: true })
    .raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = preview.info;
  const count = width * height;
  const ink = new Uint8Array(count);
  for (let i = 0, p = 0; i < count; i++, p += channels) {
    ink[i] = Math.min(preview.data[p], preview.data[p + 1], preview.data[p + 2]) < 235 ? 1 : 0;
  }
  const queue = new Int32Array(count), components = [];
  for (let i = 0; i < count; i++) {
    if (!ink[i]) continue;
    let length = 1, left = width, top = height, right = -1, bottom = -1;
    queue[0] = i; ink[i] = 0;
    for (let head = 0; head < length; head++) {
      const index = queue[head], x = index % width, y = Math.floor(index / width);
      left = Math.min(left, x); top = Math.min(top, y); right = Math.max(right, x); bottom = Math.max(bottom, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx++) {
          const next = ny * width + nx;
          if (!ink[next]) continue;
          ink[next] = 0; queue[length++] = next;
        }
      }
    }
    if (length >= Math.max(5, count * .00004)) components.push({ left, top, right, bottom, area: length });
  }
  if (components.length > 300) return [];
  components.sort((a, b) => b.area - a.area);
  const graphics = [];
  const cell = box => Math.floor((box.top + box.bottom) * rows / (2 * height)) * columns +
    Math.floor((box.left + box.right) * columns / (2 * width));
  for (const component of components) {
    const parent = graphics.find(({ anchor: box }) => {
      const large = count * .004;
      if (box.area >= large && component.area >= large) return false;
      const dx = Math.max(0, box.left - component.right, component.left - box.right);
      const dy = Math.max(0, box.top - component.bottom, component.top - box.bottom);
      const near = box.area >= large ? .023 : .065;
      return dx === 0 && dy === 0 || cell(box) === cell(component) && Math.hypot(dx, dy) < width * near;
    });
    if (parent) {
      parent.left = Math.min(parent.left, component.left); parent.top = Math.min(parent.top, component.top);
      parent.right = Math.max(parent.right, component.right); parent.bottom = Math.max(parent.bottom, component.bottom);
      parent.area += component.area;
    } else graphics.push({ ...component, anchor: component });
  }
  return graphics.filter(box => box.area >= Math.max(24, count * .00045) &&
    box.right - box.left < width * .7 && box.bottom - box.top < height * .7
  ).sort((a, b) => cell(a) - cell(b) || a.left - b.left).slice(0, 9).map((box, index) => {
    const sx = info.width / width, sy = info.height / height;
    const left = Math.floor(box.left * sx), top = Math.floor(box.top * sy);
    const right = Math.min(info.width, Math.ceil((box.right + 1) * sx));
    const bottom = Math.min(info.height, Math.ceil((box.bottom + 1) * sy));
    const core = { left, top, width: right - left, height: bottom - top };
    const background = cell(box) === 8 && Math.abs(core.width / core.height / sourceAspect - 1) < .20 &&
      hasRectangularEdges(data, info, core);
    const margin = background ? 0 : Math.max(4, Math.round(Math.min(sx, sy) * .8));
    const x = Math.max(0, left - margin), y = Math.max(0, top - margin);
    return {
      slot: index + 1, ...(background && { background: true }),
      bounds: { left: x, top: y, width: Math.min(info.width, right + margin) - x, height: Math.min(info.height, bottom + margin) - y },
    };
  });
}

function hasRectangularEdges(data, info, box) {
  const ink = (x, y) => {
    const p = (y * info.width + x) * info.channels;
    return Math.min(data[p], data[p + 1], data[p + 2]) < 239;
  };
  const x = box.left + Math.floor(box.width * .035);
  const right = box.left + box.width - 1 - Math.floor(box.width * .035);
  const y = box.top + Math.floor(box.height * .035);
  const bottom = box.top + box.height - 1 - Math.floor(box.height * .035);
  let topInk = 0, bottomInk = 0, leftInk = 0, rightInk = 0;
  for (let i = 0; i < 16; i++) {
    const sampleX = Math.round(x + (right - x) * i / 15);
    const sampleY = Math.round(y + (bottom - y) * i / 15);
    topInk += Number(ink(sampleX, y));
    bottomInk += Number(ink(sampleX, bottom));
    leftInk += Number(ink(x, sampleY));
    rightInk += Number(ink(right, sampleY));
  }
  return Math.min(topInk, bottomInk, leftInk, rightInk) >= 12;
}

function sheetEdges(length, count, ink) {
  const cell = length / count;
  const radius = Math.max(2, Math.round(cell * .006));
  const search = Math.max(radius, Math.floor(cell * .12));
  const edges = [0];
  for (let i = 1; i < count; i++) {
    const expected = Math.round(i * cell);
    let edge = expected, start = expected - search, best = Infinity;
    for (let position = start; position <= expected + search + 1; position++) {
      if (position <= expected + search && !ink[position]) continue;
      if (position - start >= radius * 2 + 1) {
        const candidate = Math.max(start + radius, Math.min(expected, position - radius - 1));
        const distance = Math.abs(candidate - expected);
        if (distance < best) { edge = candidate; best = distance; }
      }
      start = position + 1;
    }
    edges.push(edge);
  }
  return [...edges, length];
}
