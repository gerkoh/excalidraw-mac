import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import PresentationStage from "./PresentationStage";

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
