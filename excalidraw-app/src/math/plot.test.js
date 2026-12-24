import { describe, expect, it } from "vitest";
import { cases } from "../../../test/cases.js";
import { fc, rule } from "../../../test/rules.js";
import { PLOT_COLORS, niceTicks, renderPlot } from "./plot.js";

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

describe("where things are drawn", () => {
  // a 480 x 320 picture keeps 44 px on the left for labels and 28 below: the graph itself is
  // 424 wide from x 44 and 280 tall from y 12
  const line = (functions, more = {}) =>
    renderPlot({ functions, xRange: [-5, 5], yRange: [-5, 5], ...more });
  const lines = (svg, stroke) =>
    [...svg.matchAll(/<line ([^>]*)\/>/g)]
      .map((match) =>
        Object.fromEntries([...match[1].matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]])),
      )
      .filter((each) => each.stroke === stroke);
  const labels = (svg, anchor) =>
    [
      ...svg.matchAll(
        new RegExp(`<text x="([^"]*)" y="([^"]*)" text-anchor="${anchor}"[^>]*>([^<]*)<`, "g"),
      ),
    ].map((m) => [Number(m[1]), Number(m[2]), m[3]]);

  it("runs y = x from the bottom left corner to the top right, through the middle", () => {
    const { svg } = line([{ expression: "x" }]);
    const [[, d, colour]] = paths(svg);
    expect(d.startsWith("M44 292L")).toBe(true);
    expect(d.endsWith("L468 12")).toBe(true);
    expect(d).toContain("L256 152");
    expect(colour).toBe(PLOT_COLORS[0]);
    // the curve is cut off at the edge of the graph
    expect(svg).toContain(
      '<clipPath id="plot-area"><rect x="44" y="12" width="424" height="280"/></clipPath>',
    );
    expect(svg).toContain('viewBox="0 0 480 320"');
  });

  it("draws the axes through 0, a grid line at every tick, and a label beside each", () => {
    const { svg } = line([{ expression: "x" }]);
    expect(lines(svg, "#1e1e1e")).toEqual([
      {
        class: "axis",
        x1: "44",
        y1: "152",
        x2: "468",
        y2: "152",
        stroke: "#1e1e1e",
        "stroke-width": "1.5",
      },
      {
        class: "axis",
        x1: "256",
        y1: "12",
        x2: "256",
        y2: "292",
        stroke: "#1e1e1e",
        "stroke-width": "1.5",
      },
    ]);
    const grid = lines(svg, "#dee2e6");
    // five up and down at x = -4, -2, 0, 2, 4, then five across
    expect(grid.slice(0, 5).map((each) => [each.x1, each.y1, each.x2, each.y2])).toEqual(
      [86.4, 171.2, 256, 340.8, 425.6].map((x) => [String(x), "12", String(x), "292"]),
    );
    expect(grid.slice(5).map((each) => [each.x1, each.y1, each.x2, each.y2])).toEqual(
      [264, 208, 152, 96, 40].map((y) => ["44", String(y), "468", String(y)]),
    );
    expect(labels(svg, "middle")).toEqual([
      [86.4, 310, "-4"],
      [171.2, 310, "-2"],
      [256, 310, "0"],
      [340.8, 310, "2"],
      [425.6, 310, "4"],
    ]);
    expect(labels(svg, "end")).toEqual([
      [38, 268, "-4"],
      [38, 212, "-2"],
      [38, 156, "0"],
      [38, 100, "2"],
      [38, 44, "4"],
    ]);
  });

  cases([
    { name: "0 is to the left of the view", xRange: [1, 5], yRange: [-1, 1], axes: 1 },
    { name: "0 is below the view", xRange: [-1, 1], yRange: [1, 5], axes: 1 },
    { name: "0 is in neither", xRange: [1, 5], yRange: [1, 5], axes: 0 },
    { name: "0 is on the edge of both", xRange: [0, 5], yRange: [-5, 0], axes: 2 },
  ])("draws only the axes that are in view when $name", ({ xRange, yRange, axes }) => {
    const { svg } = renderPlot({ functions: [{ expression: "x" }], xRange, yRange });
    expect(svg.split('class="axis"').length - 1).toBe(axes);
  });

  it("gives a key only when there is more than one curve, each in its own colour", () => {
    expect(line([{ expression: "x" }]).svg).not.toContain("y = ");
    const six = Array.from({ length: 6 }, (_, at) => ({ expression: ` x + ${at} ` }));
    const { svg } = line(six);
    const colours = paths(svg).map((path) => path[2]);
    // five colours, then round again
    expect(colours).toEqual([...PLOT_COLORS, PLOT_COLORS[0]]);
    const key = [...svg.matchAll(/<text x="78" y="(\d+)" fill="([^"]*)">([^<]*)</g)].map((m) => [
      Number(m[1]),
      m[2],
      m[3],
    ]);
    expect(key).toEqual(six.map((_, at) => [28 + at * 18, colours[at], `y = x + ${at}`]));
    expect(lines(svg, PLOT_COLORS[1])).toEqual([
      { x1: "54", y1: "42", x2: "72", y2: "42", stroke: PLOT_COLORS[1], "stroke-width": "2" },
    ]);
  });

  it("takes another size, and scales the graph into it", () => {
    const { svg, width, height } = line([{ expression: "x" }], { width: 244, height: 140 });
    expect([width, height]).toEqual([244, 140]);
    const [[, d]] = paths(svg);
    expect(d.startsWith("M44 112L")).toBe(true);
    expect(d.endsWith("L232 12")).toBe(true);
  });
});

