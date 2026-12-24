import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import { useHandleLibrary, loadLibraryFromBlob } from "@excalidraw/excalidraw";
import {
  libraryAdapter,
  installLibraryFromUrl,
  registerLibraryEditor,
  resetLibrarySync,
  useLibraryBinding,
  useLibraryInstalls,
} from "./useLibrary";
import { cases } from "../../../test/cases.js";

// keep the real loaders; only the persistence hook is replaced so its options can be inspected
vi.mock("@excalidraw/excalidraw", async (importOriginal) => ({
  ...(await importOriginal()),
  useHandleLibrary: vi.fn(),
}));

const LIBRARY_URL = "https://libraries.excalidraw.com/libraries/a/b.excalidrawlib";
const REQUEST = { libraryUrl: LIBRARY_URL, token: "editor-id" };

const element = (id) => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  version: 1,
  versionNonce: 1,
});
const v1Library = JSON.stringify({
  type: "excalidrawlib",
  version: 1,
  library: [[element("a")], [element("b")]],
});

const okResponse = (body, overrides = {}) => ({
  ok: true,
  status: 200,
  redirected: false,
  url: LIBRARY_URL,
  blob: () => Promise.resolve(new Blob([body], { type: "application/json" })),
  ...overrides,
});

let excalidrawAPI;
let installedItems;
let onInstallRequested;
let unsubscribe;

// Mimics Excalidraw's updateLibrary: resolves the source (calling it if it's a
// function), validates it with the real loadLibraryFromBlob, then asks to confirm.
// A declined prompt resolves without changes, like Excalidraw's AbortError handling.
const createExcalidrawAPI = () => ({
  id: "editor-id",
  updateScene: vi.fn(),
  updateLibrary: vi.fn(async ({ libraryItems, prompt, defaultStatus }) => {
    const source = await (typeof libraryItems === "function" ? libraryItems([]) : libraryItems);
    const items = await loadLibraryFromBlob(source, defaultStatus);
    if (prompt && !window.confirm(`Add ${items.length} shape(s) to your library?`)) return [];
    installedItems = items;
    return items;
  }),
});

const createElectronAPI = ({ pending = [] } = {}) => {
  unsubscribe = vi.fn();
  const queue = [...pending];
  window.electronAPI = {
    getLibrary: vi.fn(() => Promise.resolve(null)),
    saveLibrary: vi.fn(() => Promise.resolve(true)),
    takePendingLibraryInstalls: vi.fn(() => Promise.resolve(queue.splice(0))),
    onLibraryInstallRequested: vi.fn((callback) => {
      onInstallRequested = callback;
      return unsubscribe;
    }),
  };
  return {
    // what main does on open-url: queue, then notify
    requestInstall: async (request) => {
      queue.push(request);
      await act(async () => {
        await onInstallRequested({ sender: {} });
      });
    },
  };
};

beforeEach(() => {
  resetLibrarySync();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(okResponse(v1Library))),
  );
  vi.spyOn(window, "confirm").mockReturnValue(true);
  excalidrawAPI = createExcalidrawAPI();
  installedItems = undefined;
  onInstallRequested = undefined;
  useHandleLibrary.mockClear();
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete window.electronAPI;
});

describe("libraryAdapter", () => {
  it("load() returns what the main process reads", async () => {
    createElectronAPI();
    const data = { libraryItems: [{ id: "a", elements: [] }] };
    window.electronAPI.getLibrary.mockResolvedValue(data);
    await expect(libraryAdapter.load({ source: "load" })).resolves.toBe(data);
    expect(window.electronAPI.getLibrary).toHaveBeenCalledWith();
  });

  it("save() throws when the main process reports failure, so Excalidraw shows an error", async () => {
    createElectronAPI();
    window.electronAPI.saveLibrary.mockResolvedValue(false);
    await expect(libraryAdapter.save({ libraryItems: [] })).rejects.toThrow(
      "Couldn't save the library to disk",
    );
  });

  it("pushes a save into every mounted editor and serves that copy to the next load", async () => {
    createElectronAPI();
    const libraryItems = [{ id: "a", elements: [] }];
    const first = { updateLibrary: vi.fn(() => libraryAdapter.save({ libraryItems })) };
    const second = { updateLibrary: vi.fn(() => Promise.resolve([])) };
    registerLibraryEditor(first);
    registerLibraryEditor(second);

    await libraryAdapter.save({ libraryItems });

    expect(window.electronAPI.saveLibrary).toHaveBeenCalledTimes(1);
    expect(window.electronAPI.saveLibrary).toHaveBeenCalledWith(libraryItems);
    expect(first.updateLibrary).toHaveBeenCalledWith({
      libraryItems,
      merge: false,
      prompt: false,
      defaultStatus: "published",
    });
    expect(second.updateLibrary).toHaveBeenCalledTimes(1);
    window.electronAPI.getLibrary.mockClear();
    // the shape Excalidraw reads: a bare array would look like an empty library
    await expect(libraryAdapter.load()).resolves.toEqual({ libraryItems });
    expect(window.electronAPI.getLibrary).not.toHaveBeenCalled();
  });
});

