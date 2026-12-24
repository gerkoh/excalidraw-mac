import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import "../test/excalidrawTextStubs";

// the real export needs a canvas jsdom doesn't have: what matters here is when it is asked
// for a picture, and of what
const exportToCanvas = vi.fn();
vi.mock("@excalidraw/excalidraw", async (load) => ({ ...(await load()), exportToCanvas }));

const { default: useThumbnails } = await import("./useThumbnails");

const frame = (id, x) => ({ id, type: "frame", x, y: 0, width: 400, height: 300, versionNonce: 1 });
const box = (id, x, more = {}) => ({
  id,
  type: "rectangle",
  x,
  y: 50,
  width: 100,
  height: 60,
  angle: 0,
  versionNonce: 1,
  version: 1,
  ...more,
});

describe("useThumbnails", () => {
  let elements;
  let appState;
  let files;
  let listeners;
  let api;
  const slides = [{ id: "one" }, { id: "two" }];
  const changed = (next) => {
    elements = next;
    listeners.forEach((listener) => listener());
  };
  // lets the timers run and the pictures be made, one after another
  const settle = async (ms) => {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
      // between two pictures it steps aside for a turn (a millisecond on this clock): let
      // every picture owed get its turn
      for (let turn = 0; turn < 8; turn += 1) await vi.advanceTimersByTimeAsync(1);
    });
  };
  const askedFor = () => exportToCanvas.mock.calls.map(([asked]) => asked.exportingFrame.id);

  beforeEach(() => {
    vi.useFakeTimers();
    exportToCanvas.mockReset();
    exportToCanvas.mockImplementation(async ({ exportingFrame }) => ({ of: exportingFrame.id }));
    elements = [
      frame("one", 0),
      frame("two", 1000),
      box("a", 50, { frameId: "one" }),
      box("b", 1050, { frameId: "two" }),
      // lies over slide two, though it belongs to slide one
      box("over", 1100, { frameId: "one" }),
      box("far", 5000),
    ];
    appState = { viewBackgroundColor: "#ffffff" };
    files = {};
    listeners = new Set();
    api = {
      getSceneElements: () => elements,
      getAppState: () => appState,
      getFiles: () => files,
      onChange: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    };
  });
  afterEach(() => vi.useRealTimers());

  const mount = (props = {}) =>
    renderHook((given) => useThumbnails(given), {
      initialProps: { api, slides, theme: "light", enabled: true, ...props },
    });

  it("draws every slide's picture at once, of the slide and what lies on it", async () => {
    const { result } = mount();
    expect(result.current.size).toBe(0);
    await settle(0);
    expect(askedFor()).toEqual(["one", "two"]);
    expect(result.current.get("one")).toEqual({ of: "one" });
    expect(result.current.get("two")).toEqual({ of: "two" });
    const [first, second] = exportToCanvas.mock.calls.map(([asked]) => asked);
    expect(first.elements.map((each) => each.id)).toEqual(["a", "one"]);
    expect(first).toMatchObject({
      files,
      maxWidthOrHeight: 400,
      appState: {
        exportBackground: true,
        viewBackgroundColor: "#ffffff",
        exportWithDarkMode: false,
      },
    });
    // what lies over the slide is in its picture, as on the canvas, whichever slide it belongs to
    expect(second.elements.map((each) => [each.id, each.frameId ?? null])).toEqual([
      ["b", "two"],
      ["over", null],
      ["two", null],
    ]);
  });

  it("draws again only the slide that changed, once the drawing has been still a moment", async () => {
    const { result } = mount();
    await settle(0);
    exportToCanvas.mockClear();
    const before = result.current.get("two");
    changed(elements.map((each) => (each.id === "a" ? { ...each, x: 60, versionNonce: 2 } : each)));
    await settle(200);
    expect(exportToCanvas).not.toHaveBeenCalled();
    // still changing: the wait starts again
    changed(elements.map((each) => (each.id === "a" ? { ...each, x: 70, versionNonce: 3 } : each)));
    await settle(200);
    expect(exportToCanvas).not.toHaveBeenCalled();
    await settle(50);
    expect(askedFor()).toEqual(["one"]);
    expect(result.current.get("two")).toBe(before);
  });

  it("draws nothing again for a pan, or for a change away from every slide's edge", async () => {
    mount();
    await settle(0);
    exportToCanvas.mockClear();
    changed(elements);
    await settle(300);
    changed(
      elements.map((each) => (each.id === "far" ? { ...each, x: 6000, versionNonce: 2 } : each)),
    );
    await settle(300);
    expect(exportToCanvas).not.toHaveBeenCalled();
  });

  it("draws every picture again when what they are drawn on changes", async () => {
    const hook = mount();
    await settle(0);
    exportToCanvas.mockClear();
    hook.rerender({ api, slides, theme: "dark", enabled: true });
    await settle(300);
    expect(askedFor()).toEqual(["one", "two"]);
    expect(exportToCanvas.mock.calls[0][0].appState.exportWithDarkMode).toBe(true);
    exportToCanvas.mockClear();
    appState = { viewBackgroundColor: "#ffc9c9" };
    changed(elements);
    await settle(300);
    expect(askedFor()).toEqual(["one", "two"]);
    // a picture whose file arrives is drawn again too
    exportToCanvas.mockClear();
    changed(elements.map((each) => (each.id === "b" ? { ...each, fileId: "f1" } : each)));
    await settle(300);
    exportToCanvas.mockClear();
    files = { f1: {} };
    changed(elements);
    await settle(300);
    expect(askedFor()).toEqual(["two"]);
  });

  it("moves or resizes with its slide", async () => {
    mount();
    await settle(0);
    exportToCanvas.mockClear();
    changed(
      elements.map((each) => (each.id === "two" ? { ...each, width: 500, versionNonce: 2 } : each)),
    );
    await settle(300);
    expect(askedFor()).toEqual(["two"]);
  });

  it("skips a slide that isn't there or has no size, and forgets one taken out of the deck", async () => {
    elements = elements.map((each) => (each.id === "two" ? { ...each, width: 0 } : each));
    const hook = mount({ slides: [...slides, { id: "ghost" }] });
    await settle(0);
    expect(askedFor()).toEqual(["one"]);
    hook.rerender({ api, slides: [], theme: "light", enabled: true });
    await settle(300);
    // back in the deck, it has to be drawn afresh
    exportToCanvas.mockClear();
    hook.rerender({ api, slides: [{ id: "one" }], theme: "light", enabled: true });
    await settle(300);
    expect(askedFor()).toEqual(["one"]);
  });

  it("tries a picture again after it could not be drawn", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    exportToCanvas.mockRejectedValueOnce(new Error("no canvas"));
    const { result } = mount();
    await settle(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect([...result.current.keys()]).toEqual(["two"]);
    // nothing changed, but the picture is still owed
    changed(elements);
    await settle(300);
    expect([...result.current.keys()].sort()).toEqual(["one", "two"]);
    warn.mockRestore();
  });

  it("does nothing while the panel is closed, and stops when it closes", async () => {
    const hook = mount({ enabled: false });
    await settle(300);
    expect(exportToCanvas).not.toHaveBeenCalled();
    expect(listeners.size).toBe(0);
    hook.rerender({ api, slides, theme: "light", enabled: true });
    expect(listeners.size).toBe(1);
    hook.unmount();
    expect(listeners.size).toBe(0);
    await settle(300);
    expect(exportToCanvas).not.toHaveBeenCalled();
  });
});
