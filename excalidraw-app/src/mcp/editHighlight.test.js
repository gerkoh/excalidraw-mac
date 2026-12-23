import { describe, expect, it } from "vitest";
import { canvasArea, highlightRects } from "./editHighlight";

const box = (id, extra = {}) => ({
  id,
  type: "rectangle",
  x: 100,
  y: 50,
  width: 200,
  height: 80,
  angle: 0,
  isDeleted: false,
  ...extra,
});

const view = { scrollX: 0, scrollY: 0, zoom: { value: 1 } };

describe("highlightRects", () => {
  it("places an outline just outside the element, at the current scroll and zoom", () => {
    const rects = highlightRects([box("a")], ["a"], {
      scrollX: 10,
      scrollY: -20,
      zoom: { value: 2 },
    });
    expect(rects).toEqual([{ id: "a", left: 214, top: 54, width: 412, height: 172 }]);
  });

  it("outlines a label's shape once, and skips deleted or missing elements", () => {
    const elements = [
      box("shape"),
      { ...box("label"), type: "text", containerId: "shape" },
      box("gone", { isDeleted: true }),
    ];
    const rects = highlightRects(elements, ["label", "shape", "gone", "nope"], view);
    expect(rects.map((rect) => rect.id)).toEqual(["shape"]);
  });

  it("leaves arrows attached to shapes to the shapes, but outlines a loose arrow", () => {
    const elements = [
      box("a"),
      box("link", { type: "arrow", startBinding: { elementId: "a" }, endBinding: null }),
      box("loose", {
        type: "arrow",
        points: [
          [0, 0],
          [200, 80],
        ],
        startBinding: null,
        endBinding: null,
      }),
    ];
    const rects = highlightRects(elements, ["a", "link", "loose"], view);
    expect(rects.map((rect) => rect.id)).toEqual(["a", "loose"]);
  });
});

describe("canvasArea", () => {
  // the tab bar is 40px tall; what holds the outlines starts under it
  const within = { left: 0, top: 40 };

  it("is the whole area when the canvas fills it", () => {
    const appState = { offsetLeft: 0, offsetTop: 40, width: 1512, height: 942 };
    expect(canvasArea(appState, within)).toEqual({ left: 0, top: 0, width: 1512, height: 942 });
  });

  it("starts beside the Slides panel when it is open", () => {
    const appState = { offsetLeft: 212, offsetTop: 40, width: 1300, height: 942 };
    expect(canvasArea(appState, within)).toEqual({ left: 212, top: 0, width: 1300, height: 942 });
  });
});
