import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useCanvasRelease, { RELEASE_MS } from "./useCanvasRelease";

// An editor whose canvas size follows updateScene, as Excalidraw's does.
const fakeApi = (width = 1500, height = 900) => {
  let state = { width, height };
  return {
    getAppState: () => state,
    updateScene: vi.fn(({ appState }) => {
      state = { ...state, ...appState };
    }),
  };
};

// The tab's wrapper, holding Excalidraw's container at the size the window gives it.
const fakeContainer = (width = 1500, height = 900) => {
  const container = document.createElement("div");
  const inner = document.createElement("div");
  inner.className = "excalidraw-container";
  inner.getBoundingClientRect = () => ({ width, height });
  container.appendChild(inner);
  return { current: container };
};

const setup = ({ active, api = fakeApi(), containerRef = fakeContainer() }) => {
  const hook = renderHook((props) => useCanvasRelease(props), {
    initialProps: { api, active, containerRef },
  });
  return { ...hook, api, containerRef };
};

describe("useCanvasRelease", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("sizes the canvases to the tab again when it is shown", () => {
    const containerRef = fakeContainer(1200, 700);
    const { api, rerender } = setup({ active: false, containerRef });
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    rerender({ api, active: true, containerRef });
    expect(api.getAppState()).toMatchObject({ width: 1200, height: 700 });
  });

  it("wakes a released tab for an assistant, and releases it again afterwards", () => {
    const { api, result } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    act(() => result.current.wake());
    expect(api.getAppState()).toMatchObject({ width: 1500, height: 900 });
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    expect(api.getAppState()).toMatchObject({ width: 0, height: 0 });
  });

  it("restarts the countdown on every change in a hidden tab", () => {
    const { api, result } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS - 100));
    act(() => result.current.observe(api.getAppState()));
    act(() => vi.advanceTimersByTime(RELEASE_MS - 100));
    expect(api.updateScene).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(100));
    expect(api.getAppState().width).toBe(0);
  });

  it("does nothing after the tab is closed", () => {
    const { api, unmount } = setup({ active: false });
    unmount();
    act(() => vi.advanceTimersByTime(RELEASE_MS * 2));
    expect(api.updateScene).not.toHaveBeenCalled();
  });

  it("keeps wake and observe stable, so passing them on re-runs no effects", () => {
    const { api, result, rerender, containerRef } = setup({ active: false });
    const first = result.current;
    rerender({ api, active: true, containerRef });
    expect(result.current.wake).toBe(first.wake);
    expect(result.current.observe).toBe(first.observe);
  });
});
