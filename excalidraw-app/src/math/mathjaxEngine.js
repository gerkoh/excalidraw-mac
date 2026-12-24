import { mathjax } from "@mathjax/src/js/mathjax.js";
import { TeX } from "@mathjax/src/js/input/tex.js";
import { SVG } from "@mathjax/src/js/output/svg.js";
import { liteAdaptor } from "@mathjax/src/js/adaptors/liteAdaptor.js";
import { RegisterHTMLHandler } from "@mathjax/src/js/handlers/html.js";
import "@mathjax/src/js/input/tex/base/BaseConfiguration.js";
import "@mathjax/src/js/input/tex/ams/AmsConfiguration.js";
import { MathJaxNewcmFont } from "@mathjax/mathjax-newcm-font/js/svg.js";

// MathJax and its font are over half the app's startup code, yet only formulas use them.
// latex.js loads this module the first time a formula is drawn, so launch never pays for it.

// Characters outside the font's core set (\mathbb, \mathcal, ...) live in files MathJax loads
// when a formula first needs them. Vite bundles each as its own chunk, so they load from the app
// itself, offline, and only when used.
// (Vite reads this pattern as it is written, before the code runs: the tool that measures the
// tests must not rewrite it, or the file no longer builds.)
// Stryker disable all
const fontFiles = import.meta.glob(
  "../../../node_modules/@mathjax/mathjax-newcm-font/mjs/svg/dynamic/*.js",
);
// Stryker restore all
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
export const mathDocument = () => {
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
