import { FONT_FAMILY, convertToExcalidrawElements, exportToSvg } from "@excalidraw/excalidraw";

// A table picture is an SVG, and an SVG shown as a picture can't reach the app's font files:
// without its own copy of the fonts it would be drawn in a system font. Excalidraw already
// cuts its fonts down to the characters a drawing uses when it exports an SVG, so the rules
// are taken from an export of a line of text holding the table's characters.

// @font-face rules (fonts as data: URLs) for the hand-drawn and code fonts, holding the
// characters of `text`. "" when they can't be made: the table is then drawn in a fallback font.
//
// Cutting the fonts down takes tens of milliseconds, and tables mostly share their characters
// (digits, a few letters), as does one table redrawn while it is edited: the rules for a set
// of characters are kept and used again.
const KEPT = 40;
const kept = new Map();

export const tableFontCss = async (text) => {
  const characters = [...new Set(text.replace(/\s/g, ""))].sort().join("") || "A";
  if (kept.has(characters)) {
    // used again: it becomes the newest, so the least used is the one let go
    const css = kept.get(characters);
    kept.delete(characters);
    kept.set(characters, css);
    return css;
  }
  const css = await cutFonts(characters);
  if (css) {
    kept.set(characters, css);
    if (kept.size > KEPT) kept.delete(kept.keys().next().value);
  }
  return css;
};

const cutFonts = async (characters) => {
  try {
    const elements = convertToExcalidrawElements([
      { type: "text", x: 0, y: 0, text: characters, fontFamily: FONT_FAMILY.Excalifont },
      { type: "text", x: 0, y: 60, text: characters, fontFamily: FONT_FAMILY["Comic Shanns"] },
    ]);
    const svg = await exportToSvg({
      elements,
      appState: { exportBackground: false, exportEmbedScene: false },
      files: null,
    });
    return svg.querySelector("style.style-fonts")?.textContent?.trim() ?? "";
  } catch (err) {
    console.warn("[table] Could not embed the drawing fonts:", err);
    return "";
  }
};
