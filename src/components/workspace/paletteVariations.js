import { colorDistance, currentPalette, expandHex, tint, updateSources } from "./PalettePreviewModal.utils";

// Artwork colors only. Primary ink, contrast, highlight.
export const PRESETS = [
  { name: "Midnight Gold", colors: ["#192235", "#e3b756", "#fff3d9"] },
  { name: "Royal Blue", colors: ["#1956bd", "#8accff", "#f2f6ff"] },
  { name: "Crimson", colors: ["#b41935", "#211724", "#ffdfcc"] },
  { name: "Emerald", colors: ["#08735c", "#112f33", "#f1c66c"] },
  { name: "Sunset", colors: ["#eb6330", "#8d225e", "#ffc86d"] },
];

export function startVariation(art, baseline, locks, group, primary) {
  const palette = currentPalette(art.palette, baseline, locks);
  const picked = new Set(group.flatMap(item => item.editable).map(source => baseline[source] || source));
  return {
    palette, baseline, picked, entire: false, preset: 0, custom: false,
    team: [{ color: picked.has(primary) ? primary : picked.values().next().value || "", input: "" }],
  };
}

// Favor frequent, distant inks so a run of similar shades stays together.
function presetAssignments(eligible, preset) {
  const anchors = [];
  for (const input of preset.colors) {
    let best;
    let score = -1;
    for (const item of eligible) {
      const distance = anchors.length
        ? Math.min(...anchors.map(anchor => colorDistance(item.color, anchor.color)))
        : 255;
      if (distance < 85) continue;
      const weight = distance * Math.log2(2 + item.count - item.lockedUses);
      if (weight > score) {
        best = item;
        score = weight;
      }
    }
    if (!best) break;
    anchors.push({ color: best.color, input });
  }
  return anchors;
}

export function previewVariation(draft) {
  const { baseline, palette, picked, entire, custom, team, preset } = draft;
  const eligible = palette.filter(item => item.editable.length && (entire || picked.has(item.color)));
  const result = { eligible, changes: baseline, count: 0 };
  if (!eligible.length) return result;
  // Adding a blank team slot should not flash the artwork back to its
  // baseline. Keep previewing completed assignments until the slot is filled.
  const anchors = custom ? team.filter(row => row.input) : presetAssignments(eligible, PRESETS[preset]);
  result.incomplete = custom && anchors.length !== team.length;
  if (!anchors.length) return result;
  const used = new Set();
  for (const { color, input } of anchors) {
    if (!eligible.some(item => item.color === color) || used.has(color) || !expandHex(input)) return result;
    used.add(color);
  }
  const changes = { ...baseline };
  for (const item of eligible) {
    const distance = anchor => colorDistance(item.color, anchor.color);
    const closest = anchors.reduce((a, b) => distance(a) <= distance(b) ? a : b);
    const next = tint(item.color, closest.color, expandHex(closest.input));
    if (next === item.color) continue;
    result.count++;
    updateSources(changes, item, next);
  }
  if (result.count) result.changes = changes;
  return result;
}
