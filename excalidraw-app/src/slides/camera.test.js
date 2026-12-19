import { describe, expect, it } from "vitest";
import { between, cameraFor, coverPath, scrollFor } from "./camera";

const view = { width: 1600, height: 1000 };

describe("camera", () => {
  it("fits a wide slide exactly to the width, centred", () => {
    const camera = cameraFor({ x: 100, y: 50, width: 800, height: 450 }, view);
    expect(scrollFor(camera, view)).toEqual({ scrollX: -100, scrollY: -25, zoom: { value: 2 } });
    expect(coverPath(camera, view)).toContain("0px 50px, 1600px 50px, 1600px 950px, 0px 950px");
  });

  it("fits a tall slide to the height", () => {
    const camera = cameraFor({ x: 0, y: 0, width: 100, height: 500 }, view);
    expect(scrollFor(camera, view).zoom.value).toBe(2);
    expect(coverPath(camera, view)).toContain("700px 0px, 900px 0px");
  });

  it("starts and ends a glide exactly on the two slides", () => {
    const from = cameraFor({ x: 0, y: 0, width: 800, height: 450 }, view);
    const to = cameraFor({ x: 2000, y: 900, width: 400, height: 400 }, view);
    expect(between(from, to, 0)).toEqual(from);
    expect(between(from, to, 1)).toEqual(to);
  });
});
