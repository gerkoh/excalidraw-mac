import { compileExpression } from "./expression.js";

// Graphs of y = f(x) as an SVG: light grid, the axes through 0, tick labels on the left and
// bottom, one curve per function, and a key when there is more than one.

export const PLOT_COLORS = ["#1971c2", "#e03131", "#2f9e44", "#f08c00", "#9c36b5"];
const SAMPLES = 400;
const MARGIN = { left: 44, right: 12, top: 12, bottom: 28 };
const INK = "#1e1e1e";
const GRID = "#dee2e6";
const LABEL = "#495057";

const round = (value) => Math.round(value * 100) / 100;
const escapeXml = (text) =>
  text.replace(/[<>&"]/g, (ch) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[ch]);

// Round tick values (steps of 1, 2 or 5 times a power of ten), about five across the range.
export const niceTicks = (min, max) => {
  const raw = (max - min) / 5;
  const power = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 5, 10].map((m) => m * power).find((candidate) => candidate >= raw * 0.99);
  const ticks = [];
  for (let value = Math.ceil(min / step) * step; value <= max + step * 1e-9; value += step) {
    ticks.push(Number(value.toPrecision(12)) || 0);
  }
  return ticks;
};

const formatTick = (value) => String(Number(value.toPrecision(6)));

// The y range to show when none is given: all the values, unless a few spikes (near an
// asymptote) would squash everything else, then the middle 90% of them.
const autoYRange = (values) => {
  const finite = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (finite.length === 0) return [-1, 1];
  const quantile = (q) => finite[Math.min(finite.length - 1, Math.floor(q * finite.length))];
  let [low, high] = [finite[0], finite[finite.length - 1]];
  const [q5, q95] = [quantile(0.05), quantile(0.95)];
  if (high - low > 20 * Math.max(q95 - q5, 1e-9)) [low, high] = [q5, q95];
  if (high - low < 1e-9) return [low - 1, high + 1];
  const pad = (high - low) * 0.08;
  return [low - pad, high + pad];
};

const checkRange = (range, name) => {
  if (!Array.isArray(range) || range.length !== 2 || !range.every(Number.isFinite)) {
    throw new Error(`The ${name} range must be two numbers, like [-5, 5].`);
  }
  if (range[1] <= range[0]) throw new Error(`The ${name} range must go from low to high.`);
};

// functions: [{ expression, color? }]; xRange [min, max]; yRange optional.
export const renderPlot = ({ functions, xRange, yRange, width = 480, height = 320 }) => {
  if (!Array.isArray(functions) || functions.length === 0) {
    throw new Error("Give at least one function to plot.");
  }
  checkRange(xRange, "x");
  if (yRange !== undefined) checkRange(yRange, "y");

  const curves = functions.map((fn, index) => {
    let evaluate;
    try {
      evaluate = compileExpression(fn.expression);
    } catch (error) {
      throw new Error(`Function ${index + 1} (${fn.expression}): ${error.message}`, {
        cause: error,
      });
    }
    const xs = Array.from(
      { length: SAMPLES + 1 },
      (_, i) => xRange[0] + ((xRange[1] - xRange[0]) * i) / SAMPLES,
    );
    return {
      expression: fn.expression.trim(),
      color: fn.color ?? PLOT_COLORS[index % PLOT_COLORS.length],
      points: xs.map((x) => [x, evaluate(x)]),
    };
  });
  const [yMin, yMax] =
    yRange ?? autoYRange(curves.flatMap((curve) => curve.points.map((p) => p[1])));

  const plotWidth = width - MARGIN.left - MARGIN.right;
  const plotHeight = height - MARGIN.top - MARGIN.bottom;
  const sx = (x) => round(MARGIN.left + ((x - xRange[0]) / (xRange[1] - xRange[0])) * plotWidth);
  const sy = (y) => round(MARGIN.top + ((yMax - y) / (yMax - yMin)) * plotHeight);
  const parts = [];

  const xTicks = niceTicks(xRange[0], xRange[1]);
  const yTicks = niceTicks(yMin, yMax);
  for (const x of xTicks) {
    parts.push(
      `<line x1="${sx(x)}" y1="${MARGIN.top}" x2="${sx(x)}" y2="${MARGIN.top + plotHeight}" stroke="${GRID}"/>`,
    );
    parts.push(
      `<text x="${sx(x)}" y="${height - 10}" text-anchor="middle" fill="${LABEL}">${formatTick(x)}</text>`,
    );
  }
  for (const y of yTicks) {
    parts.push(
      `<line x1="${MARGIN.left}" y1="${sy(y)}" x2="${MARGIN.left + plotWidth}" y2="${sy(y)}" stroke="${GRID}"/>`,
    );
    parts.push(
      `<text x="${MARGIN.left - 6}" y="${sy(y) + 4}" text-anchor="end" fill="${LABEL}">${formatTick(y)}</text>`,
    );
  }
  // the axes through 0, where 0 is in view
  if (yMin <= 0 && yMax >= 0) {
    parts.push(
      `<line class="axis" x1="${MARGIN.left}" y1="${sy(0)}" x2="${MARGIN.left + plotWidth}" y2="${sy(0)}" stroke="${INK}" stroke-width="1.5"/>`,
    );
  }
  if (xRange[0] <= 0 && xRange[1] >= 0) {
    parts.push(
      `<line class="axis" x1="${sx(0)}" y1="${MARGIN.top}" x2="${sx(0)}" y2="${MARGIN.top + plotHeight}" stroke="${INK}" stroke-width="1.5"/>`,
    );
  }

  // A new stroke where the function is undefined, or jumps by more than the whole view (an
  // asymptote such as 1/x at 0), so no line is drawn across the gap.
  const span = yMax - yMin;
  for (const curve of curves) {
    let d = "";
    let previous = null;
    for (const [x, y] of curve.points) {
      if (!Number.isFinite(y)) {
        previous = null;
        continue;
      }
      const clamped = Math.max(yMin - span, Math.min(yMax + span, y));
      const jump = previous !== null && Math.abs(y - previous) > span;
      d += `${previous === null || jump ? "M" : "L"}${sx(x)} ${sy(clamped)}`;
      previous = y;
    }
    parts.push(
      `<path class="curve" d="${d}" stroke="${curve.color}" fill="none" stroke-width="2" stroke-linejoin="round" clip-path="url(#plot-area)"/>`,
    );
  }

  if (curves.length > 1) {
    curves.forEach((curve, index) => {
      const y = MARGIN.top + 16 + index * 18;
      const x = MARGIN.left + 10;
      parts.push(
        `<line x1="${x}" y1="${y - 4}" x2="${x + 18}" y2="${y - 4}" stroke="${curve.color}" stroke-width="2"/>`,
      );
      parts.push(
        `<text x="${x + 24}" y="${y}" fill="${curve.color}">${escapeXml(`y = ${curve.expression}`)}</text>`,
      );
    });
  }

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}" font-family="Helvetica, Arial, sans-serif" font-size="12">` +
    `<defs><clipPath id="plot-area"><rect x="${MARGIN.left}" y="${MARGIN.top}" width="${plotWidth}" height="${plotHeight}"/></clipPath></defs>` +
    parts.join("") +
    `</svg>`;
  return { svg, width, height };
};
