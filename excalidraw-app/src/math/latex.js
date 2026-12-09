import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { mathjax } from "@mathjax/src/js/mathjax.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import { SVG } from "@mathjax/src/js/output/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import "@mathjax/src/js/input/tex/base/BaseConfiguration.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/js/svg.js";

// LaTeX formulas on the canvas: MathJax draws the formula as an SVG, which goes into the drawing
// as an image element that keeps its LaTeX in customData, so it can be edited later.

// Characters outside the font's core set (\mathbb, \mathcal, ...) live in files MathJax loads
// when a formula first needs them. Vite bundles each as its own chunk, so they load from the app
// itself, offline, and only when used.
const fontFiles = import.meta.glob(
  "../../../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js",
);
const fontFileByName = new Map(
  Object.entries(fontFiles).map(([path, load]) => [path.split("/").pop(), load]),
);
mathjax.asyncLoad = async (name) => {
  const load = fontFileByName.get(name.split("/").pop());
  if (!load) throw new Error(`MathJax asked for a file the app doesn't bundle: ${name}`);
  const loaded = await load();
  return loaded.default ?? loaded;
};

let mathState;
const mathDocument = () => {
  if (!mathState) {
    const adaptor = liteAdaptor();
    RegisterHTMLHandler(adaptor);
    const tex = new TeX({
      packages: ["base", "ams"],
      // throw, so the caller can show the reason instead of a red error box in the drawing
      formatError: (_jax, error) => {
        throw error;
      },
    });
    const svg = new SVG({ fontCache: "none", fontData: MathJaxNewcmFont });
    mathState = { adaptor, doc: mathjax.document("", { InputJax: tex, OutputJax: svg }) };
  }
  return mathState;
};

// Excalidraw's default text size, so a formula sits well next to normal labels.
const DEFAULT_FONT_SIZE = 20;
const round = (value) => Math.round(value * 100) / 100;

// Renders LaTeX to an SVG string sized in pixels, drawn in `color`.
export const renderLatex = async (
  latex,
  { color = "#1e1e1e", fontSize = DEFAULT_FONT_SIZE } = {},
) => {
  if (typeof latex !== "string" || latex.trim() === "") throw new Error("The formula is empty.");
  const { adaptor, doc } = mathDocument();
  let node;
  try {
    node = await doc.convertPromise(latex, { display: true });
  } catch (error) {
    throw new Error(`Can't read this LaTeX: ${error.message}`);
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

const toDataURL = (svg) => {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
};

// The file an image element shows: the rendered SVG, under a new id.
export const formulaFile = (svg) => ({
  id: `latex-${crypto.randomUUID()}`,
  mimeType: "image/svg+xml",
  dataURL: toDataURL(svg),
  created: Date.now(),
});

// The image element showing a rendered formula, and the file it shows. Add both to the scene.
// customData keeps the LaTeX and colour, so the formula can be edited and drawn again.
export const formulaElement = (latex, { svg, width, height }, { x, y, color = "#1e1e1e" }) => {
  const file = formulaFile(svg);
  const [element] = convertToExcalidrawElements([
    {
      type: "image",
      id: crypto.randomUUID(),
      x,
      y,
      width,
      height,
      fileId: file.id,
      status: "saved",
      customData: { latex, color },
    },
  ]);
  return { element, file };
};
