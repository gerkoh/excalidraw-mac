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

  it("releases a hidden tab's canvases once it has been left alone", () => {
    const { api } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS - 1));
    expect(api.updateScene).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(api.getAppState()).toMatchObject({ width: 0, height: 0 });
  });

  it("never releases the tab being shown", () => {
    const { api } = setup({ active: true });
    act(() => vi.advanceTimersByTime(RELEASE_MS * 3));
    expect(api.updateScene).not.toHaveBeenCalled();
  });

  it("keeps a tab shown again before the countdown ends", () => {
    const { api, rerender, containerRef } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS / 2));
    rerender({ api, active: true, containerRef });
    act(() => vi.advanceTimersByTime(RELEASE_MS * 2));
    expect(api.updateScene).not.toHaveBeenCalled();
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

  it("releases again after a window resize sized a released tab's canvases", () => {
    const { api, result } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    // Excalidraw's resize observer measures the container and sets the size itself
    act(() => api.updateScene({ appState: { width: 1600, height: 1000 } }));
    act(() => result.current.observe(api.getAppState()));
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    expect(api.getAppState().width).toBe(0);
  });

  it("ignores the change its own release causes", () => {
    const { api, result } = setup({ active: false });
    act(() => vi.advanceTimersByTime(RELEASE_MS));
    act(() => result.current.observe(api.getAppState()));
    act(() => vi.advanceTimersByTime(RELEASE_MS * 2));
    expect(api.updateScene).toHaveBeenCalledTimes(1);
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
