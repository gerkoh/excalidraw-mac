import { describe, expect, it } from "vitest";
import { niceTicks, renderPlot } from "./plot.js";

const paths = (svg) => [...svg.matchAll(/<path class="curve" d="([^"]*)" stroke="([^"]*)"/g)];
const segments = (d) => d.split("M").length - 1;

describe("niceTicks", () => {
  it("picks round steps", () => {
    expect(niceTicks(-5, 5)).toEqual([-4, -2, 0, 2, 4]);
    expect(niceTicks(0, 1)).toEqual([0, 0.2, 0.4, 0.6, 0.8, 1]);
    expect(niceTicks(0, 100)).toEqual([0, 20, 40, 60, 80, 100]);
  });
});

describe("renderPlot", () => {
  it("draws each function as a curve in its colour, with axes and tick labels", () => {
    const { svg, width, height } = renderPlot({
      functions: [{ expression: "x^2" }, { expression: "sin(x)", color: "#e03131" }],
      xRange: [-5, 5],
    });
    expect([width, height]).toEqual([480, 320]);
    expect(svg.startsWith("<svg")).toBe(true);
    const curves = paths(svg);
    expect(curves).toHaveLength(2);
    expect(curves[1][2]).toBe("#e03131");
    expect(curves[0][2]).not.toBe("#e03131");
    expect(svg).toContain('class="axis"');
    expect(svg).toContain(">-4<");
    expect(svg).toContain(">4<");
    // more than one function gets a key naming each
    expect(svg).toContain("y = sin(x)");
  });

  it("breaks the curve where the function jumps or isn't defined", () => {
    const [[, d]] = paths(renderPlot({ functions: [{ expression: "1/x" }], xRange: [-2, 2] }).svg);
    expect(segments(d)).toBeGreaterThanOrEqual(2);
    const [[, root]] = paths(
      renderPlot({ functions: [{ expression: "sqrt(x)" }], xRange: [-4, 4] }).svg,
    );
    expect(segments(root)).toBe(1);
  });

  it("keeps a spike from flattening the rest of the curve", () => {
    const { svg } = renderPlot({ functions: [{ expression: "1/x" }], xRange: [-2, 2] });
    // without trimming, labels would run to the thousands
    expect(svg).not.toMatch(/>\d{3,}</);
  });

  it("uses the y range it is given", () => {
    const { svg } = renderPlot({
      functions: [{ expression: "x" }, { expression: "2x" }],
      xRange: [0, 1],
      yRange: [-10, 10],
    });
    expect(svg).toContain(">-10<");
    expect(svg).toContain(">10<");
  });

  it("explains which function it can't read, and bad ranges", () => {
    expect(() =>
      renderPlot({ functions: [{ expression: "x" }, { expression: "foo(x)" }], xRange: [0, 1] }),
    ).toThrow(/Function 2.*foo/);
    expect(() => renderPlot({ functions: [], xRange: [0, 1] })).toThrow(/at least one/);
    expect(() => renderPlot({ functions: [{ expression: "x" }], xRange: [1, 1] })).toThrow(/range/);
  });
});
