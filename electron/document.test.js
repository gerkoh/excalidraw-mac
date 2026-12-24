import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  UNTITLED,
  formatWindowTitle,
  applyCurrentFileToWindow,
  applyReportedFile,
  createCurrentFileRecorder,
  isReadableFile,
  missingFileError,
  createOpenFileHandler,
  buildOpenRecentMenuItem,
} = require("./document");
const { isAllowedPath } = require("./fileService");

const createFakeWindow = ({ destroyed = false, minimized = false, macOS = true } = {}) => {
  const win = {
    isDestroyed: vi.fn(() => destroyed),
    isMinimized: vi.fn(() => minimized),
    restore: vi.fn(),
    focus: vi.fn(),
    setTitle: vi.fn(),
    webContents: { send: vi.fn() },
  };
  if (macOS) win.setRepresentedFilename = vi.fn();
  return win;
};

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("formatWindowTitle", () => {
  cases([
    ["null", null],
    ["undefined", undefined],
    ["empty string", ""],
    ["whitespace", "   "],
    ["a number", 42],
    ["an object", { path: "/a.excalidraw" }],
  ])("is Untitled for %s", (_label, value) => {
    expect(formatWindowTitle(value)).toBe(UNTITLED);
  });
});

describe("applyCurrentFileToWindow", () => {
  it("works on platforms without setRepresentedFilename", () => {
    const win = createFakeWindow({ macOS: false });
    expect(() => applyCurrentFileToWindow(win, "/a.excalidraw")).not.toThrow();
    expect(win.setTitle).toHaveBeenCalledWith("a");
  });

  it("does nothing for a destroyed window", () => {
    const win = createFakeWindow({ destroyed: true });
    applyCurrentFileToWindow(win, "/a.excalidraw");
    expect(win.setTitle).not.toHaveBeenCalled();
    expect(win.setRepresentedFilename).not.toHaveBeenCalled();
  });
});

describe("applyReportedFile", () => {
  it("accepts null as untitled", () => {
    const win = createFakeWindow();
    expect(applyReportedFile(win, null, isAllowedPath)).toBe(true);
    expect(win.setTitle).toHaveBeenCalledWith("Untitled");
    expect(win.setRepresentedFilename).toHaveBeenCalledWith("");
  });

  cases([
    ["undefined", undefined],
    ["a non-excalidraw path", "/etc/passwd"],
    ["an empty string", ""],
    ["a number", 7],
  ])("rejects %s without touching the window", (_label, value) => {
    const win = createFakeWindow();
    expect(applyReportedFile(win, value, isAllowedPath)).toBe(false);
    expect(win.setTitle).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalled();
  });

  it("returns false without throwing when there is no window", () => {
    expect(applyReportedFile(null, "/a.excalidraw", isAllowedPath)).toBe(false);
  });
});

describe("createCurrentFileRecorder", () => {
  it("leaves images out of Open Recent, quietly", () => {
    const store = { set: vi.fn() };
    const addRecentDocument = vi.fn();
    const record = createCurrentFileRecorder({ store, addRecentDocument, isAllowedPath });
    expect(record("/Users/me/plan.excalidraw.png")).toBe(false);
    expect(addRecentDocument).not.toHaveBeenCalled();
    expect(console.error).not.toHaveBeenCalled();
  });

  const setup = () => {
    const store = { set: vi.fn() };
    const addRecentDocument = vi.fn();
    const record = createCurrentFileRecorder({ store, addRecentDocument, isAllowedPath });
    return { store, addRecentDocument, record };
  };

  it("persists lastOpenedPath and adds the file to recent documents", () => {
    const { store, addRecentDocument, record } = setup();
    expect(record("/Users/me/diagram.excalidraw")).toBe(true);
    expect(store.set).toHaveBeenCalledTimes(1);
    expect(store.set).toHaveBeenCalledWith("lastOpenedPath", "/Users/me/diagram.excalidraw");
    expect(addRecentDocument).toHaveBeenCalledTimes(1);
    expect(addRecentDocument).toHaveBeenCalledWith("/Users/me/diagram.excalidraw");
  });

  cases([
    ["null", null],
    ["undefined", undefined],
    ["a non-excalidraw path", "/Users/me/notes.txt"],
    ["an empty string", ""],
    ["an object", { path: "/a.excalidraw" }],
  ])("ignores %s", (_label, value) => {
    const { store, addRecentDocument, record } = setup();
    expect(record(value)).toBe(false);
    expect(store.set).not.toHaveBeenCalled();
    expect(addRecentDocument).not.toHaveBeenCalled();
  });
});

