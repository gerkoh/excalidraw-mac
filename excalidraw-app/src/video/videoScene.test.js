import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";
import { insertVideo, isVideo, relinkVideo, videoPath } from "./videoScene";

const view = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1000, height: 600 };
const link = "file:///Users/me/takes/take%201.mov";

describe("insertVideo", () => {
  it("adds a video as an embed that links to the file, selected, in the middle of the view", () => {
    const { elements, element, selectedElementIds } = insertVideo(
      [{ id: "old" }],
      view,
      { link, relativePath: "takes/take 1.mov", description: "First run" },
      { width: 640, height: 360 },
    );
    expect(elements).toEqual([{ id: "old" }, element]);
    expect(element).toMatchObject({
      type: "embeddable",
      link,
      x: 180,
      y: 120,
      width: 640,
      height: 360,
      customData: { video: { relativePath: "takes/take 1.mov", description: "First run" } },
    });
    // a whole element: without these Excalidraw never draws it
    expect(element).toMatchObject({ angle: 0, isDeleted: false, opacity: 100, frameId: null });
    expect(element.version).toBeGreaterThan(0);
    expect(selectedElementIds).toEqual({ [element.id]: true });
    expect(isVideo(element)).toBe(true);
    expect(videoPath(element)).toBe("/Users/me/takes/take 1.mov");
  });

  it("goes where it is told, and keeps nothing it wasn't given", () => {
    const { element } = insertVideo([], view, { link }, { width: 100, height: 50 }, { x: 7 });
    expect(element).toMatchObject({ x: 7, y: 275 });
    expect(element.customData).toBeUndefined();
  });
});

describe("isVideo", () => {
  it("is only a live embed that links to a video file", () => {
    const { element } = insertVideo([], view, { link }, { width: 100, height: 50 });
    expect(isVideo({ ...element, isDeleted: true })).toBe(false);
    expect(isVideo({ ...element, link: "https://youtube.com/watch?v=1" })).toBe(false);
    expect(isVideo({ ...element, type: "rectangle" })).toBe(false);
    expect(isVideo(undefined)).toBe(false);
  });
});

describe("relinkVideo", () => {
  const scene = () => {
    const { elements, element } = insertVideo(
      [],
      view,
      { link, relativePath: "takes/take 1.mov", description: "First run" },
      { width: 100, height: 50 },
    );
    return { elements, id: element.id };
  };

  it("points the video at its file's new place, keeping what it shows", () => {
    const { elements, id } = scene();
    const [moved] = relinkVideo(elements, id, { link: "file:///Volumes/x/a.mov" });
    expect(moved.link).toBe("file:///Volumes/x/a.mov");
    // no longer beside the drawing
    expect(moved.customData).toEqual({ video: { description: "First run" } });
    // a new element, which is how Excalidraw sees the change
    expect(moved).not.toBe(elements[0]);
    expect(moved.id).toBe(id);
  });

  it("changes nothing when the video already says where it is, or isn't a video", () => {
    const { elements, id } = scene();
    expect(relinkVideo(elements, id, { link, relativePath: "takes/take 1.mov" })).toBeNull();
    expect(relinkVideo(elements, "other", { link })).toBeNull();
  });
});
