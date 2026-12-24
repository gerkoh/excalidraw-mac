import { describe, expect, it } from "vitest";
import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import {
  insertFormula,
  insertGraph,
  mathImageAt,
  replaceCode,
  replaceFormula,
  replaceGraph,
} from "./formulaScene.js";

const rendered = (width, height) => ({ svg: `<svg width="${width}"/>`, width, height });
const view = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 800 };
const rectangle = convertToExcalidrawElements([
  { type: "rectangle", id: "box", x: 0, y: 0, width: 100, height: 100 },
])[0];

describe("insertFormula", () => {
  it("uses the scrolled and zoomed view's middle", () => {
    const zoomed = { ...view, scrollX: -500, scrollY: -100, zoom: { value: 2 } };
    const { element } = insertFormula([], zoomed, "x", rendered(100, 40), "#1e1e1e");
    // middle of the screen in the drawing: -scroll + size / 2 / zoom
    expect(element.x).toBe(500 + 250 - 50);
    expect(element.y).toBe(100 + 200 - 20);
  });
});

describe("isFormula / mathImageAt", () => {
  const { element: formula } = insertFormula([], view, "x", rendered(100, 40), "#1e1e1e");

  it("finds the formula under a point, the top one first", () => {
    const above = { ...formula, id: "above" };
    expect(mathImageAt([rectangle, formula], 460, 390)?.id).toBe(formula.id);
    expect(mathImageAt([formula, above], 460, 390)?.id).toBe("above");
    expect(mathImageAt([rectangle, formula], 10, 10)).toBe(null);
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

  it("refuses an id that isn't a formula", () => {
    expect(() =>
      replaceFormula([rectangle], "box", "x", { next: rendered(1, 1), previous: rendered(1, 1) }),
    ).toThrow(/formula/);
  });
});

describe("graphs", () => {
  const plot = { functions: [{ expression: "x^2" }], xRange: [-5, 5] };

  it("won't replace a formula with a graph or the other way round", () => {
    const { element: formula } = insertFormula([], view, "x", rendered(10, 10), "#1e1e1e");
    const { element: graph } = insertGraph([], view, plot, rendered(10, 10));
    const pair = { next: rendered(1, 1), previous: rendered(1, 1) };
    expect(() => replaceGraph([formula], formula.id, plot, pair)).toThrow(/not a graph/);
    expect(() => replaceFormula([graph], graph.id, "x", pair)).toThrow(/not a formula/);
  });
});

describe("code blocks", () => {
  const code = { source: "int main() {}", language: "cpp" };

  it("won't replace a formula with code", () => {
    const { element: formula } = insertFormula([], view, "x", rendered(10, 10), "#1e1e1e");
    const pair = { next: rendered(1, 1), previous: rendered(1, 1) };
    expect(() => replaceCode([formula], formula.id, code, pair)).toThrow(/not a code block/);
  });
});
