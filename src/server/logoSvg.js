import { SaxesParser } from "saxes";
import svgpath from "svgpath";

// Keep coordinates, subpaths, winding, curves and edit handles. Only shorten
// the notation of straight lines and redundant command separators.
function compactPath(value) {
  if (value.length > 500_000) return value;
  const path = svgpath(value);
  if (path.err) return value;
  path.iterate(([command, x, y], index, startX, startY) => {
    if (command === "L" && y === startY) return [["H", x]];
    if (command === "L" && x === startX) return [["V", y]];
    if (command === "l" && y === 0) return [["h", x]];
    if (command === "l" && x === 0) return [["v", y]];
  });
  const compact = path.toString();
  return compact.length < value.length && !/NaN|Infinity/.test(compact) ? compact : value;
}

function matchFill(value, palette) {
  const rgb = /^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/.exec(value);
  if (!rgb && !/^#[a-f\d]{6}$/i.test(value)) return value;
  const color = rgb ? (+rgb[1] << 16) | (+rgb[2] << 8) | +rgb[3] : parseInt(value.slice(1), 16);
  if (palette.has(color)) return value;
  let match;
  for (const candidate of palette) {
    if (candidate === 0xffffff) continue; // Never turn a pale mark into the background.
    if ([0, 8, 16].some(shift => Math.abs(((candidate >> shift) & 255) - ((color >> shift) & 255)) > 20)) continue;
    if (match !== undefined) return value; // Two plausible shades: keep both.
    match = candidate;
  }
  return match === undefined ? value : "#" + match.toString(16).padStart(6, "0");
}

export function optimizeLogoSvg(svg, palette) {
  // Never rebuild the XML. Patch literal attributes at parser offsets only.
  if (/<!DOCTYPE|<style\b|<animate|<script\b/i.test(svg)) return svg;
  const adjustFills = palette && !/<(?:linearGradient|radialGradient|mask|pattern|filter)\b/i.test(svg);
  const parser = new SaxesParser();
  let isPath = false;
  let cursor = 0;
  const parts = [];
  parser.on("opentagstart", node => { isPath = node.name === "path"; });
  parser.on("attribute", ({ name, value }) => {
    if (!isPath || !(name === "d" || (name === "fill" && adjustFills))) return;
    const end = parser.position - 1;
    const start = end - value.length;
    if (svg.slice(start, end) !== value) return;
    const replacement = name === "d" ? compactPath(value) : matchFill(value, palette);
    if (replacement === value) return;
    parts.push(svg.slice(cursor, start), replacement);
    cursor = end;
  });
  try {
    parser.write(svg).close();
  } catch {
    return svg;
  }
  parts.push(svg.slice(cursor));
  return parts.join("");
}
