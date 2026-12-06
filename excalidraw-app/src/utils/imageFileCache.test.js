import { describe, it, expect } from "vitest";
import { createImageFileCache } from "./imageFileCache";

const file = (id, dataURL = `data:image/png;base64,${id}`) => ({
  id,
  mimeType: "image/png",
  dataURL,
  created: 1,
});
const image = (fileId, extra = {}) => ({ id: `el-${fileId}`, type: "image", fileId, ...extra });

describe("createImageFileCache", () => {
  it("finds nothing missing while Excalidraw still holds every file", () => {
    const cache = createImageFileCache();
    const files = { f1: file("f1") };
    cache.remember(files);
    expect(cache.findMissing([image("f1")], files)).toEqual([]);
  });

  // dropping a .excalidraw file (or a PNG/SVG with an embedded scene) replaces Excalidraw's
  // files; undoing that drop brings back the old image elements, but not their data
  it("returns the remembered data for a live image whose file Excalidraw no longer has", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1") });
    expect(cache.findMissing([image("f1")], {})).toEqual([file("f1")]);
  });

  it("ignores deleted elements, non-images, images without a fileId and unknown ids", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1") });
    const elements = [
      image("f1", { isDeleted: true }),
      { id: "r", type: "rectangle" },
      image(null),
      image("never-seen"),
    ];
    expect(cache.findMissing(elements, {})).toEqual([]);
  });

  it("returns each missing file once when several elements share it", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1") });
    const copy = { ...image("f1"), id: "copy" };
    expect(cache.findMissing([image("f1"), copy], {})).toEqual([file("f1")]);
  });

  it("does not remember entries without data", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: { id: "f1", mimeType: "image/png" }, f2: null });
    expect(cache.findMissing([image("f1"), image("f2")], {})).toEqual([]);
  });

  it("keeps the latest data for an id", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1", "data:old") });
    cache.remember({ f1: file("f1", "data:new") });
    expect(cache.findMissing([image("f1")], {})[0].dataURL).toBe("data:new");
  });

  it("withMissing adds the remembered files to what Excalidraw has, without changing it", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1") });
    const current = { f2: file("f2") };
    const merged = cache.withMissing([image("f1"), image("f2")], current);
    expect(merged).toEqual({ f1: file("f1"), f2: file("f2") });
    expect(current).toEqual({ f2: file("f2") });
    // nothing missing: the same object back, no copy
    expect(cache.withMissing([image("f2")], current)).toBe(current);
  });

  it("forgets everything on clear", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: file("f1") });
    cache.clear();
    expect(cache.findMissing([image("f1")], {})).toEqual([]);
  });
});
