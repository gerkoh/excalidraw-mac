import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";
import {
  addSectionTitle,
  addSlide,
  deleteSlide,
  deleteSlides,
  groupIntoSection,
  pickSlides,
  setSlidesSkipped,
  carryKey,
  carryToNextSlide,
  duplicateSlide,
  joinSection,
  moveSlide,
  playableSlides,
  renameSection,
  renameSlide,
  sectionsOf,
  selectedSlideId,
  setSectionSkipped,
  setSlideSection,
  setSlideSkipped,
  slidesOf,
  startIndex,
  startSection,
  withRoomForData,
} from "./slideModel";

const frame = (id, x, y, extra = {}) => ({
  id,
  type: "frame",
  x,
  y,
  width: 100,
  height: 60,
  angle: 0,
  name: null,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  ...extra,
});
const box = (id, extra = {}) => ({ ...frame(id, 0, 0), type: "rectangle", ...extra });
const ids = (elements) => slidesOf(elements).map((slide) => slide.id);
const appState = { width: 1000, height: 800, scrollX: 0, scrollY: 0, zoom: { value: 1 } };

describe("slide order", () => {
  it("reads rows left to right, even when a row isn't lined up", () => {
    const elements = [
      frame("d", 0, 200),
      frame("b", 150, 12),
      frame("c", 300, -8),
      frame("a", 0, 0),
    ];
    expect(ids(elements)).toEqual(["a", "b", "c", "d"]);
  });

  it("keeps the saved order when frames move, with new frames at the end", () => {
    const moved = moveSlide([frame("a", 0, 0), frame("b", 150, 0), frame("c", 300, 0)], "c", 0);
    expect(ids(moved)).toEqual(["c", "a", "b"]);
    expect(ids([frame("new", -500, -500), ...moved])).toEqual(["c", "a", "b", "new"]);
  });

  it("puts a copied frame right after its original", () => {
    const moved = moveSlide([frame("a", 0, 0), frame("b", 150, 0)], "b", 0);
    const copy = { ...moved.find((e) => e.id === "b"), id: "b2", x: 160, y: 10 };
    expect(ids([...moved, copy])).toEqual(["b", "b2", "a"]);
  });

  it("changes nothing when a slide is dropped where it was", () => {
    const elements = [frame("a", 0, 0), frame("b", 150, 0)];
    expect(moveSlide(elements, "a", 0)).toBe(elements);
    expect(moveSlide(elements, "a", -1)).toBe(elements);
  });

  it("ignores broken order data, and keeps other custom data", () => {
    const elements = [
      frame("a", 0, 0, { customData: { slide: { order: "first" }, mine: 1 } }),
      frame("b", 150, 0, { customData: { slide: null } }),
    ];
    expect(ids(elements)).toEqual(["a", "b"]);
    const moved = moveSlide(elements, "b", 0);
    expect(moved.find((e) => e.id === "a").customData.mine).toBe(1);
  });

  it("makes room for slide data without touching frames that have some", () => {
    const has = frame("a", 0, 0, { customData: { mine: 1 } });
    const [a, b] = withRoomForData([has, frame("b", 150, 0)]);
    expect(a).toBe(has);
    expect(b.customData).toEqual({});
    const ready = [a, b];
    expect(withRoomForData(ready)).toBe(ready);
  });

  it("ignores deleted frames", () => {
    expect(ids([frame("a", 0, 0, { isDeleted: true })])).toEqual([]);
  });
});

describe("skipping", () => {
  it("leaves a never-ordered slide in its place", () => {
    const elements = [frame("a", 0, 0), frame("b", 150, 0)];
    const skipped = setSlideSkipped(elements, "b", true);
    expect(ids(skipped)).toEqual(["a", "b"]);
    expect(playableSlides(skipped).map((s) => s.id)).toEqual(["a"]);
  });

  it("starts at the chosen slide, or the next one that plays", () => {
    const elements = setSlideSkipped(
      [frame("a", 0, 0), frame("b", 150, 0), frame("c", 300, 0)],
      "b",
      true,
    );
    expect(startIndex(elements, "c")).toBe(1);
    expect(startIndex(elements, "b")).toBe(1);
    expect(startIndex(elements, null)).toBe(0);
    expect(startIndex(setSlideSkipped(elements, "c", true), "c")).toBe(0);
  });

  it("doesn't play a frame with no size", () => {
    expect(playableSlides([frame("a", 0, 0, { width: 0 })])).toEqual([]);
  });
});