describe("the range it picks for y", () => {
  const start = (expression, xRange) => {
    const [[, d]] = paths(renderPlot({ functions: [{ expression }], xRange }).svg);
    return d
      .match(/^M([\d.]+) ([\d.]+)/)
      .slice(1)
      .map(Number);
  };

  it("leaves a little room above and below the curve", () => {
    // x from 0 to 10 is shown from -0.8 to 10.8: its first point sits a little above the bottom
    expect(start("x", [0, 10])).toEqual([44, 272.69]);
  });

  it("shows a flat line in the middle, and from -1 to 1 when there is nothing to show", () => {
    expect(start("3", [0, 1])).toEqual([44, 152]);
    const { svg } = renderPlot({
      functions: [{ expression: "sqrt(0 - 1 - x^2)" }],
      xRange: [0, 1],
    });
    expect(svg).toContain(">-1<");
    expect(svg).toContain(">1<");
    expect(paths(svg)[0][1]).toBe("");
  });

  it("starts a curve where the function starts to be defined", () => {
    // sqrt(x) has nothing left of 0, which is the middle of -4 to 4
    expect(start("sqrt(x)", [-4, 4])[0]).toBe(256);
  });

  it("keeps a point far outside the view within reach, so its line still leaves the right way", () => {
    const { svg } = renderPlot({
      functions: [{ expression: "1000x" }],
      xRange: [-1, 1],
      yRange: [-1, 1],
    });
    const ys = [...paths(svg)[0][1].matchAll(/[ML][\d.-]+ ([\d.-]+)/g)].map((m) => Number(m[1]));
    // one view's height past either edge, no further: 12 - 280 and 292 + 280
    expect(Math.min(...ys)).toBe(-268);
    expect(Math.max(...ys)).toBe(572);
  });
});

describe("ticks for any range", () => {
  rule(
    "are round, evenly spaced, inside the range, and not too many",
    [
      fc.double({ min: -1e6, max: 1e6, noNaN: true }),
      fc.double({ min: 1e-3, max: 1e6, noNaN: true }),
    ],
    (min, width) => {
      const max = min + width;
      const ticks = niceTicks(min, max);
      expect(ticks.length).toBeGreaterThanOrEqual(2);
      expect(ticks.length).toBeLessThanOrEqual(11);
      const step = ticks[1] - ticks[0];
      const slack = step * 1e-6 + Math.abs(max) * 1e-9;
      expect(ticks[0]).toBeGreaterThanOrEqual(min - slack);
      expect(ticks.at(-1)).toBeLessThanOrEqual(max + slack);
      ticks
        .slice(1)
        .forEach((tick, at) =>
          expect(tick - ticks[at]).toBeCloseTo(step, 6 - Math.ceil(Math.log10(step))),
        );
      // 1, 2 or 5 times a power of ten
      const lead = step / 10 ** Math.floor(Math.log10(step) + 1e-9);
      expect([1, 2, 5, 10].some((round) => Math.abs(lead - round) < 1e-6)).toBe(true);
    },
  );
});

describe("what it refuses", () => {
  cases([
    {
      name: "no list of functions",
      given: { functions: "x", xRange: [0, 1] },
      error: /at least one/,
    },
    {
      name: "an x range that isn't two numbers",
      given: { xRange: [0] },
      error: /x range must be two numbers/,
    },
    {
      name: "an x range with something that isn't a number",
      given: { xRange: [0, "1"] },
      error: /x range must be two numbers/,
    },
    { name: "no x range", given: { xRange: undefined }, error: /x range must be two numbers/ },
    {
      name: "an x range that runs backwards",
      given: { xRange: [2, 1] },
      error: /x range must go from low to high/,
    },
    {
      name: "a y range that isn't two numbers",
      given: { xRange: [0, 1], yRange: [0, 1, 2] },
      error: /y range must be two numbers/,
    },
    {
      name: "a y range with no height",
      given: { xRange: [0, 1], yRange: [3, 3] },
      error: /y range must go from low to high/,
    },
  ])("$name", ({ given, error }) => {
    expect(() => renderPlot({ functions: [{ expression: "x" }], ...given })).toThrow(error);
  });
});
