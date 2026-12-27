import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { linkToElement } from "./links";
import PresentationStage from "./PresentationStage";
import { registerPlayer } from "../video/videoPlayback";

const frame = (id, x, extra = {}) => ({
  id,
  type: "frame",
  x,
  y: 0,
  width: 800,
  height: 450,
  name: null,
  ...extra,
});

// an editor that keeps what it is told, and can report a change
const fakeApi = (elements) => {
  const listeners = new Set();
  const api = {
    elements,
    state: {
      scrollX: 5,
      scrollY: 6,
      zoom: { value: 0.5 },
      gridModeEnabled: true,
      activeTool: { type: "rectangle", locked: true, customType: null },
      selectedElementIds: { a: true },
      selectedGroupIds: {},
      editingGroupId: null,
      openSidebar: null,
      frameRendering: { enabled: true, clip: true, name: true, outline: true },
      viewBackgroundColor: "#ffffff",
    },
    getSceneElements: () => api.elements,
    getAppState: () => api.state,
    setActiveTool: vi.fn((tool) => {
      api.state = { ...api.state, activeTool: tool, selectedElementIds: {} };
    }),
    updateScene: vi.fn(({ appState }) => {
      api.state = { ...api.state, ...appState };
    }),
    refresh: vi.fn(),
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    change: (next) => {
      api.elements = next;
      listeners.forEach((listener) => listener(next, api.state));
    },
  };
  return api;
};

beforeEach(() => {
  window.ResizeObserver = class {
    observe() {}
    disconnect() {}
  };
  window.matchMedia = () => ({ matches: true }); // no glides: every move lands at once
});
afterEach(cleanup);

const setup = (elements = [frame("a", 0), frame("b", 1000), frame("c", 2000)], startId = null) => {
  const api = fakeApi(elements);
  const onEnd = vi.fn();
  const onSlide = vi.fn();
  const onToggleWindowed = vi.fn();
  const savedViewRef = { current: null };
  const view = render(
    <PresentationStage
      api={api}
      startId={startId}
      theme="light"
      savedViewRef={savedViewRef}
      onToggleWindowed={onToggleWindowed}
      onEnd={onEnd}
      onSlide={onSlide}
    />,
  );
  return { api, onEnd, onSlide, onToggleWindowed, savedViewRef, ...view };
};
const count = () => document.querySelector(".stage-count").textContent;
const press = (key, options = {}) => fireEvent.keyDown(document.body, { key, ...options });

