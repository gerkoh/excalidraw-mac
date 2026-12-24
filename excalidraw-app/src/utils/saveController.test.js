import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import {
  createSaveController,
  resolveDebounceMs,
  resolveIntervalMs,
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  DEFAULT_AUTOSAVE_INTERVAL_MS,
} from "./saveController";
import { cases } from "../../../test/cases.js";

const DEBOUNCE_MS = 1000;
const PATH = "/drawings/a.excalidraw";
const OTHER_PATH = "/drawings/b.excalidraw";

// a write whose completion the test controls
const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

const snapshot = (key, hasContent = true) => ({ key, hasContent });

let writeFile;
let saveFileDialog;
let onStateChange;
let scene; // what serialize() returns right now
let serialize;
let saver;

const setup = () => {
  writeFile = vi.fn(() => Promise.resolve(true));
  saveFileDialog = vi.fn(() => Promise.resolve(null));
  onStateChange = vi.fn();
  scene = "scene-0";
  serialize = vi.fn(() => scene);
  saver = createSaveController({ writeFile, saveFileDialog, onStateChange });
  saver.setSerializer(serialize);
  saver.setDebounceMs(DEBOUNCE_MS);
  // most tests check the pause-then-save rule alone; "spaced auto-save" covers the interval
  saver.setIntervalMs(0);
};

// a document that has been opened and baselined by its first onChange
const openDocument = (filePath = PATH, key = "loaded") => {
  saver.startDocument(filePath);
  saver.observe(snapshot(key));
};

// lets pending promise callbacks (write completions, follow-up saves) run
const flush = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "error").mockImplementation(() => {});
  setup();
});

