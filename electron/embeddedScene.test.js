import { describe, expect, it } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import path from "path";
import zlib from "zlib";

const require = createRequire(import.meta.url);
const { isImagePath, sceneFromImage } = require("./embeddedScene");

const fixture = (name) => fs.readFileSync(path.join(__dirname, "fixtures", name));
const types = (json) => JSON.parse(json).elements.map((element) => element.type);

// a PNG made of the signature, one tEXt chunk and IEND (enough for the reader)
const pngWithText = (keyword, text) => {
  const data = Buffer.concat([
    Buffer.from(keyword, "latin1"),
    Buffer.from([0]),
    Buffer.from(text, "latin1"),
  ]);
  const chunk = (type, body) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(body.length);
    return Buffer.concat([length, Buffer.from(type), body, Buffer.alloc(4)]);
  };
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("tEXt", data),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

describe("isImagePath", () => {
  it("knows the image types a drawing can be embedded in", () => {
    expect(isImagePath("/a/plan.excalidraw.png")).toBe(true);
    expect(isImagePath("/a/plan.SVG")).toBe(true);
    expect(isImagePath("/a/plan.excalidraw")).toBe(false);
    expect(isImagePath("/a/plan.jpg")).toBe(false);
  });
});

describe("sceneFromImage", () => {
  it("reads the drawing from a PNG exported by Excalidraw (compressed)", () => {
    expect(types(sceneFromImage("x.png", fixture("box-excalidraw-export.png")))).toEqual([
      "rectangle",
    ]);
  });

  it("reads the drawing from an SVG exported by Excalidraw", () => {
    expect(types(sceneFromImage("x.svg", fixture("box-excalidraw-export.svg")))).toEqual([
      "rectangle",
    ]);
  });

  it("reads plain scene JSON, as export_image writes into PNGs", () => {
    // export_image writes characters beyond ASCII as JSON escapes
    const scene = JSON.stringify({
      type: "excalidraw",
      elements: [{ type: "text", text: "x ± y" }],
    }).replace("±", "\\u00b1");
    const json = sceneFromImage("x.png", pngWithText("application/vnd.excalidraw+json", scene));
    expect(JSON.parse(json).elements[0].text).toBe("x ± y");
  });

  it("reads a compressed byte-string payload holding UTF-8 text", () => {
    const scene = JSON.stringify({ type: "excalidraw", elements: [{ type: "text", text: "→" }] });
    const payload = JSON.stringify({
      version: "1",
      encoding: "bstring",
      compressed: true,
      encoded: zlib.deflateSync(Buffer.from(scene, "utf8")).toString("latin1"),
    });
    const json = sceneFromImage("x.png", pngWithText("application/vnd.excalidraw+json", payload));
    expect(JSON.parse(json).elements[0].text).toBe("→");
  });

  it("returns null for images with no drawing inside, and for broken data", () => {
    expect(sceneFromImage("x.png", pngWithText("Comment", "hello"))).toBe(null);
    expect(sceneFromImage("x.svg", Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'))).toBe(
      null,
    );
    expect(sceneFromImage("x.png", Buffer.from("not a png"))).toBe(null);
    expect(
      sceneFromImage("x.png", pngWithText("application/vnd.excalidraw+json", "{not json")),
    ).toBe(null);
  });
});
