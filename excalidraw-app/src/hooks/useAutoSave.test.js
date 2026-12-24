import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import useAutoSave from "./useAutoSave";

const PATH = "/drawings/a.excalidraw";
const DEBOUNCE_MS = 500;

let getSerializedScene;
let onStateChange;

const createElectronAPI = () => {
  window.electronAPI = {
    writeFile: vi.fn(() => Promise.resolve(true)),
    saveFileDialog: vi.fn(() => Promise.resolve(null)),
  };
};

const renderAutoSave = (props = {}) =>
  renderHook((hookProps) => useAutoSave(hookProps), {
    initialProps: {
      config: { autoSaveDebounceMs: DEBOUNCE_MS },
      getSerializedScene,
      onStateChange,
      ...props,
    },
  });

// open a file and make one edit, the way useFileOperations + onChange drive the saver
const openAndEdit = (saver, filePath = PATH) => {
  saver.startDocument(filePath);
  saver.observe({ key: "loaded", hasContent: true });
  saver.observe({ key: "edited", hasContent: true });
};

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  createElectronAPI();
  getSerializedScene = vi.fn(() => "scene");
  onStateChange = vi.fn();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete window.electronAPI;
});

describe("useAutoSave", () => {
  it("returns the same saver across re-renders", () => {
    const { result, rerender } = renderAutoSave();
    const first = result.current;
    rerender({ config: { autoSaveDebounceMs: 1 }, getSerializedScene: vi.fn(), onStateChange });
    expect(result.current).toBe(first);
  });

  it("does not report or write anything just by mounting", async () => {
    renderAutoSave();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(onStateChange).not.toHaveBeenCalled();
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });

  it("applies a config that arrives after mount", async () => {
    const { result, rerender } = renderAutoSave({ config: null });
    rerender({ config: { autoSaveDebounceMs: 100 }, getSerializedScene, onStateChange });
    openAndEdit(result.current);
    await vi.advanceTimersByTimeAsync(100);
    expect(window.electronAPI.writeFile).toHaveBeenCalledTimes(1);
  });

  it("cancels a pending auto-save on unmount", async () => {
    const { result, unmount } = renderAutoSave();
    openAndEdit(result.current);
    unmount();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);
    expect(window.electronAPI.writeFile).not.toHaveBeenCalled();
  });
});
