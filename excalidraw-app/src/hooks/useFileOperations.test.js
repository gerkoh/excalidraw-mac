import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import useFileOperations from "./useFileOperations";
import { createSaveController } from "../utils/saveController";
import { cases } from "../../../test/cases.js";

const savedScene = (overrides = {}) =>
  JSON.stringify({
    type: "excalidraw",
    elements: [{ id: "a", version: 1 }],
    appState: { scrollX: 1, scrollY: 2, zoom: { value: 1 } },
    files: {},
    ...overrides,
  });

// the current file path now lives in the save controller
const currentFilePath = () => saver.getState().filePath;

let excalidrawAPI;
let getSerializedScene;
let saver;

const createElectronAPI = ({ files = {} } = {}) => {
  const api = {
    readFile: vi.fn((filePath) => Promise.resolve(files[filePath] ?? null)),
    writeFile: vi.fn(() => Promise.resolve(true)),
    saveFileDialog: vi.fn(() => Promise.resolve(null)),
  };
  window.electronAPI = api;
  return api;
};

const renderFileOps = (props = {}) =>
  renderHook((hookProps) => useFileOperations(hookProps), {
    initialProps: { excalidrawAPI, saver, startupPath: null, ...props },
  });

// render and wait for the startup load to resolve
const renderLoaded = async (props) => {
  const rendered = renderFileOps(props);
  await waitFor(() => expect(rendered.result.current.initialData).not.toBeUndefined());
  return rendered;
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  excalidrawAPI = { id: "editor" };
  getSerializedScene = vi.fn(() => "serialized-scene");
  // the real controller, wired to the mocked electronAPI the way useAutoSave wires it
  saver = createSaveController({
    writeFile: (filePath, content) => window.electronAPI.writeFile(filePath, content),
    saveFileDialog: (content) => window.electronAPI.saveFileDialog(content),
    onStateChange: vi.fn(),
  });
  saver.setSerializer(getSerializedScene);
});

afterEach(() => {
  vi.restoreAllMocks();
  delete window.electronAPI;
});

describe("useFileOperations startup", () => {
  it("starts with initialData undefined so the tab can hold off rendering", () => {
    createElectronAPI();
    window.electronAPI.readFile.mockReturnValue(new Promise(() => {}));
    const { result } = renderFileOps({ startupPath: "/slow.excalidraw" });
    expect(result.current.initialData).toBeUndefined();
    expect(currentFilePath()).toBeNull();
  });

  it("reads the tab's own file", async () => {
    createElectronAPI({ files: { "/a.excalidraw": savedScene() } });
    await renderLoaded({ startupPath: "/a.excalidraw" });

    expect(window.electronAPI.readFile).toHaveBeenCalledTimes(1);
    expect(window.electronAPI.readFile).toHaveBeenCalledWith("/a.excalidraw");
    expect(currentFilePath()).toBe("/a.excalidraw");
  });

  it("opens the drawing inside an image as an untitled drawing, so saving never writes the image", async () => {
    createElectronAPI({ files: { "/a/plan.excalidraw.png": savedScene() } });
    const { result } = await renderLoaded({ startupPath: "/a/plan.excalidraw.png" });

    expect(window.electronAPI.readFile).toHaveBeenCalledWith("/a/plan.excalidraw.png");
    expect(result.current.initialData.elements).toEqual([{ id: "a", version: 1 }]);
    expect(currentFilePath()).toBe(null);
  });

  it("exposes the parsed file as initialData", async () => {
    createElectronAPI({ files: { "/a.excalidraw": savedScene() } });
    const { result } = await renderLoaded({ startupPath: "/a.excalidraw" });

    expect(result.current.initialData).toEqual({
      elements: [{ id: "a", version: 1 }],
      appState: { scrollX: 1, scrollY: 2, zoom: { value: 1 } },
      files: {},
    });
  });

  it("asks Excalidraw to scroll to content for a file without a viewport", async () => {
    createElectronAPI({ files: { "/a.excalidraw": savedScene({ appState: {} }) } });
    const { result } = await renderLoaded({ startupPath: "/a.excalidraw" });
    expect(result.current.initialData.scrollToContent).toBe(true);
  });

  it("gives a blank tab null initialData without reading anything", async () => {
    createElectronAPI();
    const { result } = await renderLoaded({ startupPath: null });

    expect(result.current.initialData).toBeNull();
    expect(currentFilePath()).toBeNull();
    expect(window.electronAPI.readFile).not.toHaveBeenCalled();
  });

  it("gives null initialData and no current path when the file can't be read", async () => {
    createElectronAPI();
    const { result } = await renderLoaded({ startupPath: "/missing.excalidraw" });

    expect(result.current.initialData).toBeNull();
    expect(currentFilePath()).toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[useFileOperations] Failed to read file on startup:",
      "/missing.excalidraw",
    );
  });

  it("treats an empty file like an unreadable one", async () => {
    createElectronAPI({ files: { "/empty.excalidraw": "" } });
    const { result } = await renderLoaded({ startupPath: "/empty.excalidraw" });
    expect(result.current.initialData).toBeNull();
    expect(currentFilePath()).toBeNull();
  });

  it("gives null initialData and no current path when the file is malformed", async () => {
    createElectronAPI({ files: { "/bad.excalidraw": "{ nope" } });
    const { result } = await renderLoaded({ startupPath: "/bad.excalidraw" });

    expect(result.current.initialData).toBeNull();
    expect(currentFilePath()).toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[useFileOperations] Failed to parse file on startup:",
      "/bad.excalidraw",
    );
  });

  it("gives null initialData when the IPC call throws", async () => {
    createElectronAPI();
    const error = new Error("ipc down");
    window.electronAPI.readFile.mockRejectedValue(error);
    const { result } = await renderLoaded({ startupPath: "/a.excalidraw" });

    expect(result.current.initialData).toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[useFileOperations] Error loading initial file:",
      error,
    );
  });

  it("only loads once, even across re-renders", async () => {
    createElectronAPI({ files: { "/a.excalidraw": savedScene() } });
    const { rerender } = await renderLoaded({ startupPath: "/a.excalidraw" });
    rerender({ excalidrawAPI, saver, startupPath: "/a.excalidraw" });
    expect(window.electronAPI.readFile).toHaveBeenCalledTimes(1);
  });
});