afterEach(() => {
  saver.dispose();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("resolveDebounceMs", () => {
  cases([
    [{ autoSaveDebounceMs: 500 }, 500],
    [{ autoSaveDebounceMs: 0 }, 0],
    [{ autoSaveDebounceMs: 2000, autoSaveCheckIntervalMs: 500 }, 2000],
  ])("uses a valid config value (%j)", (config, expected) => {
    expect(resolveDebounceMs(config)).toBe(expected);
  });

  it("defaults to 2000ms", () => {
    expect(DEFAULT_AUTOSAVE_DEBOUNCE_MS).toBe(2000);
  });
});

describe("resolveIntervalMs", () => {
  cases([
    ["null config", null],
    ["missing key", {}],
    ["negative", { autoSaveIntervalMs: -1 }],
    ["a string", { autoSaveIntervalMs: "30000" }],
  ])("falls back to the default for %s", (_label, config) => {
    expect(resolveIntervalMs(config)).toBe(DEFAULT_AUTOSAVE_INTERVAL_MS);
  });

  it("defaults to 30 seconds", () => {
    expect(DEFAULT_AUTOSAVE_INTERVAL_MS).toBe(30000);
  });
});

describe("spaced auto-save (at most one save per interval, none waiting longer)", () => {
  const INTERVAL_MS = 10000;
  beforeEach(() => {
    saver.setIntervalMs(INTERVAL_MS);
    openDocument();
  });

  it("nonstop editing is still saved, once per interval", async () => {
    // an edit every half second for 25 s: the pause rule alone would never save
    for (let i = 0; i < 50; i++) {
      saver.observe(snapshot(`edit-${i}`));
      await vi.advanceTimersByTimeAsync(500);
    }
    expect(writeFile).toHaveBeenCalledTimes(2);
  });

  it("10 edits 3 s apart over 30 s are 4 saves, not 10", async () => {
    for (let i = 0; i < 10; i++) {
      saver.observe(snapshot(`edit-${i}`));
      await vi.advanceTimersByTimeAsync(3000);
    }
    await vi.advanceTimersByTimeAsync(INTERVAL_MS);
    expect(writeFile).toHaveBeenCalledTimes(4);
  });

  it("a failed save doesn't hold the next one back", async () => {
    writeFile.mockResolvedValueOnce(false);
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    saver.observe(snapshot("edit-2"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(writeFile).toHaveBeenCalledTimes(2);
  });
});

describe("initial state", () => {
  it("is an untitled, clean, empty drawing", () => {
    expect(saver.getState()).toEqual({
      filePath: null,
      hasFilePath: false,
      dirty: false,
      hasContent: false,
    });
  });

  it("does not report anything until something happens", () => {
    expect(onStateChange).not.toHaveBeenCalled();
  });
});

describe("no save after open / new without edits", () => {
  it("startDocument cancels a pending auto-save of the previous drawing", async () => {
    openDocument();
    saver.observe(snapshot("edited"));
    saver.startDocument(OTHER_PATH);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("debounced auto-save", () => {
  beforeEach(() => openDocument());

  it("does not reset the debounce for onChange calls without an edit", async () => {
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS - 100);
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(100);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });
});

describe("untitled drawings", () => {
  beforeEach(() => openDocument(null, "empty"));

  it("save() resolves false without writing or serializing", async () => {
    await expect(saver.save()).resolves.toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
    expect(serialize).not.toHaveBeenCalled();
  });
});

describe("coalescing: a save is never dropped", () => {
  beforeEach(() => openDocument());

  it("an edit during an in-flight save gets exactly one follow-up save with the latest scene", async () => {
    const first = deferred();
    writeFile.mockReturnValueOnce(first.promise);

    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(writeFile).toHaveBeenCalledTimes(1);

    scene = "scene-2";
    saver.observe(snapshot("edit-2"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(writeFile).toHaveBeenCalledTimes(1); // still waiting for the first

    first.resolve(true);
    await flush();

    expect(writeFile).toHaveBeenCalledTimes(2);
    expect(writeFile).toHaveBeenLastCalledWith(PATH, "scene-2");
  });

  it("a thrown write doesn't wedge the pipeline", async () => {
    writeFile.mockRejectedValueOnce(new Error("ipc down"));
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(console.error).toHaveBeenCalledWith(
      "[saveController] ❌ Save failed:",
      PATH,
      expect.any(Error),
    );
    await expect(saver.save()).resolves.toBe(true);
  });

  it("a follow-up queued for the old drawing is dropped when a new drawing starts", async () => {
    const first = deferred();
    writeFile.mockReturnValueOnce(first.promise);
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    saver.observe(snapshot("edit-2"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS); // queues a follow-up

    saver.startDocument(OTHER_PATH);
    saver.observe(snapshot("other-loaded"));
    first.resolve(true);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);

    expect(writeFile).toHaveBeenCalledTimes(1);
    expect(saver.getState().dirty).toBe(false);
  });
});

describe("explicit save()", () => {
  it("resolves false when the write reports failure", async () => {
    openDocument();
    writeFile.mockResolvedValueOnce(false);
    await expect(saver.save()).resolves.toBe(false);
    expect(console.error).toHaveBeenCalledWith("[saveController] ❌ Save returned failure:", PATH);
  });

  it("resolves false when no serializer has been set yet", async () => {
    const fresh = createSaveController({ writeFile, saveFileDialog, onStateChange });
    fresh.startDocument(PATH);
    await expect(fresh.save()).resolves.toBe(false);
    expect(writeFile).not.toHaveBeenCalled();
  });
});

describe("saveIfChanged(): closing a tab or quitting", () => {
  const view = (key, viewKey, hasContent = true) => ({ key, viewKey, hasContent });

  it("writes nothing for a drawing that was opened and left alone", async () => {
    saver.startDocument(PATH);
    saver.observe(view("loaded", "0|0|1"));
    await expect(saver.saveIfChanged()).resolves.toBe(true);
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("writes nothing more once the moved view has been saved", async () => {
    saver.startDocument(PATH);
    saver.observe(view("loaded", "0|0|1"));
    saver.observe(view("loaded", "50|0|1"));
    await saver.saveIfChanged();
    await saver.saveIfChanged();
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  it("waits for a save already in flight", async () => {
    saver.startDocument(PATH);
    saver.observe(view("loaded", "0|0|1"));
    saver.observe(view("edited", "0|0|1"));
    const write = deferred();
    writeFile.mockReturnValueOnce(write.promise);
    const running = saver.save();
    let settled = false;
    const closing = saver.saveIfChanged().then(() => {
      settled = true;
    });
    await flush();
    expect(settled).toBe(false);
    write.resolve(true);
    await Promise.all([running, closing]);
    expect(writeFile).toHaveBeenCalledTimes(1);
  });

  it("writes again when a failed save left the edit unsaved", async () => {
    saver.startDocument(PATH);
    saver.observe(view("loaded", "0|0|1"));
    saver.observe(view("edited", "0|0|1"));
    writeFile.mockResolvedValueOnce(false);
    await saver.save();
    await expect(saver.saveIfChanged()).resolves.toBe(true);
    expect(writeFile).toHaveBeenCalledTimes(2);
  });
});

describe("dirty state", () => {
  const dirtyReports = () => onStateChange.mock.calls.map(([state]) => state.dirty);

  it("reports each transition exactly once", async () => {
    openDocument();
    onStateChange.mockClear();
    saver.observe(snapshot("edit-1"));
    saver.observe(snapshot("edit-2"));
    saver.observe(snapshot("edit-3"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(dirtyReports()).toEqual([true, false]);
  });

  it("stays dirty if an edit lands while the save is in flight, until the follow-up saves", async () => {
    openDocument();
    const first = deferred();
    writeFile.mockReturnValueOnce(first.promise);
    saver.observe(snapshot("edit-1"));
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);

    saver.observe(snapshot("edit-2"));
    first.resolve(true);
    await flush();
    expect(saver.getState().dirty).toBe(true);

    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(saver.getState().dirty).toBe(false);
  });

  it("reports the full state shape", () => {
    openDocument(PATH, "loaded");
    expect(onStateChange).toHaveBeenLastCalledWith({
      filePath: PATH,
      hasFilePath: true,
      dirty: false,
      hasContent: true,
    });
  });
});

describe("saveAs()", () => {
  beforeEach(() => openDocument(null, "empty"));

  it("does not write through writeFile (the dialog handler writes the file)", async () => {
    saveFileDialog.mockResolvedValue(OTHER_PATH);
    await saver.saveAs();
    expect(writeFile).not.toHaveBeenCalled();
  });

  it("keeps everything as it was when the dialog is cancelled", async () => {
    saver.observe(snapshot("edit-1"));
    await expect(saver.saveAs()).resolves.toBeNull();
    expect(saver.getState()).toEqual({
      filePath: null,
      hasFilePath: false,
      dirty: true,
      hasContent: true,
    });
  });

  it("resolves null and logs when the dialog throws", async () => {
    saveFileDialog.mockRejectedValue(new Error("ipc down"));
    await expect(saver.saveAs()).resolves.toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[saveController] ❌ Save As failed:",
      expect.any(Error),
    );
  });

  it("stays dirty and auto-saves to the new path if edited while the dialog was open", async () => {
    const dialog = deferred();
    saveFileDialog.mockReturnValue(dialog.promise);
    const saving = saver.saveAs();
    saver.observe(snapshot("edit-during-dialog"));
    dialog.resolve(OTHER_PATH);
    await saving;

    expect(saver.getState().dirty).toBe(true);
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS);
    expect(writeFile).toHaveBeenCalledWith(OTHER_PATH, "scene-0");
    expect(saver.getState().dirty).toBe(false);
  });

  it("from a titled drawing, cancels the pending auto-save of the old file", async () => {
    openDocument(PATH);
    saver.observe(snapshot("edit-1"));
    saveFileDialog.mockResolvedValue(OTHER_PATH);
    await saver.saveAs();
    await vi.advanceTimersByTimeAsync(DEBOUNCE_MS * 5);
    expect(writeFile).not.toHaveBeenCalled();
    expect(saver.getState().filePath).toBe(OTHER_PATH);
  });
});

describe("saveTo()", () => {
  beforeEach(() => openDocument(null, "empty"));

  it("writes the scene to the given path and adopts it, without a dialog", async () => {
    saver.observe(snapshot("edit-1"));
    await expect(saver.saveTo(OTHER_PATH)).resolves.toBe(OTHER_PATH);
    expect(writeFile).toHaveBeenCalledWith(OTHER_PATH, "scene-0");
    expect(saveFileDialog).not.toHaveBeenCalled();
    expect(saver.getState()).toEqual({
      filePath: OTHER_PATH,
      hasFilePath: true,
      dirty: false,
      hasContent: true,
    });
  });
});
