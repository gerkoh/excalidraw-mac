import { mathImageElement } from "./mathImage.js";

// LaTeX formulas on the canvas: MathJax draws the formula as an SVG, which goes into the drawing
// as an image element that keeps its LaTeX in customData, so it can be edited later.

// MathJax loads on the first formula (see mathjaxEngine.js). A failed load is retried next time.
let engine;
const loadEngine = () =>
  (engine ??= import("./mathjaxEngine.js").catch((error) => {
    engine = undefined;
    throw error;
  }));

// Excalidraw's default text size, so a formula sits well next to normal labels.
const DEFAULT_FONT_SIZE = 20;
const round = (value) => Math.round(value * 100) / 100;

// Renders LaTeX to an SVG string sized in pixels, drawn in `color`.
export const renderLatex = async (
  latex,
  { color = "#1e1e1e", fontSize = DEFAULT_FONT_SIZE } = {},
) => {
  if (typeof latex !== "string" || latex.trim() === "") throw new Error("The formula is empty.");
  const { adaptor, doc } = (await loadEngine()).mathDocument();
  let node;
  try {
    node = await doc.convertPromise(latex, { display: true });
  } catch (error) {
    throw new Error(`Can't read this LaTeX: ${error.message}`, { cause: error });
  }
  const svgNode = adaptor.tags(node, "svg")[0];
  // MathJax sizes in ex; one ex is half the font size
  const exToPx = (value) => round(parseFloat(value) * (fontSize / 2));
  const width = exToPx(adaptor.getAttribute(svgNode, "width"));
  const height = exToPx(adaptor.getAttribute(svgNode, "height"));
  adaptor.setAttribute(svgNode, "width", String(width));
  adaptor.setAttribute(svgNode, "height", String(height));
  for (const name of ["style", "role", "focusable", "aria-hidden"]) {
    adaptor.removeAttribute(svgNode, name);
  }
  const svg = adaptor.serializeXML(svgNode).replaceAll("currentColor", color);
  return { svg, width, height };
};

// The image element showing a rendered formula, and the file it shows. Add both to the scene.
// customData keeps the LaTeX and colour, so the formula can be edited and drawn again.
export const formulaElement = (latex, rendered, { x, y, color = "#1e1e1e" }) =>
  mathImageElement({ latex, color }, rendered, { x, y });