describe("selectedSlideId", () => {
  const elements = [frame("a", 0, 0), box("in", { frameId: "a" }), box("out")];
  it("finds the slide a selection is in", () => {
    expect(selectedSlideId(elements, { a: true })).toBe("a");
    expect(selectedSlideId(elements, { in: true })).toBe("a");
  });
  it("finds none for a selection outside slides, or across them", () => {
    expect(selectedSlideId(elements, {})).toBe(null);
    expect(selectedSlideId(elements, { in: true, out: true })).toBe(null);
  });
});

describe("addSlide", () => {
  it("makes a 16:9 slide in the middle of an empty canvas", () => {
    const { elements, id } = addSlide([], appState);
    const [slide] = slidesOf(elements);
    expect(slide).toMatchObject({ id, x: 20, y: 130, width: 960, height: 540 });
  });

  it("goes last, the size of the last slide, clear of what is already there", () => {
    const blocker = box("blocker", { x: 130, y: 0, width: 400, height: 60 });
    const { elements, id } = addSlide([frame("a", 0, 0), blocker], appState);
    const added = slidesOf(elements).at(-1);
    expect(added).toMatchObject({ id, x: 540, y: 0, width: 100, height: 60 });
  });
});

describe("addSlide after a slide, and around a selection", () => {
  it("goes right after the given slide in the deck", () => {
    const { elements, id } = addSlide([frame("a", 0, 0), frame("b", 150, 0)], appState, "a");
    expect(ids(elements)).toEqual(["a", id, "b"]);
  });

  it("goes around the selected elements and their labels, leaving framed ones alone", () => {
    const scene = [
      frame("a", 5000, 0),
      box("framed", { frameId: "a", x: 5000 }),
      box("one", { x: 100, y: 100, width: 400, height: 200 }),
      box("label", { type: "text", containerId: "one", x: 200, y: 150, width: 50, height: 20 }),
    ];
    const selected = { ...appState, selectedElementIds: { one: true, framed: true } };
    const { elements, id } = addSlide(scene, selected);
    const of = (name) => elements.find((e) => e.id === name);
    expect(of(id)).toMatchObject({ x: 80, y: 80, width: 440, height: 240 });
    expect([of("one").frameId, of("label").frameId, of("framed").frameId]).toEqual([id, id, "a"]);
  });
});

describe("carryToNextSlide", () => {
  const scene = [
    frame("a", 0, 0),
    frame("b", 500, 200),
    box("in", { frameId: "a", x: 10, y: 20, boundElements: [{ id: "label", type: "text" }] }),
    box("label", { type: "text", containerId: "in", frameId: "a", x: 15, y: 25 }),
    box("other", { frameId: "a" }),
    box("last", { frameId: "b" }),
  ];

  it("copies the selection to the same place on the next slide, carried over", () => {
    const { elements, ids, slideId } = carryToNextSlide(scene, ["in"]);
    expect(slideId).toBe("b");
    const copies = elements.filter((element) => ids.includes(element.id));
    // the label comes with its shape
    expect(copies.map((copy) => copy.type)).toEqual(["rectangle", "text"]);
    const [shape, label] = copies;
    expect(shape).toMatchObject({ x: 510, y: 220, frameId: "b" });
    expect(label).toMatchObject({ x: 515, y: 225, frameId: "b", containerId: shape.id });
    expect(shape.boundElements).toEqual([{ id: label.id, type: "text" }]);
    expect(carryKey(shape)).toBe("in");
    // a copy of a copy is still the first one's
    const again = carryToNextSlide([...elements, frame("c", 900, 200)], [shape.id]);
    expect(again.slideId).toBe("c");
    expect(carryKey(again.elements.find((element) => element.id === again.ids[0]))).toBe("in");
    expect(elements.slice(0, scene.length)).toEqual(scene);
  });

  it("does nothing from the last slide, from two slides at once, or with nothing chosen", () => {
    for (const ids of [["last"], ["in", "last"], [], ["a"]]) {
      expect(carryToNextSlide(scene, ids)).toEqual({ elements: scene, ids: [], slideId: null });
    }
  });
});

