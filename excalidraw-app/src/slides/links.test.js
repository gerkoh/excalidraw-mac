import { describe, expect, it } from "vitest";
import { linkAt, linkedId, linkedSlideId, linkToElement } from "./links";

const frame = (id) => ({ id, type: "frame", x: 0, y: 0, width: 400, height: 300 });
const box = (id, frameId, more = {}) => ({
  id,
  type: "rectangle",
  frameId,
  x: 10,
  y: 10,
  width: 100,
  height: 50,
  ...more,
});

describe("links between elements", () => {
  it("writes a link Excalidraw's own Link to object reads, and reads it back", () => {
    const link = linkToElement("b");
    expect(new URL(link).searchParams.get("element")).toBe("b");
    expect(new URL(link).host).toBe(window.location.host);
    expect(linkedId(link)).toBe("b");
    // a web link, or no link at all, points at nothing in the drawing
    expect(linkedId("https://example.com/?element=b")).toBeNull();
    expect(linkedId("not a url")).toBeNull();
  });

  it("shows the slide a target is on, or the target when it is a slide", () => {
    const elements = [
      frame("s1"),
      box("a", "s1"),
      box("loose", null),
      box("gone", "s1", { isDeleted: true }),
    ];
    expect(linkedSlideId(elements, "a")).toBe("s1");
    expect(linkedSlideId(elements, "s1")).toBe("s1");
    expect(linkedSlideId(elements, "loose")).toBeNull();
    expect(linkedSlideId(elements, "gone")).toBeNull();
    expect(linkedSlideId(elements, "nope")).toBeNull();
  });

  it("finds the link under a point of a slide, a label standing for its shape", () => {
    const elements = [
      frame("s1"),
      frame("s2"),
      box("target", "s2"),
      box("a", "s1", { link: linkToElement("target") }),
      {
        id: "a-label",
        type: "text",
        containerId: "a",
        frameId: "s1",
        x: 30,
        y: 25,
        width: 40,
        height: 20,
      },
      box("web", "s1", { x: 200, link: "https://example.com" }),
      box("stale", "s1", { y: 200, link: linkToElement("deleted") }),
    ];
    expect(linkAt(elements, "s1", { x: 40, y: 30 })).toBe("target");
    expect(linkAt(elements, "s1", { x: 15, y: 15 })).toBe("target");
    // a web link, a link to something that is gone, and empty space go nowhere
    expect(linkAt(elements, "s1", { x: 250, y: 30 })).toBeNull();
    expect(linkAt(elements, "s1", { x: 40, y: 220 })).toBeNull();
    expect(linkAt(elements, "s1", { x: 390, y: 290 })).toBeNull();
    expect(linkAt(elements, "s2", { x: 40, y: 30 })).toBeNull();
  });
});
