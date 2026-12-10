import { describe, expect, it } from "vitest";
import { codeLanguage, renderCode, unfence } from "./codeBlock.js";

describe("renderCode", () => {
  it("draws C++ as a sized SVG with its keywords, strings and comments coloured", () => {
    const code = '#include <vector>\nint main() { // start\n  return "a<b";\n}';
    const { svg, width, height } = renderCode(code, { language: "cpp" });
    expect(svg.startsWith("<svg")).toBe(true);
    expect(svg).toContain(`width="${width}"`);
    expect(svg).toContain(`height="${height}"`);
    // one row per line
    expect(svg.match(/<text /g)).toHaveLength(4);
    expect(svg).toMatch(/<tspan fill="#cf222e">return<\/tspan>/); // keyword
    expect(svg).toMatch(/<tspan fill="#0a3069">&quot;a&lt;b&quot;<\/tspan>/); // string, escaped
    expect(svg).toMatch(/<tspan fill="#6e7781" font-style="italic">\/\/\u00a0start<\/tspan>/);
    // the parser accepts it as XML, so it shows as an image
    const doc = new window.DOMParser().parseFromString(svg, "image/svg+xml");
    expect(doc.querySelector("parsererror")).toBeNull();
  });

  it("colours Markdown headings, emphasis and inline code", () => {
    const { svg } = renderCode("# Title\nSome **bold** and `code`.", { language: "md" });
    expect(svg).toMatch(/<tspan fill="#0550ae" font-weight="bold">#\u00a0Title<\/tspan>/);
    expect(svg).toMatch(/font-weight="bold">\*\*bold\*\*<\/tspan>/);
    expect(svg).toMatch(/<tspan fill="#57606a">`code`<\/tspan>/);
  });

  it("colours Python keywords, strings, comments and decorators, keeping indentation", () => {
    const code =
      '@cache\ndef area(r: float) -> float:\n    # circle\n    return 3.14 * r ** 2  # "pi"';
    const { svg } = renderCode(code, { language: "py" });
    expect(svg.match(/<text /g)).toHaveLength(4);
    expect(svg).toMatch(/<tspan fill="#cf222e">def<\/tspan>/);
    expect(svg).toMatch(/<tspan fill="#8250df">area<\/tspan>/);
    expect(svg).toMatch(/<tspan fill="#0550ae">@cache<\/tspan>/);
    expect(svg).toMatch(/>\u00a0{4}<tspan fill="#cf222e">return<\/tspan>/);
    expect(svg).toMatch(/font-style="italic">#\u00a0circle<\/tspan>/);
  });

  it("sizes to the longest line and the line count, keeping indentation", () => {
    const short = renderCode("x", { language: "plaintext" });
    const wide = renderCode("x".repeat(60), { language: "plaintext" });
    const tall = renderCode("a\nb\nc\nd", { language: "plaintext" });
    expect(wide.width).toBeGreaterThan(short.width);
    expect(tall.height).toBeGreaterThan(short.height);
    const { svg } = renderCode("if (x)\n\treturn;", { language: "cpp" });
    // indentation survives as no-break spaces, which an SVG picture never collapses
    expect(svg).toContain(">\u00a0\u00a0\u00a0\u00a0<tspan");
  });

  it("draws bigger with a bigger font size", () => {
    const normal = renderCode("int x = 1;", { language: "cpp" });
    const big = renderCode("int x = 1;", { language: "cpp", fontSize: 32 });
    expect(big.width).toBeCloseTo(normal.width * 2, 0);
  });

  it("explains empty code and languages it doesn't know", () => {
    expect(() => renderCode("  \n ", { language: "cpp" })).toThrow(/empty/i);
    expect(() => renderCode("x", { language: "cobol" })).toThrow(/cobol.*cpp/);
  });
});

describe("codeLanguage", () => {
  it("reads common names and aliases", () => {
    expect(codeLanguage("C++")).toBe("cpp");
    expect(codeLanguage("hpp")).toBe("cpp");
    expect(codeLanguage("md")).toBe("markdown");
    expect(codeLanguage("sh")).toBe("bash");
    expect(codeLanguage("brainfuck")).toBeNull();
    expect(codeLanguage("")).toBeNull();
  });
});

describe("unfence", () => {
  it("takes the code and language out of a pasted Markdown fence", () => {
    expect(unfence("```cpp\nint a;\nint b;\n```\n")).toEqual({
      code: "int a;\nint b;",
      language: "cpp",
    });
    expect(unfence("~~~\nplain\n~~~")).toEqual({ code: "plain", language: null });
  });

  it("leaves other text as it is", () => {
    expect(unfence("int a; // ```")).toEqual({ code: "int a; // ```", language: null });
  });
});
