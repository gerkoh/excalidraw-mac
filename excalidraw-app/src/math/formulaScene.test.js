import { describe, expect, it } from "vitest";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { formulaAt, insertFormula, isFormula, replaceFormula } from "./formulaScene.js";

const rendered = (width, height) => ({ svg: `<svg width="${width}"/>`, width, height });
const view = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 800 };
const rectangle = convertToExcalidrawElements([
  { type: "rectangle", id: "box", x: 0, y: 0, width: 100, height: 100 },
])[0];

describe("insertFormula", () => {
  it("puts the formula in the middle of the view, selected, and keeps its LaTeX and colour", () => {
    const result = insertFormula([rectangle], view, "x^2", rendered(100, 40), "#e03131");
    const formula = result.element;
    expect(formula.x).toBe(450);
    expect(formula.y).toBe(380);
    expect(formula.customData).toEqual({ latex: "x^2", color: "#e03131" });
    expect(result.elements).toEqual([rectangle, formula]);
    expect(result.selectedElementIds).toEqual({ [formula.id]: true });
    expect(result.file.id).toBe(formula.fileId);
  });

  it("uses the scrolled and zoomed view's middle", () => {
    const zoomed = { ...view, scrollX: -500, scrollY: -100, zoom: { value: 2 } };
    const { element } = insertFormula([], zoomed, "x", rendered(100, 40), "#1e1e1e");
    // middle of the screen in the drawing: -scroll + size / 2 / zoom
    expect(element.x).toBe(500 + 250 - 50);
    expect(element.y).toBe(100 + 200 - 20);
  });
});

describe("isFormula / formulaAt", () => {
  const { element: formula } = insertFormula([], view, "x", rendered(100, 40), "#1e1e1e");

  it("tells formulas from other elements", () => {
    expect(isFormula(formula)).toBe(true);
    expect(isFormula(rectangle)).toBe(false);
    expect(isFormula({ ...formula, isDeleted: true })).toBe(false);
  });

  it("finds the formula under a point, the top one first", () => {
    const above = { ...formula, id: "above" };
    expect(formulaAt([rectangle, formula], 460, 390)?.id).toBe(formula.id);
    expect(formulaAt([formula, above], 460, 390)?.id).toBe("above");
    expect(formulaAt([rectangle, formula], 10, 10)).toBe(null);
  });
});

describe("replaceFormula", () => {
  const { element: formula } = insertFormula([], view, "x", rendered(100, 40), "#1e1e1e");

  it("swaps in the new formula at the same top-left corner", () => {
    const result = replaceFormula([rectangle, formula], formula.id, "x + y", {
      next: rendered(160, 40),
      previous: rendered(100, 40),
    });
    const updated = result.elements[1];
    expect(updated.id).toBe(formula.id);
    expect([updated.x, updated.y]).toEqual([formula.x, formula.y]);
    expect([updated.width, updated.height]).toEqual([160, 40]);
    expect(updated.customData).toEqual({ latex: "x + y", color: "#1e1e1e" });
    expect(updated.fileId).toBe(result.file.id);
    expect(updated.fileId).not.toBe(formula.fileId);
    expect(result.elements[0]).toBe(rectangle);
  });

  it("keeps the size the user scaled the formula to", () => {
    const doubled = { ...formula, width: 200, height: 80 };
    const result = replaceFormula([doubled], formula.id, "x + y", {
      next: rendered(160, 40),
      previous: rendered(100, 40),
    });
    expect([result.elements[0].width, result.elements[0].height]).toEqual([320, 80]);
  });

  it("refuses an id that isn't a formula", () => {
    expect(() =>
      replaceFormula([rectangle], "box", "x", { next: rendered(1, 1), previous: rendered(1, 1) }),
    ).toThrow(/formula/);
  });
});