describe("duplicateSlide", () => {
  it("copies the slide into free space, next in the deck, linked only to itself", () => {
    const scene = [
      frame("a", 0, 0),
      frame("b", 110, 0),
      box("in", {
        frameId: "a",
        groupIds: ["g"],
        boundElements: [
          { id: "label", type: "text" },
          { id: "arrow", type: "arrow" },
        ],
      }),
      box("label", { type: "text", containerId: "in", frameId: "a", groupIds: ["g"] }),
      box("arrow", {
        type: "arrow",
        points: [
          [0, 0],
          [50, 40],
        ],
        frameId: "a",
        startBinding: { elementId: "in" },
        endBinding: { elementId: "outside" },
      }),
      box("outside", { x: 900 }),
    ];
    const { elements, id } = duplicateSlide(scene, "a", appState);
    expect(ids(elements)).toEqual(["a", id, "b"]);
    const copies = elements.slice(scene.length);
    expect(new Set(elements.map((e) => e.id)).size).toBe(elements.length);
    const [slide, shape, label, arrow] = copies;
    expect(slide).toMatchObject({ id, x: 220, y: 0 });
    expect(shape).toMatchObject({ x: 220, frameId: id });
    expect(shape.boundElements.map((bound) => bound.id)).toEqual([label.id, arrow.id]);
    expect(label).toMatchObject({ containerId: shape.id, groupIds: shape.groupIds });
    expect(shape.groupIds).not.toEqual(["g"]);
    expect(arrow).toMatchObject({ startBinding: { elementId: shape.id }, endBinding: null });
  });
});

describe("renameSlide and deleteSlide", () => {
  it("trims the name, and clears an empty one", () => {
    const named = renameSlide([frame("a", 0, 0)], "a", "  Intro ");
    expect(slidesOf(named)[0].name).toBe("Intro");
    expect(renameSlide(named, "a", " ")[0].name).toBe(null);
  });

  it("deletes the slide with its contents and labels, and releases arrows from outside", () => {
    const elements = [
      frame("a", 0, 0),
      box("in", { frameId: "a" }),
      box("label", { type: "text", containerId: "in" }),
      box("out"),
      box("arrow", {
        type: "arrow",
        startBinding: { elementId: "out" },
        endBinding: { elementId: "in" },
      }),
    ];
    const after = deleteSlide(elements, "a");
    expect(after.filter((e) => e.isDeleted).map((e) => e.id)).toEqual(["a", "in", "label"]);
    expect(after.find((e) => e.id === "arrow")).toMatchObject({
      startBinding: { elementId: "out" },
      endBinding: null,
    });
  });
});

describe("sections", () => {
  const deck = () => [frame("a", 0, 0), frame("b", 200, 0), frame("c", 400, 0), frame("d", 600, 0)];
  const sections = (elements) =>
    sectionsOf(slidesOf(elements)).map(({ name, ids: members }) => [name, members]);

  it("are runs of neighbouring slides with the same name", () => {
    const named = setSlideSection(setSlideSection(deck(), ["a", "b"], "Intro"), ["d"], "Intro");
    expect(sections(named)).toEqual([
      ["Intro", ["a", "b"]],
      ["Intro", ["d"]],
    ]);
    expect(sections(setSlideSection(named, ["a", "b", "d"], " "))).toEqual([]);
  });

  it("start at a slide, taking the slides after it that were with it", () => {
    const intro = startSection(deck(), "a", "Intro");
    expect(sections(intro)).toEqual([["Intro", ["a", "b", "c", "d"]]]);
    expect(sections(startSection(intro, "c", "Detail"))).toEqual([
      ["Intro", ["a", "b"]],
      ["Detail", ["c", "d"]],
    ]);
  });

  it("take in a slide moved into them, and a slide added after one of theirs", () => {
    const named = startSection(startSection(deck(), "a", "Intro"), "c", "Detail");
    const moved = joinSection(moveSlide(named, "d", 1), "d");
    expect(sections(moved)).toEqual([
      ["Intro", ["a", "d", "b"]],
      ["Detail", ["c"]],
    ]);
    const first = joinSection(moveSlide(named, "d", 0), "d");
    expect(sections(first)[0]).toEqual(["Intro", ["d", "a", "b"]]);
    const appState = { selectedElementIds: {}, zoom: { value: 1 }, scrollX: 0, scrollY: 0 };
    const added = addSlide(named, appState, "b");
    expect(sections(added.elements)[0]).toEqual(["Intro", ["a", "b", added.id]]);
  });

  it("are skipped, renamed and removed as a whole", () => {
    const named = startSection(startSection(deck(), "a", "Intro"), "c", "Detail");
    const skipped = setSectionSkipped(named, "d", true);
    expect(playableSlides(skipped).map((slide) => slide.id)).toEqual(["a", "b"]);
    expect(sectionsOf(slidesOf(skipped)).map((section) => section.skipped)).toEqual([false, true]);
    expect(sections(renameSection(named, "c", "Appendix"))[1]).toEqual(["Appendix", ["c", "d"]]);
    expect(sections(renameSection(named, "c", ""))).toEqual([["Intro", ["a", "b"]]]);
    expect(renameSection(named, "c", "Detail")).toBe(named);
  });

  it("get one title slide, first in the section and renamed with it", () => {
    const named = startSection(deck(), "c", "Detail");
    const { elements, id } = addSectionTitle(named, "d", {});
    expect(sections(elements)).toEqual([["Detail", [id, "c", "d"]]]);
    expect(sectionsOf(slidesOf(elements))[0].titleId).toBe(id);
    const title = elements.find((element) => element.id === id);
    expect(title).toMatchObject({ name: "Detail", width: 100, height: 60 });
    // whatever the section's own slides measure, it is the deck's middle-sized slide
    const uneven = named.map((e) => (e.id === "c" ? { ...e, width: 900, height: 700 } : e));
    const other = addSectionTitle(uneven, "c", {});
    expect(other.elements.find((e) => e.id === other.id)).toMatchObject({ width: 100, height: 60 });
    const words = elements.find((element) => element.frameId === id);
    expect(words).toMatchObject({ type: "text", text: "Detail" });
    expect(words.x + words.width / 2).toBeCloseTo(title.x + title.width / 2);
    // a second one is not added
    expect(addSectionTitle(elements, "c", {})).toEqual({ elements, id });
    const renamed = renameSection(elements, "c", "Appendix");
    expect(renamed.find((element) => element.id === id).name).toBe("Appendix");
    const again = renamed.find((element) => element.frameId === id);
    expect(again.text).toBe("Appendix");
    expect(again.x + again.width / 2).toBeCloseTo(title.x + title.width / 2);
    // slides outside a section have none to add
    expect(addSectionTitle(named, "a", {})).toEqual({ elements: named, id: null });
  });
});