describe("useFileOperations actions for the shell", () => {
  it("waits for the Excalidraw API before handing over actions", async () => {
    createElectronAPI();
    const onReady = vi.fn();
    const { rerender } = await renderLoaded({ excalidrawAPI: null, onReady });
    expect(onReady).not.toHaveBeenCalled();

    rerender({ excalidrawAPI, saver, startupPath: null, onReady });

    expect(onReady).toHaveBeenCalledTimes(1);
    expect(onReady).toHaveBeenCalledWith({
      save: expect.any(Function),
      saveIfChanged: expect.any(Function),
      saveAs: expect.any(Function),
      saveTo: expect.any(Function),
      getState: expect.any(Function),
    });
  });

  it("routes the actions through the save controller", async () => {
    const api = createElectronAPI({ files: { "/a.excalidraw": savedScene() } });
    api.saveFileDialog.mockResolvedValue("/b.excalidraw");
    const onReady = vi.fn();
    await renderLoaded({ startupPath: "/a.excalidraw", onReady });
    const actions = onReady.mock.calls[0][0];

    await expect(actions.save()).resolves.toBe(true);
    expect(api.writeFile).toHaveBeenCalledWith("/a.excalidraw", "serialized-scene");

    await expect(actions.saveAs()).resolves.toBe("/b.excalidraw");
    expect(actions.getState().filePath).toBe("/b.excalidraw");
  });

  it("withdraws the actions on unmount", async () => {
    createElectronAPI();
    const onReady = vi.fn();
    const { unmount } = await renderLoaded({ onReady });

    unmount();

    expect(onReady).toHaveBeenLastCalledWith(null);
  });
});

describe("useFileOperations document baseline (no save right after opening)", () => {
  const snapshot = (key, hasContent = true) => ({ key, hasContent });

  it("starts the startup file as a clean document; its first onChange is not an edit", async () => {
    createElectronAPI({ files: { "/last.excalidraw": savedScene() } });
    await renderLoaded({ startupPath: "/last.excalidraw" });
    saver.observe(snapshot("loaded"));
    expect(saver.getState()).toEqual(
      expect.objectContaining({ filePath: "/last.excalidraw", dirty: false }),
    );
  });

  cases([
    ["a blank tab", null],
    ["an unreadable file", "/missing.excalidraw"],
  ])("starts an untitled clean document for %s", async (_label, startupPath) => {
    createElectronAPI();
    await renderLoaded({ startupPath });
    saver.observe(snapshot("empty", false));
    expect(saver.getState()).toEqual({
      filePath: null,
      hasFilePath: false,
      dirty: false,
      hasContent: false,
    });
  });
});