describe("isReadableFile", () => {
  let tmpDir;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-test-"));
  });

  afterEach(() => {
    fs.chmodSync(tmpDir, 0o700);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it("is true for an existing file", () => {
    const filePath = path.join(tmpDir, "a.excalidraw");
    fs.writeFileSync(filePath, "{}");
    expect(isReadableFile(filePath)).toBe(true);
  });

  it("is false for a directory named like a drawing", () => {
    const dirPath = path.join(tmpDir, "folder.excalidraw");
    fs.mkdirSync(dirPath);
    expect(isReadableFile(dirPath)).toBe(false);
  });

  it.skipIf(process.getuid?.() === 0)("is false for a file without read permission", () => {
    const filePath = path.join(tmpDir, "locked.excalidraw");
    fs.writeFileSync(filePath, "{}");
    fs.chmodSync(filePath, 0o000);
    expect(isReadableFile(filePath)).toBe(false);
  });
});

describe("missingFileError", () => {
  it("names the file in the title and gives the full path in the content", () => {
    const { title, content } = missingFileError("/Users/me/old/diagram.excalidraw");
    expect(title).toBe('"diagram.excalidraw" can\'t be opened');
    expect(content).toContain("moved, renamed or deleted");
    expect(content).toContain("/Users/me/old/diagram.excalidraw");
  });
});

