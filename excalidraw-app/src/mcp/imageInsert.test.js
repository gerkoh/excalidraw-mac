import { describe, expect, it } from "vitest";
import { displaySize, imageNote, loadImage, storedSize } from "./imageInsert";

describe("storedSize", () => {
  it("keeps a picture that is small enough as it is", () => {
    expect(storedSize({ width: 1440, height: 900 })).toEqual({ width: 1440, height: 900 });
    expect(storedSize({ width: 20, height: 10 })).toEqual({ width: 20, height: 10 });
  });

  it("shrinks a larger one so its longer side is 1440, keeping its shape", () => {
    expect(storedSize({ width: 2880, height: 1800 })).toEqual({ width: 1440, height: 900 });
    expect(storedSize({ width: 1000, height: 4320 })).toEqual({ width: 333, height: 1440 });
    // a very long strip keeps at least a pixel
    expect(storedSize({ width: 1, height: 14400 })).toEqual({ width: 1, height: 1440 });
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
});
