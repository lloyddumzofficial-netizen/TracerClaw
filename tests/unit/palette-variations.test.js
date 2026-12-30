import { describe, expect, it } from "vitest";
import { currentPalette, locatePaint, similarShade, recolor } from "@/components/workspace/PalettePreviewModal.utils";
import { PRESETS, previewVariation, startVariation } from "@/components/workspace/paletteVariations";

const [ink, shadow, light, gold, white] = ["#205096", "#163569", "#4580c1", "#f9c451", "#ffffff"];
const art = { palette: [ink, shadow, light, gold, white].map((color, i) => ({ color, count: 50 - i })) };

function draft(locks = new Set(), baseline = {}) {
  const group = currentPalette(art.palette, baseline, locks).slice(0, 3);
  return startVariation(art, baseline, locks, group);
}

describe("Palette Studio", () => {
  it.each(PRESETS.map((p, i) => [p.name, i]))("%s only affects selected sources unless entire artwork is requested", (_, preset) => {
    const selected = { ...draft(new Set([white])), preset };
    const { changes } = previewVariation(selected);
    expect(changes[ink]).toBe(PRESETS[preset].colors[0]);
    expect(changes[gold]).toBeUndefined();
    expect(changes[white]).toBeUndefined();
    const all = previewVariation({ ...selected, entire: true });
    expect(all.changes[gold]).toBeTruthy();
    expect(all.changes[white]).toBeUndefined();
    expect(previewVariation(selected).changes).toEqual(changes);
    expect(selected.baseline).toEqual({});
  });

  it("assigns three exact HEX values, including swaps, from an immutable manual draft", () => {
    const baseline = Object.freeze({ [ink]: "#001122" });
    const team = [{ color: "#001122", input: gold }, { color: gold, input: "#001122" }, { color: light, input: "fff" }];
    const result = previewVariation({ ...draft(new Set([white]), baseline), custom: true, entire: true, team });
    expect(result.changes).toMatchObject({ [ink]: gold, [gold]: "#001122", [light]: white });
    expect(result.changes[white]).toBeUndefined();
    expect(result.changes[shadow]).toBeTruthy();
  });

  it("keeps relative lights and darks and does not group unrelated near-neutral paints", () => {
    const { changes } = previewVariation({ ...draft(), custom: true, team: [{ color: ink, input: "#808080" }] });
    expect(changes[shadow] < changes[ink]).toBe(true);
    expect(changes[light] > changes[ink]).toBe(true);
    expect(similarShade("#555555", "#665050", 75)).toBe(false);
    expect(similarShade("#525252", "#555555", 10)).toBe(true);
  });

  it("protects locked sources when two swatches share a rendered color", () => {
    const base = { [gold]: ink };
    const state = draft(new Set([ink]), base);
    const first = state.palette[0];
    expect(first.editable).toEqual([gold]);
    expect(first.lockedUses).toBe(50);
    expect(recolor(base, [first], ink, white, true)).toEqual({ [gold]: white });
    expect(previewVariation({ ...state, entire: true }).changes[ink]).toBeUndefined();
    expect(locatePaint(art.palette, base, first)).not.toBe(base);
    expect(base).toEqual({ [gold]: ink });
  });

  it.each([true, false])("retains the preview as each team slot is added (entire = %s)", entire => {
    const team = [ink, shadow, light].map((color, i) => ({ color, input: [gold, white, "#255699"][i] }));
    const preview = rows => previewVariation({ ...draft(), entire, custom: true, team: rows });
    for (let i = 1; i <= 3; i++) {
      const rows = team.slice(0, i);
      const result = preview(rows);
      expect(result.incomplete).toBe(false);
      for (const row of rows) expect(result.changes[row.color]).toBe(row.input);
      if (i < 3) {
        const adding = preview([...rows, { color: team[i].color, input: "" }]);
        expect(adding.incomplete).toBe(true);
        expect(adding.changes).toEqual(result.changes);
      }
    }
  });

  it("rejects duplicate, invalid and out-of-scope assignments, and handles all locked", () => {
    const primary = { color: ink, input: "#227744" };
    for (const other of [primary, { color: shadow, input: "nope" }, { color: white, input: "#999" }]) {
      expect(previewVariation({ ...draft(), custom: true, team: [primary, other] }).count).toBe(0);
    }
    expect(previewVariation({ ...draft(new Set(art.palette.map(item => item.color))), entire: true }).count).toBe(0);
  });
});
