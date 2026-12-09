import { describe, expect, it } from "vitest";
import { embedSceneInPng, readPngText } from "./pngScene.js";

// a valid 1x1 transparent PNG
const PNG_1X1 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const chunkTypes = (base64) => {
  const bytes = Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
  const types = [];
  for (let at = 8; at < bytes.length;) {
    const length = new DataView(bytes.buffer).getUint32(at);
    types.push(String.fromCharCode(...bytes.subarray(at + 4, at + 8)));
    at += 12 + length;
  }
  return types;
};

describe("embedSceneInPng", () => {
  const scene = JSON.stringify({
    type: "excalidraw",
    version: 2,
    elements: [{ text: "x ± y → z" }],
  });

  it("adds the drawing as Excalidraw's text chunk, before the end of the image", () => {
    const out = embedSceneInPng(PNG_1X1, scene);
    expect(chunkTypes(out)).toEqual(["IHDR", "IDAT", "tEXt", "IEND"]);
    const { keyword, text } = readPngText(out);
    expect(keyword).toBe("application/vnd.excalidraw+json");
    // PNG text is Latin-1, so other characters travel as JSON escapes and read back the same
    expect(JSON.parse(text)).toEqual(JSON.parse(scene));
    expect(/[^\n\x20-\x7e]/.test(text)).toBe(false);
  });

  it("keeps pretty-printed JSON (as Excalidraw's serializer writes it) readable", () => {
    const pretty = JSON.stringify(JSON.parse(scene), null, 2);
    const { text } = readPngText(embedSceneInPng(PNG_1X1, pretty));
    expect(JSON.parse(text)).toEqual(JSON.parse(scene));
  });

  it("writes a correct checksum, so image readers accept the chunk", () => {
    const out = embedSceneInPng(PNG_1X1, scene);
    expect(readPngText(out).crcOk).toBe(true);
  });

  it("refuses data that isn't a PNG", () => {
    expect(() => embedSceneInPng(btoa("not a png"), scene)).toThrow(/PNG/);
  });
});

describe("with Excalidraw's own loader", () => {
  it("opens the PNG as the drawing it holds", async () => {
    const { loadFromBlob } = await import("@excalidraw/excalidraw");
    const scene = JSON.stringify({
      type: "excalidraw",
      version: 2,
      source: "test",
      elements: [
        {
          id: "t1",
          type: "text",
          x: 0,
          y: 0,
          width: 50,
          height: 25,
          text: "x ± y",
          originalText: "x ± y",
          fontSize: 20,
          fontFamily: 5,
        },
      ],
      appState: {},
      files: {},
    });
    const png = Uint8Array.from(atob(embedSceneInPng(PNG_1X1, scene)), (ch) => ch.charCodeAt(0));
    const loaded = await loadFromBlob(new Blob([png], { type: "image/png" }), null, null);
    expect(loaded.elements.map((element) => element.text)).toEqual(["x ± y"]);
  });
});
