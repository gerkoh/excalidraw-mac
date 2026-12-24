import { describe, expect, it, vi } from "vitest";
import { displaySize, imageNote, loadImage, storedSize } from "./imageInsert";

describe("storedSize", () => {
  it("keeps a picture that is small enough as it is", () => {
    expect(storedSize({ width: 3840, height: 2160 })).toEqual({ width: 3840, height: 2160 });
    expect(storedSize({ width: 20, height: 10 })).toEqual({ width: 20, height: 10 });
  });

  it("shrinks a larger one so its longer side is 3840, keeping its shape", () => {
    expect(storedSize({ width: 5120, height: 2880 })).toEqual({ width: 3840, height: 2160 });
    expect(storedSize({ width: 1000, height: 7680 })).toEqual({ width: 500, height: 3840 });
  });

  it("shrinks to the side the user set", () => {
    expect(storedSize({ width: 2880, height: 1800 }, 1440)).toEqual({ width: 1440, height: 900 });
    // a very long strip keeps at least a pixel
    expect(storedSize({ width: 1, height: 14400 }, 1440)).toEqual({ width: 1, height: 1440 });
  });
});

describe("displaySize", () => {
  it("is the picture's own size, shrunk to fit 720 by 720", () => {
    expect(displaySize({ width: 400, height: 300 })).toEqual({ width: 400, height: 300 });
    expect(displaySize({ width: 1440, height: 900 })).toEqual({ width: 720, height: 450 });
    expect(displaySize({ width: 450, height: 900 })).toEqual({ width: 360, height: 720 });
  });

  it("is as wide as asked, larger or smaller, keeping the picture's shape", () => {
    expect(displaySize({ width: 1440, height: 900 }, 960)).toEqual({ width: 960, height: 600 });
    expect(displaySize({ width: 400, height: 300 }, 800)).toEqual({ width: 800, height: 600 });
  });
});

describe("imageNote", () => {
  it("keeps only what was given", () => {
    expect(imageNote({ description: "Login page", source: "https://example.com" })).toEqual({
      description: "Login page",
      source: "https://example.com",
    });
    expect(imageNote({ description: "Login page" })).toEqual({ description: "Login page" });
    expect(imageNote({ description: "" })).toBeUndefined();
    expect(imageNote()).toBeUndefined();
  });
});

describe("loadImage", () => {
  it("refuses a type it doesn't take, or no data, before decoding anything", async () => {
    await expect(loadImage("AAAA", "image/svg+xml")).rejects.toThrow(/PNG, JPEG, GIF and WebP/);
    await expect(loadImage("", "image/png")).rejects.toThrow(/No image data/);
    await expect(loadImage("not base64!", "image/png")).rejects.toThrow(/could not be read/);
  });

  // a picture of the given size; redrawn, it weighs a byte for every 100 pixels
  const picture = (width, height) => ({
    decode: async () => ({ width, height }),
    redraw: vi.fn(
      async (_bitmap, size, type) =>
        new Blob([new Uint8Array((size.width * size.height) / 100)], { type }),
    ),
  });

  it("keeps a picture that is small enough byte for byte, under a hash of its bytes", async () => {
    const deps = picture(800, 600);
    const loaded = await loadImage("AAAA", "image/png", deps);
    expect(loaded).toMatchObject({ width: 800, height: 600 });
    expect(loaded.file).toMatchObject({
      mimeType: "image/png",
      dataURL: "data:image/png;base64,AAAA",
      // SHA-1 of three zero bytes
      id: "29e2dcfbb16f63bb0254df7585a15bb6fb5e927d",
    });
    expect(deps.redraw).not.toHaveBeenCalled();
  });

  it("redraws a larger one at the side the user set", async () => {
    const deps = picture(4000, 2000);
    const loaded = await loadImage("AAAA", "image/jpeg", { ...deps, maxSide: 2000 });
    expect(loaded).toMatchObject({ width: 2000, height: 1000 });
    expect(deps.redraw).toHaveBeenCalledTimes(1);
    expect(loaded.file.mimeType).toBe("image/jpeg");
    expect(loaded.file.dataURL).toMatch(/^data:image\/jpeg;base64,/);
  });

  it("goes on shrinking one that is still too heavy, and gives up only when it is tiny", async () => {
    const deps = picture(4000, 2000);
    // shrunk to 3840 x 1920 it weighs 73728 here; at 0.8 of each side 47185, then 30208
    const loaded = await loadImage("AAAA", "image/png", { ...deps, maxBytes: 40000 });
    expect(loaded).toMatchObject({ width: 2458, height: 1229 });
    expect(deps.redraw).toHaveBeenCalledTimes(3);
    expect(loaded.file.dataURL.length).toBeLessThan(40000 * 1.4);
    await expect(loadImage("AAAA", "image/png", { ...deps, maxBytes: 10 })).rejects.toThrow(
      /too detailed/,
    );
  });

  it("gives up after the steps shrinking can take, when a redraw never comes back lighter", async () => {
    const deps = picture(4000, 2000);
    // from 3840 wide, fourteen steps of a fifth off reach the smallest size
    await expect(loadImage("AAAA", "image/png", { ...deps, maxBytes: 10 })).rejects.toThrow(
      /too detailed/,
    );
    expect(deps.redraw.mock.calls.length).toBeLessThanOrEqual(15);
    expect(deps.redraw.mock.calls.length).toBeGreaterThanOrEqual(12);
    const sides = deps.redraw.mock.calls.map(([, size]) => size.width);
    expect(sides.at(-1)).toBeLessThanOrEqual(256);
    expect(sides.at(-2)).toBeGreaterThan(256);
  });
});
