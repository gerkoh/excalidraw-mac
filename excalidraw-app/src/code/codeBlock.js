import hljs from "highlight.js/lib/core";
import cpp from "highlight.js/lib/languages/cpp";
import c from "highlight.js/lib/languages/c";
import markdown from "highlight.js/lib/languages/markdown";
import python from "highlight.js/lib/languages/python";
import javascript from "highlight.js/lib/languages/javascript";
import typescript from "highlight.js/lib/languages/typescript";
import bash from "highlight.js/lib/languages/bash";
import json from "highlight.js/lib/languages/json";
import yaml from "highlight.js/lib/languages/yaml";
import sql from "highlight.js/lib/languages/sql";
import plaintext from "highlight.js/lib/languages/plaintext";

// Code blocks on the canvas: highlight.js colours the code, which is drawn as an SVG and goes
// into the drawing as an image element that keeps its source and language in customData, so it
// can be edited later (as formulas do).

// The languages offered, in menu order. ids are highlight.js names.
export const CODE_LANGUAGES = [
  { id: "cpp", label: "C++", grammar: cpp },
  { id: "python", label: "Python", grammar: python },
  { id: "markdown", label: "Markdown", grammar: markdown },
  { id: "c", label: "C", grammar: c },
  { id: "javascript", label: "JavaScript", grammar: javascript },
  { id: "typescript", label: "TypeScript", grammar: typescript },
  { id: "bash", label: "Shell", grammar: bash },
  { id: "json", label: "JSON", grammar: json },
  { id: "yaml", label: "YAML", grammar: yaml },
  { id: "sql", label: "SQL", grammar: sql },
  { id: "plaintext", label: "Plain text", grammar: plaintext },
];
for (const { id, grammar } of CODE_LANGUAGES) hljs.registerLanguage(id, grammar);

// The language id for a name or alias ("c++", "md", "sh"), or null if it isn't offered.
export const codeLanguage = (name) => {
  if (typeof name !== "string" || name.trim() === "") return null;
  const found = hljs.getLanguage(name.trim().toLowerCase());
  if (!found) return null;
  return CODE_LANGUAGES.find(({ id }) => hljs.getLanguage(id) === found)?.id ?? null;
};

