import { describe, expect, it } from "vitest";
import { highlightRects } from "./editHighlight";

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
