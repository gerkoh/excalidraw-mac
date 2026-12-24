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
  it("does not remember entries without data", () => {
    const cache = createImageFileCache();
    cache.remember({ f1: { id: "f1", mimeType: "image/png" }, f2: null });
    expect(cache.findMissing([image("f1"), image("f2")], {})).toEqual([]);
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