// A fenced block as pasted from Markdown (```cpp … ```): its code and language. Anything
// else comes back as it is, with no language.
export const unfence = (text) => {
  const match = /^\s*(```+|~~~+)[ \t]*([\w+#.-]*)[^\n]*\n([\s\S]*?)\n?\1\s*$/.exec(text);
  if (!match) return { code: text, language: null };
  return { code: match[3], language: codeLanguage(match[2]) };
};

// GitHub's light theme. On a dark canvas Excalidraw turns SVG pictures dark, as it does text.
const THEME = {
  background: "#f6f8fa",
  border: "#d0d7de",
  text: "#1f2328",
};
const TOKEN_STYLES = {
  keyword: { fill: "#cf222e" },
  doctag: { fill: "#cf222e" },
  "template-tag": { fill: "#cf222e" },
  "template-variable": { fill: "#cf222e" },
  type: { fill: "#cf222e" },
  title: { fill: "#8250df" },
  attr: { fill: "#0550ae" },
  attribute: { fill: "#0550ae" },
  literal: { fill: "#0550ae" },
  meta: { fill: "#0550ae" },
  number: { fill: "#0550ae" },
  operator: { fill: "#0550ae" },
  variable: { fill: "#0550ae" },
  "selector-attr": { fill: "#0550ae" },
  "selector-class": { fill: "#0550ae" },
  "selector-id": { fill: "#0550ae" },
  string: { fill: "#0a3069" },
  regexp: { fill: "#0a3069" },
  link: { fill: "#0a3069" },
  built_in: { fill: "#953800" },
  symbol: { fill: "#953800" },
  bullet: { fill: "#953800" },
  comment: { fill: "#6e7781", italic: true },
  code: { fill: "#57606a" },
  formula: { fill: "#57606a" },
  name: { fill: "#116329" },
  quote: { fill: "#116329" },
  "selector-tag": { fill: "#116329" },
  "selector-pseudo": { fill: "#116329" },
  addition: { fill: "#116329" },
  deletion: { fill: "#82071e" },
  section: { fill: "#0550ae", bold: true },
  strong: { bold: true },
  emphasis: { italic: true },
};

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', "#x27": "'", "#39": "'" };
const decode = (text) => text.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, name) => ENTITIES[name]);
const escapeXml = (text) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
// Spaces as no-break spaces: Chromium drops leading spaces in an SVG picture even with
// xml:space="preserve", which would lose indentation. In a monospace font they are as wide.
const keepSpaces = (text) => text.replaceAll(" ", "\u00a0");

// highlight.js's HTML (only <span class="hljs-…"> and escaped text) as lines of styled runs:
// [[{ text, fill?, bold?, italic? }]]. Nested spans inherit what they don't set.
const toLines = (html) => {
  const lines = [[]];
  const stack = [{}];
  for (const [, open, close, text] of html.matchAll(/<span class="([^"]*)">|(<\/span>)|([^<]+)/g)) {
    if (open !== undefined) {
      const scope = /hljs-([\w-]+)/.exec(open)?.[1];
      stack.push({ ...stack.at(-1), ...TOKEN_STYLES[scope] });
    } else if (close !== undefined) {
      if (stack.length > 1) stack.pop();
    } else {
      decode(text)
        .split("\n")
        .forEach((part, index) => {
          if (index > 0) lines.push([]);
          if (part !== "") lines.at(-1).push({ text: part, ...stack.at(-1) });
        });
    }
  }
  return lines;
};

const FONT_FAMILY = "Menlo, 'SF Mono', Monaco, Consolas, 'Liberation Mono', monospace";

// The code exactly as typed, as lines of coloured runs ([[{ text, fill?, bold?, italic? }]]):
// what the code editor paints behind its field, in the colours the block is drawn in.
export const highlightCode = (code, language = "plaintext") =>
  toLines(
    hljs.highlight(code, { language: codeLanguage(language) ?? "plaintext", ignoreIllegals: true })
      .value,
  );
// the panel a block is drawn on, for the editor to match
export const CODE_THEME = { ...THEME, fontFamily: FONT_FAMILY };
// Menlo's advance width per em; every character in a monospace font is this wide
const CHAR_WIDTH_EM = 0.602;
const LINE_HEIGHT_EM = 1.5;
const TAB = "    ";
const DEFAULT_FONT_SIZE = 16;
const round = (value) => Math.round(value * 100) / 100;

// Renders code to an SVG string sized in pixels: a rounded light panel with the coloured code.
export const renderCode = (code, { language = "plaintext", fontSize = DEFAULT_FONT_SIZE } = {}) => {
  if (typeof code !== "string" || code.trim() === "") throw new Error("The code is empty.");
  const id = codeLanguage(language);
  if (!id) {
    const offered = CODE_LANGUAGES.map((entry) => entry.id).join(", ");
    throw new Error(`"${language}" isn't a language code blocks know. Use one of: ${offered}.`);
  }
  // tabs as spaces, so columns line up; blank lines at the ends dropped
  const source = code
    .replaceAll("\t", TAB)
    .replace(/^\s*\n/, "")
    .trimEnd();
  const lines = toLines(hljs.highlight(source, { language: id, ignoreIllegals: true }).value);

  const charWidth = fontSize * CHAR_WIDTH_EM;
  const lineHeight = fontSize * LINE_HEIGHT_EM;
  const padX = fontSize;
  const padY = fontSize * 0.75;
  const columns = Math.max(...lines.map((runs) => runs.reduce((n, r) => n + r.text.length, 0)));
  const width = round(Math.max(columns, 8) * charWidth + padX * 2);
  const height = round(lines.length * lineHeight + padY * 2);

  const rows = lines.map((runs, index) => {
    // the baseline sits a little below the middle of the line
    const y = round(padY + index * lineHeight + lineHeight / 2 + fontSize * 0.35);
    const spans = runs
      .map(({ text, fill, bold, italic }) => {
        const attrs = [
          fill && `fill="${fill}"`,
          bold && 'font-weight="bold"',
          italic && 'font-style="italic"',
        ].filter(Boolean);
        const body = keepSpaces(escapeXml(text));
        return attrs.length ? `<tspan ${attrs.join(" ")}>${body}</tspan>` : body;
      })
      .join("");
    return `<text x="${padX}" y="${y}">${spans}</text>`;
  });

  const radius = round(fontSize * 0.5);
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect x="0.5" y="0.5" width="${round(width - 1)}" height="${round(height - 1)}" rx="${radius}" fill="${THEME.background}" stroke="${THEME.border}"/>` +
    `<g font-family="${FONT_FAMILY}" font-size="${fontSize}" fill="${THEME.text}">` +
    rows.join("") +
    `</g></svg>`;
  return { svg, width, height };
};
