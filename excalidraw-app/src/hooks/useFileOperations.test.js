import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import useFileOperations from "./useFileOperations";
import { createSaveController } from "../utils/saveController";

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

  it("withdraws the actions on unmount", async () => {
    createElectronAPI();
    const onReady = vi.fn();
    const { unmount } = await renderLoaded({ onReady });

    unmount();

    expect(onReady).toHaveBeenLastCalledWith(null);
  });
});