describe("several slides at once", () => {
  const deck = () => [frame("a", 0, 0), frame("b", 200, 0), frame("c", 400, 0), frame("d", 600, 0)];
  const order = ["a", "b", "c", "d"];

  it("adds and takes away one slide with a ⌘-click, but never the last", () => {
    let pick = pickSlides(order, { picked: ["a"], anchor: "a" }, "c", "toggle");
    expect(pick).toEqual({ picked: ["a", "c"], anchor: "c" });
    pick = pickSlides(order, pick, "b", "toggle");
    expect(pick.picked).toEqual(["a", "b", "c"]);
    pick = pickSlides(order, pick, "a", "toggle");
    expect(pick.picked).toEqual(["b", "c"]);
    expect(pickSlides(order, { picked: ["b"], anchor: "b" }, "b", "toggle").picked).toEqual(["b"]);
  });

  it("picks a run with a ⇧-click, either way from where it started", () => {
    expect(pickSlides(order, { picked: ["b"], anchor: "b" }, "d", "range").picked).toEqual([
      "b",
      "c",
      "d",
    ]);
    expect(pickSlides(order, { picked: ["c"], anchor: "c" }, "a", "range")).toEqual({
      picked: ["a", "b", "c"],
      anchor: "c",
    });
    expect(pickSlides(order, { picked: [], anchor: "gone" }, "b", "range").picked).toEqual(["b"]);
  });

  it("skips and includes them together", () => {
    const skipped = setSlidesSkipped(deck(), ["a", "c"], true);
    expect(slidesOf(skipped).map((slide) => slide.skipped)).toEqual([true, false, true, false]);
    const back = setSlidesSkipped(skipped, ["a", "b", "c"], false);
    expect(slidesOf(back).some((slide) => slide.skipped)).toBe(false);
    // nothing to change, nothing changed
    expect(setSlidesSkipped(back, ["a"], false)).toEqual(back);
  });

  it("deletes them with what is in them", () => {
    const elements = [...deck(), box("in-b", { frameId: "b" }), box("in-d", { frameId: "d" })];
    const left = deleteSlides(elements, ["b", "c"]).filter((element) => !element.isDeleted);
    expect(left.map((element) => element.id)).toEqual(["a", "d", "in-d"]);
  });

  it("brings them together as a section where the first of them is", () => {
    const grouped = groupIntoSection(deck(), ["d", "b"], "Extras");
    expect(slidesOf(grouped).map((slide) => [slide.id, slide.section])).toEqual([
      ["a", null],
      ["b", "Extras"],
      ["d", "Extras"],
      ["c", null],
    ]);
    expect(sectionsOf(slidesOf(grouped))).toMatchObject([{ name: "Extras", ids: ["b", "d"] }]);
    expect(groupIntoSection(deck(), ["nope"], "Extras")).toEqual(deck());
  });
});