describe("PresentationStage", () => {
  it("moves with the keys, and stays put at both ends", () => {
    setup();
    press("ArrowLeft");
    expect(count()).toBe("1 / 3");
    for (const key of ["ArrowRight", "PageDown"]) press(key);
    expect(count()).toBe("3 / 3");
    press(" ");
    press(" ", { shiftKey: true });
    expect(count()).toBe("2 / 3");
  });

  it("says which slide is on screen, and that none is once the show is over", () => {
    const { onSlide, unmount } = setup();
    expect(onSlide).toHaveBeenLastCalledWith("a");
    press("ArrowRight");
    expect(onSlide).toHaveBeenLastCalledWith("b");
    unmount();
    expect(onSlide).toHaveBeenLastCalledWith(null);
  });

  it("advances on a click on the slide, and once on a click on Next", () => {
    setup();
    fireEvent.click(document.querySelector(".stage-cover"));
    expect(count()).toBe("2 / 3");
    fireEvent.click(screen.getByLabelText("Next Slide"));
    expect(count()).toBe("3 / 3");
  });

  it("keeps keys from the editor, and leaves ⌘ shortcuts to the menu", () => {
    setup();
    const editor = vi.fn();
    window.addEventListener("keydown", editor);
    expect(press("r")).toBe(false);
    expect(press("z", { metaKey: true })).toBe(true);
    window.removeEventListener("keydown", editor);
    expect(editor).not.toHaveBeenCalled();
    expect(count()).toBe("1 / 3");
  });

  it("swaps full screen and the window with F or its button, staying on the slide", () => {
    const { onToggleWindowed, onEnd } = setup();
    press("ArrowRight");
    press("f");
    press("f", { repeat: true });
    expect(onToggleWindowed).toHaveBeenCalledTimes(1);
    fireEvent.click(document.querySelector('[aria-label="Full Screen"]'));
    expect(onToggleWindowed).toHaveBeenCalledTimes(2);
    expect(count()).toBe("2 / 3");
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("zooms into the slide with a pinch or + and −, and comes back with 0, Esc or a click", () => {
    const { api, onEnd } = setup();
    const whole = api.state.zoom.value;
    const stage = document.querySelector(".stage");
    // a pinch is a wheel with ctrl held
    fireEvent.wheel(stage, { deltaY: -50, ctrlKey: true, clientX: 10, clientY: 10 });
    const pinched = api.state.zoom.value;
    expect(pinched).toBeGreaterThan(whole);
    expect(count()).toMatch(/^1 \/ 3 · \d+%$/);
    press("=");
    expect(api.state.zoom.value).toBeGreaterThan(pinched);
    press("-");
    press("0");
    expect(api.state.zoom.value).toBe(whole);
    expect(count()).toBe("1 / 3");
    // Esc and a click first show the whole slide again, and only then do what they usually do
    press("+");
    press("Escape");
    expect(api.state.zoom.value).toBe(whole);
    expect(onEnd).not.toHaveBeenCalled();
    press("=", { metaKey: true });
    fireEvent.click(stage);
    expect(api.state.zoom.value).toBe(whole);
    expect(count()).toBe("1 / 3");
    fireEvent.click(stage);
    expect(count()).toBe("2 / 3");
  });

  it("plays or pauses a video on a click over it, instead of going on to the next slide", () => {
    const video = {
      id: "clip",
      type: "embeddable",
      frameId: "a",
      x: 100,
      y: 100,
      width: 400,
      height: 200,
      link: "file:///d/take.mov",
    };
    const { api } = setup([frame("a", 0), video, frame("b", 1000)]);
    const stage = document.querySelector(".stage");
    const at = (x, y) => ({
      clientX: (x + api.state.scrollX) * api.state.zoom.value,
      clientY: (y + api.state.scrollY) * api.state.zoom.value,
    });
    const count = () => document.querySelector(".stage-count").textContent;
    const player = { paused: true, ended: false, play: vi.fn(async () => {}), pause: vi.fn() };
    const unregister = registerPlayer("clip", player);
    try {
      // a hand over the video, and a click there plays it: the show stays where it is
      fireEvent.pointerMove(stage, at(300, 200));
      expect(stage.hasAttribute("data-link")).toBe(true);
      fireEvent.click(stage, at(300, 200));
      expect(player.play).toHaveBeenCalledTimes(1);
      expect(count()).toBe("1 / 2");
      // beside the video a click goes on as usual
      fireEvent.pointerMove(stage, at(700, 400));
      expect(stage.hasAttribute("data-link")).toBe(false);
      fireEvent.click(stage, at(700, 400));
      expect(player.play).toHaveBeenCalledTimes(1);
      expect(count()).toBe("2 / 2");
    } finally {
      unregister();
    }
  });

  it("follows a link on a click, also to a slide left out of the show", () => {
    const box = (id, frameId, x, to) => ({
      id,
      type: "rectangle",
      frameId,
      x,
      y: 100,
      width: 200,
      height: 100,
      link: to && linkToElement(to),
    });
    const hidden = { ...frame("d", 3000), customData: { slide: { skipped: true } } };
    const { api, onSlide } = setup([
      frame("a", 0),
      box("to-c", "a", 100, "in-c"),
      box("to-d", "a", 400, "d"),
      frame("b", 1000),
      frame("c", 2000),
      box("in-c", "c", 2100),
      hidden,
      box("d-to-b", "d", 3100, "b"),
    ]);
    const stage = document.querySelector(".stage");
    const over = (x) => {
      const at = {
        clientX: (x + api.state.scrollX) * api.state.zoom.value,
        clientY: (150 + api.state.scrollY) * api.state.zoom.value,
      };
      fireEvent.pointerMove(stage, at);
      return at;
    };
    // a hand over the linked box, and a click there goes to the slide its target is on
    const at = over(150);
    expect(stage.hasAttribute("data-link")).toBe(true);
    fireEvent.click(stage, at);
    expect(count()).toBe("3 / 3");
    // R, or the button that is now there, goes back to where the link was clicked
    press("r");
    expect(count()).toBe("1 / 3");
    expect(screen.queryByLabelText("Back to Where You Were")).toBeNull();
    fireEvent.click(stage, at);
    press("ArrowLeft");
    expect(count()).toBe("2 / 3");
    fireEvent.click(screen.getByLabelText("Back to Where You Were"));
    expect(count()).toBe("1 / 3");
    // anywhere else a click goes on as usual
    over(350);
    expect(stage.hasAttribute("data-link")).toBe(false);
    fireEvent.click(stage);
    expect(count()).toBe("2 / 3");
    // a hidden slide is shown as a detour: the show is still where it was
    press("Home");
    fireEvent.click(stage, over(450));
    expect(onSlide).toHaveBeenLastCalledWith("d");
    expect(count()).toMatch(/^1 \/ 3/);
    press("r");
    expect(onSlide).toHaveBeenLastCalledWith("a");
    // links followed in a row are retraced in turn, through the hidden slide too
    fireEvent.click(stage, over(450));
    fireEvent.click(stage, over(3150));
    expect(count()).toBe("2 / 3");
    press("r");
    expect(onSlide).toHaveBeenLastCalledWith("d");
    press("r");
    expect(onSlide).toHaveBeenLastCalledWith("a");
    fireEvent.click(stage, over(450));
    press("ArrowRight");
    expect(count()).toBe("2 / 3");
  });

  it("zooms to the box under the pointer with ⌥-click or Z, and back the same way", () => {
    const box = { id: "box", type: "rectangle", x: 100, y: 100, width: 200, height: 100 };
    const { api } = setup([frame("a", 0), { ...box, frameId: "a" }, frame("b", 1000)]);
    const stage = document.querySelector(".stage");
    const whole = api.state.zoom.value;
    // where the box is in the window
    const at = {
      clientX: (150 + api.state.scrollX) * whole,
      clientY: (150 + api.state.scrollY) * whole,
    };
    fireEvent.click(stage, { ...at, altKey: true });
    expect(api.state.zoom.value).toBeGreaterThan(whole);
    expect(count()).toMatch(/^1 \/ 2 · /);
    press("z");
    expect(api.state.zoom.value).toBe(whole);
    fireEvent.pointerMove(stage, at);
    press("z");
    expect(api.state.zoom.value).toBeGreaterThan(whole);
    fireEvent.click(stage);
    expect(count()).toBe("1 / 2");
  });

  it("moves around a zoomed slide by scrolling or dragging, never past its edge", () => {
    const { api } = setup();
    const stage = document.querySelector(".stage");
    const at = () => [api.state.scrollX, api.state.scrollY];
    const start = at();
    // not zoomed, there is nowhere to go
    fireEvent.wheel(stage, { deltaX: 40, deltaY: 40 });
    expect(at()).toEqual(start);
    press("+");
    const zoomed = at();
    fireEvent.wheel(stage, { deltaX: 40, deltaY: 0 });
    expect(api.state.scrollX).toBeLessThan(zoomed[0]);
    const scrolled = at();
    fireEvent.pointerDown(stage, { button: 0, clientX: 100, clientY: 100 });
    fireEvent.pointerMove(stage, { clientX: 140, clientY: 100 });
    fireEvent.pointerUp(stage);
    expect(api.state.scrollX).toBeGreaterThan(scrolled[0]);
    // the click that ends a drag does nothing
    fireEvent.click(stage);
    expect(count()).toMatch(/^1 \/ 3 · /);
    // however far, the view stays on the slide
    for (let i = 0; i < 50; i += 1) fireEvent.wheel(stage, { deltaX: 500, deltaY: 500 });
    const edge = at();
    fireEvent.wheel(stage, { deltaX: 500, deltaY: 500 });
    expect(at()).toEqual(edge);
    // the next slide is shown whole
    press("ArrowRight");
    expect(count()).toBe("2 / 3");
  });

  it("ends with Esc, naming the slide it stopped on", () => {
    const { onEnd } = setup(undefined, "b");
    press("Escape");
    expect(onEnd).toHaveBeenCalledWith("b");
  });

  it("turns the laser off before Esc ends the presentation", () => {
    const { onEnd } = setup();
    press("l");
    expect(screen.getByLabelText("Laser Pointer").getAttribute("aria-pressed")).toBe("true");
    press("Escape");
    expect(screen.getByLabelText("Laser Pointer").getAttribute("aria-pressed")).toBe("false");
    expect(onEnd).not.toHaveBeenCalled();
    press("Escape");
    expect(onEnd).toHaveBeenCalled();
  });

  it("jumps to a typed number, and forgets it on Esc", () => {
    const { onEnd } = setup();
    press("3");
    expect(count()).toBe("Go to 3 ⏎");
    press("Enter");
    expect(count()).toBe("3 / 3");
    press("1");
    press("Escape");
    expect(count()).toBe("3 / 3");
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("blanks with B or ., and any key or click only brings the slide back", () => {
    const { onEnd } = setup();
    const stage = screen.getByRole("region", { name: "Presentation" });
    press("b");
    expect(stage.dataset.blank).toBe("true");
    press("Escape");
    expect(stage.dataset.blank).toBe(undefined);
    press(".");
    fireEvent.click(stage);
    expect(stage.dataset.blank).toBe(undefined);
    expect(count()).toBe("1 / 3");
    expect(onEnd).not.toHaveBeenCalled();
  });

  it("says when the slides have ended", () => {
    setup(undefined, "c");
    press("ArrowRight");
    expect(count()).toBe("End of slides · Esc to exit");
    press("ArrowLeft");
    expect(count()).toBe("2 / 3");
  });

  it("saves the old view meanwhile, and puts everything back", async () => {
    vi.useFakeTimers();
    const { api, savedViewRef, unmount } = setup();
    const view = { scrollX: 5, scrollY: 6, zoom: { value: 0.5 }, gridModeEnabled: true };
    expect(savedViewRef.current).toEqual(view);
    expect(api.state).toMatchObject({ gridModeEnabled: false, activeTool: { type: "laser" } });
    unmount();
    expect(api.state).toMatchObject({
      ...view,
      activeTool: { type: "rectangle", locked: true },
      selectedElementIds: { a: true },
      frameRendering: { name: true, outline: true },
    });
    // still held for the editor's last, stale report
    expect(savedViewRef.current).toEqual(view);
    vi.runAllTimers();
    expect(savedViewRef.current).toBe(null);
    vi.useRealTimers();
  });

  it("stays on the slide being shown when the deck changes around it", () => {
    const { api, onEnd } = setup(undefined, "b");
    act(() => api.change([frame("b", 1000), frame("c", 2000)]));
    expect(count()).toBe("1 / 2");
    act(() => api.change([frame("c", 2000)]));
    expect(count()).toBe("1 / 1");
    act(() => api.change([]));
    expect(onEnd).toHaveBeenCalledWith(null);
  });
});
