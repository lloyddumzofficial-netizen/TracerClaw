import DOMPurify from "dompurify";

export const QUICK_COLORS = ["#ffd700", "#ffffff", "#111111", "#c1121f", "#0b4f9c", "#00a86b", "#ff7a00", "#7c3aed"];

export function expandHex(value) {
  const hex = value.trim().replace(/^#/, "").toLowerCase();
  if (/^[0-9a-f]{3}$/i.test(hex)) {
    return `#${hex.split("").map(ch => ch + ch).join("")}`;
  }
  if (/^[0-9a-f]{6}$/i.test(hex)) return `#${hex}`;
  return null;
}


const COLOR_METRIC_CACHE_LIMIT = 4096;
const colorMetricCache = new Map();

export function hexToRgb(hex) {
  const clean = expandHex(hex);
  if (!clean) return null;
  return {
    r: parseInt(clean.slice(1, 3), 16),
    g: parseInt(clean.slice(3, 5), 16),
    b: parseInt(clean.slice(5, 7), 16),
  };
}

/**
 * RGB plus HSL and relative luminance for one hex color. Cached by hex string.
 * Returns null for anything unparseable so callers can skip it.
 */
export function getColorMetrics(hex) {
  if (!hex) return null;
  const key = String(hex).toLowerCase();
  const cached = colorMetricCache.get(key);
  if (cached !== undefined) return cached;

  const rgb = hexToRgb(key);
  let metrics = null;

  if (rgb) {
    const r = rgb.r / 255;
    const g = rgb.g / 255;
    const b = rgb.b / 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const delta = max - min;
    const l = (max + min) / 2;

    let h = 0;
    if (delta !== 0) {
      if (max === r) h = ((g - b) / delta) % 6;
      else if (max === g) h = (b - r) / delta + 2;
      else h = (r - g) / delta + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = delta === 0 ? 0 : delta / (1 - Math.abs(2 * l - 1));

    // WCAG relative luminance — used to pick readable label text on a swatch.
    const channel = (value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    const luminance = 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

    metrics = { ...rgb, h, s, l, luminance, isGrey: delta < 0.02 };
  }

  if (colorMetricCache.size >= COLOR_METRIC_CACHE_LIMIT) colorMetricCache.clear();
  colorMetricCache.set(key, metrics);
  return metrics;
}


/** Text color that stays readable on top of the given swatch color. */
export function getReadableTextColor(hex) {
  const metrics = getColorMetrics(hex);
  if (!metrics) return "#f4f4f1";
  return metrics.luminance > 0.45 ? "#0b0b0b" : "#f4f4f1";
}

export function colorDistance(a, b) {
  const ca = getColorMetrics(a);
  const cb = getColorMetrics(b);
  if (!ca || !cb) return 999;
  return Math.sqrt((ca.r - cb.r) ** 2 + (ca.g - cb.g) ** 2 + (ca.b - cb.b) ** 2);
}

export const PALETTE_SORTS = [
  { id: "usage", label: "Most used" },
  { id: "hue", label: "By hue" },
  { id: "light", label: "Light to dark" },
];

/**
 * Sort a palette for display. Never mutates the input, and always falls back to
 * usage order so two colors can't swap places between renders.
 */
export function sortPalette(items, mode) {
  const list = [...items];
  const byUsage = (a, b) => b.count - a.count;

  if (mode === "hue") {
    return list.sort((a, b) => {
      const ma = getColorMetrics(a.color);
      const mb = getColorMetrics(b.color);
      if (!ma || !mb) return byUsage(a, b);
      // Greys have a meaningless hue, so park them together at the end.
      if (ma.isGrey !== mb.isGrey) return ma.isGrey ? 1 : -1;
      if (ma.isGrey && mb.isGrey) return mb.l - ma.l || byUsage(a, b);
      return ma.h - mb.h || mb.l - ma.l || byUsage(a, b);
    });
  }

  if (mode === "light") {
    return list.sort((a, b) => {
      const ma = getColorMetrics(a.color);
      const mb = getColorMetrics(b.color);
      if (!ma || !mb) return byUsage(a, b);
      return mb.l - ma.l || byUsage(a, b);
    });
  }

  return list.sort(byUsage);
}

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}


// Let the browser resolve named colors and legacy/modern rgb() values.
// Never resolve inherited paints, gradients or variables into flat fills.
let colorContext;
export function normalizeColor(value) {
  const raw = value?.trim().toLowerCase();
  if (!raw) return null;
  if (raw.startsWith("#")) return expandHex(raw);
  if (!/^(?:[a-z]+|(?:rgb|hsl)a?\([\d.,%+\s/-]+\))$/.test(raw) ||
      /^(currentcolor|inherit|initial|transparent|unset|revert)$/.test(raw) ||
      !CSS.supports("color", raw)) return null;
  colorContext ??= document.createElement("canvas").getContext("2d");
  colorContext.fillStyle = raw;
  const resolved = colorContext.fillStyle;
  return resolved.startsWith("#") ? resolved : null;
}

export function parsePaint(raw) {
  const hex = raw.match(/^#([\da-f]{3})([\da-f])$|^#([\da-f]{6})([\da-f]{2})$/i);
  if (hex) {
    const alpha = hex[4] || hex[2].repeat(2);
    return parseInt(alpha, 16) ? { color: expandHex(hex[1] || hex[3]), alpha } : null;
  }
  const rgba = raw.match(/^(rgba?\([\d.%\s,]+?)[,/]\s*([\d.]+%?)\s*\)$/i);
  if (rgba && rgba[1].split(/[\s,]+/).length === 3) {
    const opacity = parseFloat(rgba[2]) / (rgba[2].endsWith("%") ? 100 : 1);
    const color = normalizeColor(rgba[1] + ")");
    if (color && opacity > 0) return { color, opacity: rgba[2] };
    return null;
  }
  const color = normalizeColor(raw);
  return color ? { color } : null;
}

// Record paint declarations once. All edits reference the source colors, so
// simultaneous replacements never cascade, even when two colors swap.
export function indexPaints(root) {
  const paints = new Map();
  const counts = new Map();
  const bindings = new Map();
  let previous = {};
  const track = (value) => {
    const raw = value.trim();
    if (!paints.has(raw)) paints.set(raw, parsePaint(raw));
    const paint = paints.get(raw);
    if (paint) counts.set(paint.color, (counts.get(paint.color) || 0) + 1);
    return paint;
  };
  const replace = (paint, changes, original) => {
    const next = changes[paint.color];
    if (!next) return original;
    if (paint.opacity) {
      const { r, g, b } = hexToRgb(next);
      return "rgba(" + [r, g, b, paint.opacity].join(", ") + ")";
    }
    return next + (paint.alpha || "");
  };
  function bind(colors, original, render, write) {
    let current = original;
    const update = changes => {
      const next = render(changes);
      if (current !== next) {
        write(next);
        current = next;
      }
    };
    for (const color of colors) {
      if (!bindings.has(color)) bindings.set(color, []);
      bindings.get(color).push(update);
    }
  }
  function bindStyles(text, write) {
    const declarations = /(^|[;{])(\s*(?:fill|stroke|stop-color)\s*:\s*)([^;}!]+)(\s*!important)?/gi;
    const matches = [...text.matchAll(declarations)].map(match => track(match[3]));
    if (!matches.some(Boolean)) return;
    bind(new Set(matches.filter(Boolean).map(paint => paint.color)), text, changes => {
      let i = 0;
      return text.replace(declarations, (all, sep, prop, raw, priority) => {
        const paint = matches[i++];
        return paint && changes[paint.color]
          ? sep + prop + replace(paint, changes, raw) + (priority || "")
          : all;
      });
    }, write);
  }
  for (const node of [root, ...root.querySelectorAll("[fill],[stroke],[stop-color],[style],style")]) {
    if (node.closest("clipPath, mask")) continue;
    for (const attr of ["fill", "stroke", "stop-color"]) {
      const raw = node.getAttribute(attr);
      const paint = raw && track(raw);
      if (paint) bind([paint.color], raw, changes => replace(paint, changes, raw), next => node.setAttribute(attr, next));
    }
    if (node.hasAttribute("style")) bindStyles(node.getAttribute("style"), next => node.setAttribute("style", next));
    if (node.localName === "style") bindStyles(node.textContent, next => { node.textContent = next; });
  }
  return {
    palette: [...counts].map(([color, count]) => ({ color, count })).sort((a, b) => b.count - a.count),
    apply(changes) {
      if (previous === changes) return;
      // Include removals (undo/reset). One CSS rule may depend on several colors.
      const updates = new Set();
      for (const key of new Set([...Object.keys(previous), ...Object.keys(changes)])) {
        if (previous[key] === changes[key]) continue;
        for (const update of bindings.get(key) || []) updates.add(update);
      }
      updates.forEach(update => update(changes));
      previous = changes;
    },
  };
}

function svgRoot(text) {
  const doc = new DOMParser().parseFromString(text, "image/svg+xml");
  if (doc.querySelector("parsererror") || doc.documentElement.localName !== "svg") {
    throw new Error("Invalid SVG");
  }
  return doc.documentElement;
}

export function serializeArtwork(source, changes) {
  const root = svgRoot(source);
  indexPaints(root).apply(changes);
  return new XMLSerializer().serializeToString(root);
}

export function readArtwork(source) {
  const root = svgRoot(source);
  const pixelLength = attr => Number(root.getAttribute(attr)?.trim().match(/^([\d.]+)(?:px)?$/i)?.[1]);
  const box = root.getAttribute("viewBox")?.trim().split(/[\s,]+/).map(Number);
  // Some providers map a square coordinate space onto a portrait output.
  // Keep their preserveAspectRatio and use the actual viewport for fitting.
  let width = pixelLength("width");
  let height = pixelLength("height");
  if (width > 0 && height > 0) {
    if (!box) root.setAttribute("viewBox", [0, 0, width, height].join(" "));
  } else {
    width = box?.[2];
    height = box?.[3];
  }
  const dimensions = width > 0 && height > 0 && Number.isFinite(width + height) ? { width, height } : null;
  const preview = DOMPurify.sanitize(new XMLSerializer().serializeToString(root), {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ["script", "foreignObject", "iframe", "object", "embed", "a"],
    RETURN_DOM_FRAGMENT: true,
  }).querySelector("svg");
  if (!preview) throw new Error("Invalid SVG");
  preview.style.setProperty("width", "100%", "important");
  preview.style.setProperty("height", "100%", "important");
  preview.style.display = "block";
  return { source, dimensions, preview, ...indexPaints(preview) };
}

export function currentPalette(palette, changes, locks = new Set()) {
  const groups = new Map();
  for (const item of palette) {
    const color = changes[item.color] || item.color;
    if (!groups.has(color)) groups.set(color, { color, count: 0, sources: [], editable: [], lockedUses: 0 });
    const group = groups.get(color);
    group.sources.push(item.color);
    if (locks.has(item.color)) group.lockedUses += item.count;
    else group.editable.push(item.color);
    group.count += item.count;
  }
  return [...groups.values()];
}

export function tint(color, from, to) {
  if (color === from || to === from) return color === from ? to : color;
  const target = hexToRgb(to);
  const base = getColorMetrics(from).l;
  const diff = getColorMetrics(color).l - base;
  const ratio = diff > 0 ? diff / (1 - base) : diff < 0 ? -diff / base : 0;
  return "#" + [target.r, target.g, target.b].map(value =>
    Math.round(value + ((diff > 0 ? 255 : 0) - value) * ratio).toString(16).padStart(2, "0")
  ).join("");
}

export function updateSources(result, item, next) {
  for (const source of item.editable) {
    if (source === next) delete result[source];
    else result[source] = next;
  }
}

export function recolor(changes, group, from, to, merge) {
  if (!from || !to || from === to || !group.length) return changes;
  const result = { ...changes };
  for (const item of group) {
    updateSources(result, item, merge ? to : tint(item.color, from, to));
  }
  return result;
}

export function similarShade(color, base, range) {
  if (color === base) return true;
  if (!range || colorDistance(color, base) > range) return false;
  const a = getColorMetrics(color), b = getColorMetrics(base);
  const neutral = metric => Math.max(metric.r, metric.g, metric.b) - Math.min(metric.r, metric.g, metric.b) <= 15;
  if (neutral(a) || neutral(b)) return neutral(a) && neutral(b);
  const hue = Math.abs(a.h - b.h);
  return Math.min(hue, 360 - hue) <= 32;
}

// This display-only map is never part of history or the saved SVG.
export function locatePaint(palette, changes, swatch) {
  if (!swatch) return changes;
  const actual = changes[swatch.sources[0]] || swatch.sources[0];
  const background = getColorMetrics(actual).l > .5 ? "#333333" : "#929591";
  const matches = new Set(swatch.sources);
  const preview = { ...changes };
  for (const item of palette) {
    if (!matches.has(item.color)) preview[item.color] = background;
  }
  return preview;
}
