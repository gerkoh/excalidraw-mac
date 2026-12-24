import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import "../test/excalidrawTextStubs";

const { CaptureUpdateAction } = await import("@excalidraw/excalidraw");
const { addElements } = await import("../assistant/sceneOps");
const { default: useSlides } = await import("./useSlides");

// A drawing as the hook sees it: what Excalidraw's API gives, kept in a list here.
const drawing = (specs) => {
  let elements = addElements([], specs, { placement: "exact" }).elements;
  let appState = { selectedElementIds: {}, width: 1200, height: 800, zoom: { value: 1 } };
  const listeners = new Set();
  const updates = [];
  return {
    updates,
    listeners,
    scrollToContent: vi.fn(),
    getSceneElements: () => elements.filter((element) => !element.isDeleted),
    getSceneElementsIncludingDeleted: () => elements,
    getAppState: () => appState,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    updateScene: (update) => {
      updates.push(update);
      if (update.elements) elements = update.elements;
      if (update.appState) appState = { ...appState, ...update.appState };
      listeners.forEach((listener) => listener());
    },
    select: (...ids) => {
      appState = {
        ...appState,
        selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])),
      };
      listeners.forEach((listener) => listener());
    },
    // a pan or a zoom: Excalidraw reports it, and nothing the panel shows has changed
    pan: () => listeners.forEach((listener) => listener()),
  };
};
const slide = (id, x, label) => ({ id, type: "frame", x, y: 0, width: 400, height: 300, label });
const deck = () =>
  drawing([
    slide("one", 0, "One"),
    slide("two", 600, "Two"),
    slide("three", 1200, "Three"),
    {
      id: "box",
      type: "rectangle",
      x: 40,
      y: 40,
      width: 100,
      height: 60,
      frameId: "one",
      label: "In one",
    },
    { id: "loose", type: "rectangle", x: 0, y: 900, width: 100, height: 60 },
  ]);
const names = (result) => result.current.slides.map((each) => each.name);
const ids = (result) => result.current.slides.map((each) => each.id);
const edits = (api) =>
  api.updates.filter((update) => update.captureUpdate === CaptureUpdateAction.IMMEDIATELY);

