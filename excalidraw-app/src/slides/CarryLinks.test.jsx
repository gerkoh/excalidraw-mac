import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import "../test/excalidrawTextStubs";

const { default: CarryLinks } = await import("./CarryLinks");

const frame = (id, x) => ({
  id,
  type: "frame",
  x,
  y: 0,
  width: 800,
  height: 600,
  versionNonce: 1,
});
const box = (id, frameId, x, y, more = {}) => ({
  id,
  type: "rectangle",
  frameId,
  x,
  y,
  width: 100,
  height: 60,
  version: 1,
  versionNonce: 1,
  ...more,
});
const copyOf = (from, id, frameId, x, y) => box(id, frameId, x, y, { customData: { carry: from } });

describe("CarryLinks", () => {
  let elements;
  let appState;
  let listeners;
  let api;
  const lines = (container) =>
    [...container.querySelectorAll("g")].map((group) => ({
      path: group.querySelector("path").getAttribute("d"),
      dot: [
        group.querySelector("circle").getAttribute("cx"),
        group.querySelector("circle").getAttribute("cy"),
      ].map(Number),
      strong: group.hasAttribute("data-strong"),
    }));
  const change = (next = {}) =>
    act(() => {
      if (next.elements) elements = next.elements;
      if (next.appState) appState = { ...appState, ...next.appState };
      listeners.forEach((listener) => listener());
    });

  beforeEach(() => {
    // a frame of the screen is one turn here
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => {
      run();
      return 0;
    });
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
    elements = [
      frame("a", 0),
      frame("b", 1000),
      box("first", "a", 0, 0),
      copyOf("first", "first2", "b", 1000, 0),
      box("near", "a", 300, 200),
      copyOf("near", "near2", "b", 1040, 400),
    ];
    appState = { scrollX: 10, scrollY: 20, zoom: { value: 2 }, selectedElementIds: {} };
    listeners = new Set();
    api = {
      getSceneElements: () => elements,
      getAppState: () => appState,
      onChange: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("draws nothing when nothing is carried from one slide to the next", () => {
    elements = [frame("a", 0), frame("b", 1000), box("only", "a", 0, 0)];
    const { container } = render(<CarryLinks api={api} />);
    expect(container.querySelector("svg")).toBeNull();
  });

  it("draws a line from the side of a thing that faces its copy to the facing side of the copy", () => {
    const { container } = render(<CarryLinks api={api} />);
    const [far, close] = lines(container);
    // out of the right side's middle, where the window shows it (scrolled, at twice the size),
    // curving half the way across before turning in
    expect(far).toEqual({
      path: "M220,100 C1120,100 1120,100 2020,100",
      dot: [220, 100],
      strong: false,
    });
    expect(close.path).toBe("M820,500 C1460,500 1460,900 2100,900");
    expect(container.querySelector("path[marker-end]").getAttribute("marker-end")).toBe(
      "url(#carry-links-head)",
    );
  });

  it("leaves from the left side when the copy is to the left, and never curves too tightly", () => {
    elements = [
      frame("a", 0),
      frame("b", 1000),
      // the copy sits to the left of the original, and close to it
      box("first", "a", 500, 0),
      copyOf("first", "first2", "b", 380, 0),
    ];
    appState = { ...appState, scrollX: 0, scrollY: 0, zoom: { value: 1 } };
    const { container } = render(<CarryLinks api={api} />);
    // from 500 back to 480: only 20 apart, so the curve reaches 40 each way
    expect(lines(container)[0].path).toBe("M500,30 C460,30 520,30 480,30");
  });

  it("shows only the links of what is selected, picked out", async () => {
    const { container } = render(<CarryLinks api={api} />);
    expect(lines(container)).toHaveLength(2);
    await change({ appState: { selectedElementIds: { near2: true } } });
    expect(lines(container)).toEqual([expect.objectContaining({ dot: [820, 500], strong: true })]);
    await change({ appState: { selectedElementIds: { first: true, other: true } } });
    expect(lines(container)).toEqual([expect.objectContaining({ dot: [220, 100], strong: true })]);
    // something selected that has no link: all of them again
    await change({ appState: { selectedElementIds: { other: true } } });
    expect(lines(container).map((line) => line.strong)).toEqual([false, false]);
  });

  it("follows the view and the drawing", async () => {
    const { container } = render(<CarryLinks api={api} />);
    await change({ appState: { scrollX: 110 } });
    expect(lines(container)[0].dot).toEqual([420, 100]);
    await change({ appState: { zoom: { value: 1 } } });
    expect(lines(container)[0].dot).toEqual([210, 50]);
    // the thing moved (a new version of it)
    await change({
      elements: elements.map((each) =>
        each.id === "first" ? { ...each, y: 100, versionNonce: 2 } : each,
      ),
    });
    expect(lines(container)[0].dot).toEqual([210, 150]);
    // its copy deleted: the link is gone
    await change({
      elements: elements.filter((each) => each.id !== "first2"),
    });
    expect(lines(container)).toHaveLength(1);
  });

  it("waits for the next frame of the screen, once, however many changes come before it", () => {
    const waiting = [];
    window.requestAnimationFrame.mockImplementation((run) => waiting.push(run));
    const { container, unmount } = render(<CarryLinks api={api} />);
    listeners.forEach((listener) => listener());
    listeners.forEach((listener) => listener());
    expect(waiting).toHaveLength(1);
    expect(container.querySelector("svg")).toBeNull();
    act(() => waiting[0]());
    expect(lines(container)).toHaveLength(2);
    // closed: it stops listening, and gives up the frame it was waiting for
    listeners.forEach((listener) => listener());
    unmount();
    expect(listeners.size).toBe(0);
    expect(window.cancelAnimationFrame).toHaveBeenCalledWith(2);
  });
});