describe("createOpenFileHandler", () => {
  const FILE = "/Users/me/diagram.excalidraw";

  const setup = ({
    readable = true,
    storeReady = true,
    appReady = true,
    win = createFakeWindow(),
    tabCount = 1,
    alreadyOpen = false,
  } = {}) => {
    const deps = {
      isAllowedPath,
      isReadable: vi.fn(() => readable),
      showError: vi.fn(),
      isStoreReady: vi.fn(() => storeReady),
      recordCurrentFile: vi.fn(),
      getWindow: vi.fn(() => win),
      describeWindow: vi.fn(() => ({ tabCount, hasPath: () => alreadyOpen })),
      showTabLimit: vi.fn(() => Promise.resolve()),
      isAppReady: vi.fn(() => appReady),
      setPendingFile: vi.fn(),
      createWindow: vi.fn(),
    };
    return { deps, win, handle: createOpenFileHandler(deps) };
  };

  cases([null, undefined, "/Users/me/notes.txt", ""])(
    "ignores disallowed path %j",
    async (value) => {
      const { deps, handle } = setup();
      expect(await handle(value)).toBe("ignored");
      expect(deps.isReadable).not.toHaveBeenCalled();
      expect(deps.showError).not.toHaveBeenCalled();
      expect(deps.recordCurrentFile).not.toHaveBeenCalled();
      expect(deps.setPendingFile).not.toHaveBeenCalled();
      expect(deps.showTabLimit).not.toHaveBeenCalled();
    },
  );

  it("explains an image with no drawing inside instead of opening it", async () => {
    const { deps } = setup();
    const problem = { title: "no drawing", content: "export with Embed scene" };
    deps.isAllowedPath = () => true;
    deps.checkContent = vi.fn(async () => problem);
    const handleImage = createOpenFileHandler(deps);
    expect(await handleImage("/Users/me/photo.png")).toBe("unopenable");
    expect(deps.showError).toHaveBeenCalledWith("no drawing", "export with Embed scene");
    expect(deps.setPendingFile).not.toHaveBeenCalled();
    // a file that passes the check opens as before
    deps.checkContent = vi.fn(async () => null);
    expect(await createOpenFileHandler(deps)(FILE)).toBe("sent");
  });

  describe("missing file (e.g. a recent item that was moved or deleted)", () => {
    cases([
      ["with a window", {}],
      ["with all windows closed", { win: null }],
      ["while the app is launching", { storeReady: false, appReady: false, win: null }],
    ])("shows a native error %s", async (_label, options) => {
      const { deps, handle } = setup({ readable: false, ...options });
      expect(await handle(FILE)).toBe("missing");
      expect(deps.showError).toHaveBeenCalledTimes(1);
      expect(deps.showError).toHaveBeenCalledWith(
        missingFileError(FILE).title,
        missingFileError(FILE).content,
      );
    });
  });

  describe("app running with a window", () => {
    it("records the file and opens it in a new tab", async () => {
      const { deps, win, handle } = setup();
      expect(await handle(FILE)).toBe("sent");
      expect(deps.recordCurrentFile).toHaveBeenCalledWith(FILE);
      expect(win.webContents.send).toHaveBeenCalledTimes(1);
      expect(win.webContents.send).toHaveBeenCalledWith("open-file", FILE, "add");
      expect(deps.showTabLimit).not.toHaveBeenCalled();
      expect(deps.setPendingFile).not.toHaveBeenCalled();
      expect(deps.createWindow).not.toHaveBeenCalled();
    });

    it("shows the tab-limit popup at the cap and replaces nothing", async () => {
      const { deps, win, handle } = setup({ tabCount: 8 });
      expect(await handle(FILE)).toBe("full");
      expect(deps.showTabLimit).toHaveBeenCalledTimes(1);
      expect(deps.showTabLimit).toHaveBeenCalledWith(win);
      expect(win.webContents.send).not.toHaveBeenCalled();
      expect(deps.recordCurrentFile).not.toHaveBeenCalled();
      expect(deps.setPendingFile).not.toHaveBeenCalled();
      expect(deps.createWindow).not.toHaveBeenCalled();
    });

    it("focuses the window", async () => {
      const { win, handle } = setup();
      await handle(FILE);
      expect(win.focus).toHaveBeenCalledTimes(1);
      expect(win.restore).not.toHaveBeenCalled();
    });

    it("restores a minimized window", async () => {
      const { win, handle } = setup({ win: createFakeWindow({ minimized: true }) });
      await handle(FILE);
      expect(win.restore).toHaveBeenCalledTimes(1);
      expect(win.focus).toHaveBeenCalledTimes(1);
    });
  });

  describe("app running with all windows closed", () => {
    it("records the file, queues it as pending and reopens a window", async () => {
      const { deps, handle } = setup({ win: null });
      expect(await handle(FILE)).toBe("reopened");
      expect(deps.recordCurrentFile).toHaveBeenCalledWith(FILE);
      expect(deps.setPendingFile).toHaveBeenCalledWith(FILE);
      expect(deps.createWindow).toHaveBeenCalledTimes(1);
      expect(deps.showTabLimit).not.toHaveBeenCalled();
    });
  });

  describe("app still launching", () => {
    it("queues the file without recording when the store isn't ready", async () => {
      const { deps, handle } = setup({ storeReady: false, appReady: false, win: null });
      expect(await handle(FILE)).toBe("queued");
      expect(deps.setPendingFile).toHaveBeenCalledWith(FILE);
      expect(deps.recordCurrentFile).not.toHaveBeenCalled();
      expect(deps.createWindow).not.toHaveBeenCalled();
    });

    it("queues without creating a window when the store is ready but the app isn't", async () => {
      const { deps, handle } = setup({ appReady: false, win: null });
      expect(await handle(FILE)).toBe("queued");
      expect(deps.recordCurrentFile).toHaveBeenCalledWith(FILE);
      expect(deps.setPendingFile).toHaveBeenCalledWith(FILE);
      expect(deps.createWindow).not.toHaveBeenCalled();
    });
  });
});

describe("buildOpenRecentMenuItem", () => {
  it("is a recentDocuments submenu with Clear Menu", () => {
    expect(buildOpenRecentMenuItem()).toEqual({
      label: "Open Recent",
      role: "recentDocuments",
      submenu: [{ label: "Clear Menu", role: "clearRecentDocuments" }],
    });
  });
});