describe("installLibraryFromUrl", () => {
  it("merges via updateLibrary with a prompt and opens the library sidebar", async () => {
    await expect(installLibraryFromUrl(excalidrawAPI, REQUEST)).resolves.toBe(true);
    expect(excalidrawAPI.updateLibrary).toHaveBeenCalledTimes(1);
    expect(excalidrawAPI.updateLibrary).toHaveBeenCalledWith({
      libraryItems: expect.any(Function),
      prompt: true,
      merge: true,
      defaultStatus: "published",
      openLibraryMenu: true,
    });
  });

  it("downloads only when Excalidraw runs the update (inside its queue)", async () => {
    excalidrawAPI.updateLibrary.mockResolvedValue([]);
    await installLibraryFromUrl(excalidrawAPI, REQUEST);
    expect(fetch).not.toHaveBeenCalled();

    const { libraryItems } = excalidrawAPI.updateLibrary.mock.calls[0][0];
    await libraryItems([]);
    expect(fetch).toHaveBeenCalledWith(LIBRARY_URL, { credentials: "omit" });
  });

  cases([
    ["http", "http://libraries.excalidraw.com/libraries/a/b.excalidrawlib"],
    ["another host", "https://evil.com/a.excalidrawlib"],
    ["a lookalike host", "https://libraries.excalidraw.com.evil.com/a.excalidrawlib"],
    ["the host in the path", "https://evil.com/libraries.excalidraw.com/a.excalidrawlib"],
    ["javascript:", "javascript:alert(1)"],
    ["file:", "file:///etc/passwd"],
    ["a non-string", undefined],
  ])("rejects %s without fetching or prompting", async (_label, libraryUrl) => {
    await expect(installLibraryFromUrl(excalidrawAPI, { libraryUrl, token: null })).resolves.toBe(
      false,
    );
    expect(fetch).not.toHaveBeenCalled();
    expect(excalidrawAPI.updateLibrary).not.toHaveBeenCalled();
    expect(window.confirm).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      "[useLibrary] Rejected library install from disallowed URL:",
      libraryUrl,
    );
  });

  it("shows an error and adds nothing when the download fails", async () => {
    fetch.mockResolvedValue(okResponse("", { ok: false, status: 404 }));
    await expect(installLibraryFromUrl(excalidrawAPI, REQUEST)).resolves.toBe(false);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(excalidrawAPI.updateScene).toHaveBeenCalledWith({
      appState: { errorMessage: "Couldn't download library (HTTP 404)" },
    });
  });

  it("refuses a download that redirected off the allowed host", async () => {
    fetch.mockResolvedValue(
      okResponse(v1Library, { redirected: true, url: "https://evil.com/a.excalidrawlib" }),
    );
    await expect(installLibraryFromUrl(excalidrawAPI, REQUEST)).resolves.toBe(false);
    expect(window.confirm).not.toHaveBeenCalled();
    expect(installedItems).toBeUndefined();
    expect(excalidrawAPI.updateScene.mock.calls[0][0].appState.errorMessage).toMatch(
      /redirected to a disallowed URL/,
    );
  });

  it("accepts a redirect that stays on the allowed host", async () => {
    fetch.mockResolvedValue(
      okResponse(v1Library, {
        redirected: true,
        url: "https://libraries.excalidraw.com/libraries/a/b-v2.excalidrawlib",
      }),
    );
    await expect(installLibraryFromUrl(excalidrawAPI, REQUEST)).resolves.toBe(true);
    expect(installedItems).toHaveLength(2);
  });
});

describe("useLibraryBinding and useLibraryInstalls", () => {
  it("does nothing with installs until the editor is ready", () => {
    createElectronAPI({ pending: [REQUEST] });
    renderHook(() => {
      useLibraryBinding({ excalidrawAPI: null });
      useLibraryInstalls({ excalidrawAPI: null });
    });
    expect(useHandleLibrary).toHaveBeenCalledWith(expect.objectContaining({ excalidrawAPI: null }));
    expect(window.electronAPI.onLibraryInstallRequested).not.toHaveBeenCalled();
    expect(window.electronAPI.takePendingLibraryInstalls).not.toHaveBeenCalled();
  });

  it("logs and survives when taking pending installs fails", async () => {
    createElectronAPI();
    window.electronAPI.takePendingLibraryInstalls.mockRejectedValue(new Error("ipc down"));
    renderHook(() => useLibraryInstalls({ excalidrawAPI }));
    await waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        "[useLibrary] Failed to process library installs:",
        expect.any(Error),
      ),
    );
    expect(excalidrawAPI.updateLibrary).not.toHaveBeenCalled();
  });

  it("resubscribes with the new editor when the editor remounts", async () => {
    createElectronAPI();
    const { rerender } = renderHook((props) => useLibraryInstalls(props), {
      initialProps: { excalidrawAPI },
    });
    const nextAPI = createExcalidrawAPI();
    rerender({ excalidrawAPI: nextAPI });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(window.electronAPI.onLibraryInstallRequested).toHaveBeenCalledTimes(2);

    window.electronAPI.takePendingLibraryInstalls.mockResolvedValue([REQUEST]);
    await act(async () => {
      await onInstallRequested({ sender: {} });
    });
    expect(nextAPI.updateLibrary).toHaveBeenCalledTimes(1);
    expect(excalidrawAPI.updateLibrary).not.toHaveBeenCalled();
  });
});
