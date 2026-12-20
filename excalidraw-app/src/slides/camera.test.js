import { describe, expect, it } from "vitest";
import {
  MAX_ZOOM,
  between,
  cameraFor,
  coverPath,
  panBy,
  scrollFor,
  within,
  zoomAt,
  zoomOf,
} from "./camera";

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

  describe("zooming into a slide", () => {
    const base = cameraFor({ x: 0, y: 0, width: 1600, height: 1000 }, view);
    // where a window pixel is in the drawing
    const under = (camera, pointer) => ({
      x: camera.x + ((pointer.x - view.width / 2) * camera.span) / view.width,
      y: camera.y + ((pointer.y - view.height / 2) * camera.span) / view.width,
    });

    it("keeps what is under the pointer under it", () => {
      const pointer = { x: 400, y: 300 };
      const zoomed = zoomAt(base, base, view, pointer, 2);
      expect(zoomOf(zoomed, base)).toBe(2);
      expect(under(zoomed, pointer)).toEqual(under(base, pointer));
      expect(zoomed.hole).toBe(base.hole);
    });

    it("goes no further out than the slide, and no further in than the limit", () => {
      expect(zoomAt(base, base, view, { x: 0, y: 0 }, 0.5)).toEqual(base);
      const far = zoomAt(base, base, view, { x: 800, y: 500 }, 1000);
      expect(zoomOf(far, base)).toBe(MAX_ZOOM);
    });

    it("moves by window pixels, and stops at the slide's edge", () => {
      const zoomed = zoomAt(base, base, view, { x: 800, y: 500 }, 2);
      const moved = panBy(zoomed, base, view, 100, -50);
      expect([moved.x - zoomed.x, moved.y - zoomed.y]).toEqual([50, -25]);
      const edge = panBy(zoomed, base, view, 1e6, 1e6);
      expect([edge.x, edge.y]).toEqual([1200, 750]);
      expect(within(base, base, view)).toEqual(base);
    });
  });
});