describe("useSlides", () => {
  let api;
  let hook;
  const mount = (props = {}) => {
    hook = renderHook((given) => useSlides(given), {
      initialProps: { api, enabled: true, ...props },
    });
    return hook.result;
  };
  beforeEach(() => {
    api = deck();
  });

  it("lists the drawing's slides in order, and follows what is selected on the canvas", () => {
    const result = mount();
    expect(names(result)).toEqual(["One", "Two", "Three"]);
    expect(result.current.currentId).toBeNull();
    expect(result.current.canWrap).toBe(false);
    // something on a slide: that slide is the current one
    act(() => api.select("box"));
    expect(result.current.currentId).toBe("one");
    act(() => api.select("two"));
    expect(result.current.currentId).toBe("two");
    // something on no slide could have a new slide put around it; the current slide stays
    act(() => api.select("loose"));
    expect(result.current.canWrap).toBe(true);
    expect(result.current.currentId).toBe("two");
  });

  it("reads nothing while the panel is closed or there is no drawing, and stops when it closes", () => {
    const closed = mount({ enabled: false });
    expect(closed.current.slides).toEqual([]);
    expect(api.listeners.size).toBe(0);
    hook.rerender({ api, enabled: true });
    expect(names(hook.result)).toEqual(["One", "Two", "Three"]);
    expect(api.listeners.size).toBe(1);
    hook.rerender({ api, enabled: false });
    expect(api.listeners.size).toBe(0);
    expect(renderHook(() => useSlides({ api: null, enabled: true })).result.current.slides).toEqual(
      [],
    );
  });

  it("keeps the same list through a pan, so the panel isn't drawn again for nothing", () => {
    const result = mount();
    const before = result.current.slides;
    act(() => api.pan());
    expect(result.current.slides).toBe(before);
    // and through an edit that changes no slide
    act(() =>
      api.updateScene({
        elements: api
          .getSceneElementsIncludingDeleted()
          .map((each) => (each.id === "loose" ? { ...each, x: 5, versionNonce: 99 } : each)),
      }),
    );
    expect(result.current.slides).toBe(before);
  });

  it("adds a slide after the one given, as one step to undo, and goes to it", () => {
    const result = mount();
    act(() => result.current.actions.add("one"));
    expect(ids(result)).toHaveLength(4);
    const added = ids(result)[1];
    expect(["one", "two", "three"]).not.toContain(added);
    expect(result.current.currentId).toBe(added);
    expect(edits(api)).toHaveLength(1);
    const [frame, options] = api.scrollToContent.mock.calls.at(-1);
    expect(frame.id).toBe(added);
    expect(options).toEqual({
      fitToViewport: true,
      viewportZoomFactor: 0.85,
      animate: true,
      duration: 250,
    });
    // with nothing given it goes last
    act(() => result.current.actions.add());
    expect(ids(result).at(-1)).toBe(result.current.currentId);
  });

  it("goes to a slide without moving the view when it isn't there any more", () => {
    const result = mount();
    act(() => result.current.actions.show("gone"));
    expect(result.current.currentId).toBe("gone");
    expect(api.scrollToContent).not.toHaveBeenCalled();
  });

  it("renames, skips and moves a slide, each as one step, and does nothing when nothing changes", () => {
    const result = mount();
    act(() => result.current.actions.rename("two", "Second"));
    expect(names(result)).toEqual(["One", "Second", "Three"]);
    act(() => result.current.actions.rename("two", "Second"));
    expect(edits(api)).toHaveLength(1);
    act(() => result.current.actions.setSkipped("two", true));
    expect(result.current.slides[1].skipped).toBe(true);
    act(() => result.current.actions.move("three", 0));
    expect(ids(result)).toEqual(["three", "one", "two"]);
    const steps = edits(api).length;
    act(() => result.current.actions.move("three", 0));
    expect(edits(api)).toHaveLength(steps);
  });

  it("makes room on a slide for what undo has to go back to, before the first thing is said of it", () => {
    mount();
    act(() => hook.result.current.actions.setSkipped("one", true));
    // first the room, outside the history; then the edit itself
    expect(api.updates.map((update) => update.captureUpdate)).toEqual([
      CaptureUpdateAction.NEVER,
      CaptureUpdateAction.IMMEDIATELY,
    ]);
    const roomy = api.updates[0].elements.find((each) => each.id === "one");
    expect(roomy.customData).toEqual({});
    // the next one needs no room made
    act(() => hook.result.current.actions.setSkipped("one", false));
    expect(api.updates).toHaveLength(3);
  });

  it("removes a slide and goes to the one after it, or the one before, or none", () => {
    const result = mount();
    act(() => result.current.actions.remove("two"));
    expect(ids(result)).toEqual(["one", "three"]);
    expect(result.current.currentId).toBe("three");
    act(() => result.current.actions.remove("three"));
    expect(result.current.currentId).toBe("one");
    act(() => result.current.actions.remove("one"));
    expect(ids(result)).toEqual([]);
    expect(result.current.currentId).toBeNull();
    // what was on the slide went with it
    expect(api.getSceneElements().map((each) => each.id)).not.toContain("box");
  });

  it("removes several slides at once and goes to what comes after the last of them", () => {
    const result = mount();
    act(() => result.current.actions.removeMany(["one", "two"]));
    expect(ids(result)).toEqual(["three"]);
    expect(result.current.currentId).toBe("three");
    expect(edits(api)).toHaveLength(1);
    api = deck();
    const other = mount();
    act(() => other.current.actions.removeMany(["two", "three"]));
    expect(other.current.currentId).toBe("one");
    act(() => other.current.actions.removeMany(["one"]));
    expect(other.current.currentId).toBeNull();
  });

  it("duplicates a slide next to it and goes to the copy", () => {
    const result = mount();
    act(() => result.current.actions.duplicate("one"));
    expect(ids(result)).toHaveLength(4);
    expect(ids(result)[0]).toBe("one");
    expect(result.current.currentId).toBe(ids(result)[1]);
    // a slide that isn't there: nothing happens
    const steps = edits(api).length;
    act(() => result.current.actions.duplicate("gone"));
    expect(edits(api)).toHaveLength(steps);
  });

  it("groups slides into a section, names and skips it, and gives it a title slide", () => {
    const result = mount();
    act(() => result.current.actions.group(["one", "two"], "Intro"));
    expect(result.current.slides.map((each) => each.section)).toEqual(["Intro", "Intro", null]);
    act(() => result.current.actions.renameSection("one", "Opening"));
    expect(result.current.slides[0].section).toBe("Opening");
    act(() => result.current.actions.setSectionSkipped("one", true));
    expect(result.current.slides.map((each) => each.skipped)).toEqual([true, true, false]);
    act(() => result.current.actions.setManySkipped(["one", "two"], false));
    expect(result.current.slides.map((each) => each.skipped)).toEqual([false, false, false]);
    act(() => result.current.actions.addSectionTitle("one"));
    const title = result.current.slides.find((each) => each.title);
    expect(title.section).toBe("Opening");
    expect(result.current.currentId).toBe(title.id);
    act(() => result.current.actions.startSection("three", "Close"));
    expect(result.current.slides.at(-1).section).toBe("Close");
  });

  it("carries what is selected to the next slide, selects it there and goes there", () => {
    const result = mount();
    act(() => api.select("box"));
    act(() => result.current.actions.carryToNext());
    expect(result.current.currentId).toBe("two");
    const selected = Object.keys(api.getAppState().selectedElementIds);
    const copy = api.getSceneElements().find((each) => each.id === selected[0]);
    expect(copy).toMatchObject({ type: "rectangle", frameId: "two" });
    expect(copy.id).not.toBe("box");
    // the selection is not a step to undo
    expect(api.updates.at(-1).captureUpdate).toBe(CaptureUpdateAction.NEVER);
    // with nothing selected, nothing happens
    api = deck();
    const idle = mount();
    act(() => idle.current.actions.carryToNext());
    expect(api.updates).toHaveLength(0);
  });

  it("tidies the drawing: what lies loose on a slide joins it", () => {
    api = drawing([
      slide("one", 0, "One"),
      { id: "stray", type: "rectangle", x: 50, y: 50, width: 80, height: 40 },
    ]);
    const result = mount();
    act(() => result.current.actions.tidy());
    expect(api.getSceneElements().find((each) => each.id === "stray").frameId).toBe("one");
    const steps = edits(api).length;
    act(() => result.current.actions.tidy());
    expect(edits(api)).toHaveLength(steps);
  });
});
