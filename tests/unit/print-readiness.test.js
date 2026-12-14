import { describe, expect, it } from "vitest";
import { inspectPrintSize } from "@/lib/printReadiness";

describe("print readiness", () => {
  const image = { width: 2400, height: 3600 };

  it("gives a maximum print size without assuming an actual print size", () => {
    expect(inspectPrintSize(image, "", "", "in", "300")).toMatchObject({
      maxWidth: 8, maxHeight: 12, ppi: null, meetsTarget: false,
    });
  });

  it("derives the missing dimension from either axis and respects the shop's PPI", () => {
    expect(inspectPrintSize(image, "16", "", "in", "150")).toMatchObject({
      autoHeight: 24, ppi: 150, meetsTarget: true, mismatch: false,
    });
    const cm = inspectPrintSize(image, "", "30.48", "cm", "300");
    expect(cm.autoWidth).toBeCloseTo(20.32);
    expect(cm.ppi).toBeCloseTo(300);
    expect(cm.meetsTarget).toBe(true);
  });

  it("checks the lower resolution when the print area would distort the image", () => {
    expect(inspectPrintSize(image, "10", "12", "in", "300")).toMatchObject({
      ppi: 240, mismatch: true, meetsTarget: false, autoHeight: 15,
    });
    expect(inspectPrintSize(image, "8", "12.01", "in", "300")).toMatchObject({
      mismatch: false, meetsTarget: false,
    });
  });

  it("rejects invalid sizes and targets", () => {
    for (const [width, height, target] of [["0", "", "300"], ["", "-1", "300"], ["8", "12", ""], ["8", "12", "0"], ["8", "12", "1.5"]]) {
      expect(inspectPrintSize(image, width, height, "in", target)).toBeNull();
    }
  });
});
