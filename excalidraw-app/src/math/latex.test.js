import { describe, expect, it } from "vitest";
import { formulaElement, renderLatex } from "./latex.js";

const svgOf = (dataURL) => atob(dataURL.split(",")[1]);

describe("renderLatex", () => {
  it("renders a formula to a sized SVG in the given colour", async () => {
    const { svg, width, height } = await renderLatex("E = mc^2", { color: "#e03131" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(width).toBeGreaterThan(50);
    expect(height).toBeGreaterThan(10);
    expect(svg).toContain(`width="${width}"`);
    // the colour is written in, so the picture doesn't depend on the page it is shown in
    expect(svg).toContain("#e03131");
    expect(svg).not.toContain("currentColor");
  });

  it("explains LaTeX it can't read instead of drawing an error box", async () => {
    await expect(renderLatex("\\frac{1}{")).rejects.toThrow(/LaTeX/);
    await expect(renderLatex("\\notacommand x")).rejects.toThrow(/notacommand/);
    await expect(renderLatex("   ")).rejects.toThrow(/empty/i);
  });
});

describe("formulaElement", () => {
  it("makes an image element that keeps its LaTeX, and the file it shows", async () => {
    const rendered = await renderLatex("a^2 + b^2 = c^2");
    const { element, file } = formulaElement("a^2 + b^2 = c^2", rendered, {
      x: 10,
      y: 20,
      color: "#e03131",
    });

    expect(element.type).toBe("image");
    expect(element.x).toBe(10);
    expect(element.y).toBe(20);
    expect(element.width).toBe(rendered.width);
    expect(element.height).toBe(rendered.height);
    expect(element.fileId).toBe(file.id);
    expect(element.status).toBe("saved");
    expect(element.customData).toEqual({ latex: "a^2 + b^2 = c^2", color: "#e03131" });

    expect(file.mimeType).toBe("image/svg+xml");
    expect(svgOf(file.dataURL)).toBe(rendered.svg);
  });
});
