import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// Excalidraw's export is what cuts the fonts down: here it answers with rules naming the
// characters it was given, so what is asked of it and what is kept can be seen
const exportToSvg = vi.fn();
vi.mock("@excalidraw/excalidraw", () => ({
  FONT_FAMILY: { Excalifont: 5, "Comic Shanns": 8 },
  convertToExcalidrawElements: (skeletons) => skeletons,
  exportToSvg,
}));

const rulesFor = ({ elements }) => {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  const style = document.createElementNS("http://www.w3.org/2000/svg", "style");
  style.setAttribute("class", "style-fonts");
  style.textContent = `\n  @font-face{/* ${elements.map((each) => `${each.fontFamily}:${each.text}`).join(" ")} */}\n `;
  svg.append(style);
  return svg;
};

describe("tableFontCss", () => {
  let tableFontCss;
  beforeEach(async () => {
    // a fresh copy each time: it keeps what it made
    vi.resetModules();
    exportToSvg.mockReset();
    exportToSvg.mockImplementation(async (asked) => rulesFor(asked));
    ({ tableFontCss } = await import("./tableFonts.js"));
  });
  afterEach(() => vi.restoreAllMocks());

  it("asks for both of the drawing's fonts, each with the table's characters once", async () => {
    const css = await tableFontCss("b a\tb\n a c");
    // no spaces, no repeats, in one order whatever order they came in
    expect(css).toBe("@font-face{/* 5:abc 8:abc */}");
    const [asked] = exportToSvg.mock.calls[0];
    expect(asked.elements.map((each) => [each.type, each.fontFamily])).toEqual([
      ["text", 5],
      ["text", 8],
    ]);
    expect(asked.appState).toEqual({ exportBackground: false, exportEmbedScene: false });
    expect(asked.files).toBeNull();
  });

  it("asks for a letter when the table has no characters at all", async () => {
    expect(await tableFontCss(" \n ")).toBe("@font-face{/* 5:A 8:A */}");
  });

  it("makes the rules for a set of characters once, whatever order they come in", async () => {
    const first = await tableFontCss("u-305 Pro");
    expect(await tableFontCss("Pro u-305")).toBe(first);
    expect(await tableFontCss("5 0 3 - u o r P")).toBe(first);
    expect(exportToSvg).toHaveBeenCalledTimes(1);
    await tableFontCss("u-305 Pro!");
    expect(exportToSvg).toHaveBeenCalledTimes(2);
  });

  it("keeps the forty sets used last, and lets go of the one used longest ago", async () => {
    const set = (at) => `set${String.fromCodePoint(0x4e00 + at)}`;
    for (let at = 0; at < 40; at += 1) await tableFontCss(set(at));
    expect(exportToSvg).toHaveBeenCalledTimes(40);
    // the first is used again, so the second is now the one used longest ago
    await tableFontCss(set(0));
    expect(exportToSvg).toHaveBeenCalledTimes(40);
    await tableFontCss(set(40));
    await tableFontCss(set(0));
    expect(exportToSvg).toHaveBeenCalledTimes(41);
    await tableFontCss(set(1));
    expect(exportToSvg).toHaveBeenCalledTimes(42);
  });

  it("gives no rules when they can't be made, and tries again the next time", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    exportToSvg.mockRejectedValueOnce(new Error("no fonts"));
    expect(await tableFontCss("abc")).toBe("");
    expect(warn).toHaveBeenCalledTimes(1);
    expect(await tableFontCss("abc")).toBe("@font-face{/* 5:abc 8:abc */}");
    // an export with no font rules in it is the same: nothing, and nothing kept
    exportToSvg.mockResolvedValueOnce(
      document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    );
    expect(await tableFontCss("xyz")).toBe("");
    expect(await tableFontCss("xyz")).toBe("@font-face{/* 5:xyz 8:xyz */}");
  });
});
