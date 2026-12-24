import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { createWindowSession, CLOSE_ACK_TIMEOUT_MS } = require("./windowSession");

const SAVE = 0;
const DONT_SAVE = 1;
const CANCEL = 2;

const UNSAVED_UNTITLED = { dirty: true, hasFilePath: false, hasContent: true };

// minimal BrowserWindow stand-in; close() re-emits "close" like Electron does
const createFakeWindow = () => {
  const win = {
    destroyed: false,
    minimized: false,
    closed: false,
    closeHandler: null,
    webContents: {
      send: vi.fn(),
      isDestroyed: vi.fn(() => false),
      isCrashed: vi.fn(() => false),
    },
    isDestroyed: vi.fn(() => win.destroyed),
    isMinimized: vi.fn(() => win.minimized),
    restore: vi.fn(() => {
      win.minimized = false;
    }),
    show: vi.fn(),
    setDocumentEdited: vi.fn(),
    close: vi.fn(() => {
      const event = closeEvent();
      win.closeHandler?.(event);
      if (!event.preventDefault.mock.calls.length) win.closed = true;
    }),
  };
  return win;
};

const closeEvent = () => ({ preventDefault: vi.fn() });

let win;
let showMessageBox;
let quitting;
let onCloseCancelled;
let quit;
let session;

const createSession = (targetWin = win) => {
  const created = createWindowSession({
    win: targetWin,
    showMessageBox,
    isQuitting: () => quitting,
    onCloseCancelled,
    quit,
  });
  targetWin.closeHandler = (event) => created.handleClose(event);
  return created;
};

// the user picks this button in the "Save changes?" sheet
const userChooses = (response) => showMessageBox.mockResolvedValue({ response });

const sentChannels = (targetWin = win) =>
  targetWin.webContents.send.mock.calls.map(([channel]) => channel);

// starts a close as the user would (close button / ⌘W) and returns the flow's promise
const requestClose = () => {
  const event = closeEvent();
  const flow = session.handleClose(event);
  return { event, flow };
};

const flushPromises = () => vi.advanceTimersByTimeAsync(0);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  win = createFakeWindow();
  showMessageBox = vi.fn(() => Promise.resolve({ response: CANCEL }));
  quitting = false;
  onCloseCancelled = vi.fn();
  quit = vi.fn();
  session = createSession();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("document state", () => {
  it("starts clean", () => {
    expect(session.getDocumentState()).toEqual({
      dirty: false,
      hasFilePath: false,
      hasContent: false,
    });
  });

  it("stores the normalized state and sets the edited dot", () => {
    session.setDocumentState({ dirty: true, hasFilePath: true, hasContent: true, junk: 1 });
    expect(session.getDocumentState()).toEqual({
      dirty: true,
      hasFilePath: true,
      hasContent: true,
    });
    expect(win.setDocumentEdited).toHaveBeenLastCalledWith(true);
  });

  it("does not touch a destroyed window", () => {
    win.destroyed = true;
    session.setDocumentState(UNSAVED_UNTITLED);
    expect(win.setDocumentEdited).not.toHaveBeenCalled();
    expect(session.getDocumentState()).toEqual(UNSAVED_UNTITLED);
  });
});

describe("handleClose", () => {
  it("force-closes after the timeout if the renderer never acknowledges", async () => {
    requestClose();
    await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS - 1);
    expect(win.close).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalledWith(
      "[main] Close not acknowledged in time, forcing close",
    );
  });

  it("does not fire the timeout after an acknowledgement", async () => {
    requestClose();
    await flushPromises();
    session.handleCloseAcknowledged();
    await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS * 2);
    expect(win.close).toHaveBeenCalledTimes(1);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it("ignores repeated close requests while the close is in progress", async () => {
    requestClose();
    const second = requestClose();
    expect(second.event.preventDefault).toHaveBeenCalledTimes(1);
    await flushPromises();
    expect(sentChannels()).toEqual(["before-close"]);
  });

  describe("unsaved untitled drawing", () => {
    beforeEach(() => session.setDocumentState(UNSAVED_UNTITLED));

    it("Cancel keeps the window open, sends nothing and cancels any quit", async () => {
      userChooses(CANCEL);
      const { flow } = requestClose();
      await flow;
      expect(win.close).not.toHaveBeenCalled();
      expect(sentChannels()).toEqual([]);
      expect(onCloseCancelled).toHaveBeenCalledTimes(1);
    });

    it("Save runs Save As, then the final save, then closes", async () => {
      userChooses(SAVE);
      const { flow } = requestClose();
      await flushPromises();
      expect(sentChannels()).toEqual(["save-as-request"]);

      session.handleSaveAsResult(true);
      await flushPromises();
      expect(sentChannels()).toEqual(["save-as-request", "before-close"]);

      session.handleCloseAcknowledged();
      await flow;
      expect(win.closed).toBe(true);
    });

    it("keeps the window open (and logs) if the prompt fails", async () => {
      showMessageBox.mockRejectedValue(new Error("dialog failed"));
      await requestClose().flow;
      expect(win.close).not.toHaveBeenCalled();
      expect(onCloseCancelled).toHaveBeenCalledTimes(1);
      expect(console.error).toHaveBeenCalled();
    });

    it("a close while a reload prompt is open is ignored and cancels the quit", async () => {
      showMessageBox.mockReturnValue(new Promise(() => {}));
      session.prepareToDiscardContents();
      await flushPromises();

      const { event, flow } = requestClose();
      await flow;

      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(showMessageBox).toHaveBeenCalledTimes(1);
      expect(onCloseCancelled).toHaveBeenCalledTimes(1);
      expect(win.close).not.toHaveBeenCalled();
    });
  });

  describe("quitting (⌘Q)", () => {
    it("restarts the quit after closing, since preventing close cancelled it", async () => {
      quitting = true;
      const { flow } = requestClose();
      await flushPromises();
      session.handleCloseAcknowledged();
      await flow;
      expect(quit).toHaveBeenCalledTimes(1);
      expect(quit.mock.invocationCallOrder[0]).toBeGreaterThan(
        win.close.mock.invocationCallOrder[0],
      );
    });

    it("does not quit after a plain window close", async () => {
      const { flow } = requestClose();
      await flushPromises();
      session.handleCloseAcknowledged();
      await flow;
      expect(quit).not.toHaveBeenCalled();
    });
  });

  describe("renderer gone", () => {
    it("stops waiting for the final save when the renderer dies", async () => {
      const { flow } = requestClose();
      await flushPromises();
      session.handleRendererGone();
      await flow;
      expect(win.closed).toBe(true);
    });

    it("aborts the close if the renderer dies during Save As; the next close goes through", async () => {
      session.setDocumentState(UNSAVED_UNTITLED);
      userChooses(SAVE);
      const { flow } = requestClose();
      await flushPromises();
      session.handleRendererGone();
      await flow;
      expect(win.close).not.toHaveBeenCalled();

      win.webContents.isCrashed.mockReturnValue(true);
      await requestClose().flow;
      expect(win.closed).toBe(true);
    });
  });
});

const savedTab = (id, filePath, overrides = {}) => ({
  id,
  filePath,
  dirty: false,
  hasFilePath: true,
  hasContent: true,
  ...overrides,
});

const unsavedTab = (id) => ({
  id,
  filePath: null,
  dirty: true,
  hasFilePath: false,
  hasContent: true,
});

describe("several tabs", () => {
  const twoUnsaved = () => ({
    activeTabId: "a",
    tabs: [unsavedTab("a"), unsavedTab("b")],
  });

  // the renderer shows the tab main asked for before the sheet
  const activateOnRequest = () => {
    win.webContents.send.mockImplementation((channel, tabId) => {
      if (channel !== "activate-tab") return;
      const current = session.getSessionState();
      session.setDocumentState({ ...current, activeTabId: tabId });
    });
  };

  it("sets the edited dot when any tab is dirty, and reports the active tab as the document", () => {
    session.setDocumentState({
      activeTabId: "a",
      tabs: [savedTab("a", "/a.excalidraw"), unsavedTab("b")],
    });
    expect(win.setDocumentEdited).toHaveBeenLastCalledWith(true);
    expect(session.getDocumentState()).toEqual({
      dirty: false,
      hasFilePath: true,
      hasContent: true,
    });
    expect(session.getActiveFilePath()).toBe("/a.excalidraw");
    expect(session.getTabCount()).toBe(2);
    expect(session.hasPath("/a.excalidraw")).toBe(true);
    expect(session.hasPath("/missing.excalidraw")).toBe(false);
  });

  it("runs Save As for the tab that needs it", async () => {
    activateOnRequest();
    session.setDocumentState(twoUnsaved());
    showMessageBox
      .mockResolvedValueOnce({ response: DONT_SAVE })
      .mockResolvedValueOnce({ response: SAVE });
    const { flow } = requestClose();
    await flushPromises();
    expect(win.webContents.send).toHaveBeenCalledWith("save-as-request", "b");
    session.handleSaveAsResult(false);
    await flow;
    expect(win.close).not.toHaveBeenCalled();
  });

  describe("what gets written", () => {
    let persistOpenTabs;

    beforeEach(() => {
      persistOpenTabs = vi.fn();
      session = createWindowSession({
        win,
        showMessageBox,
        isQuitting: () => quitting,
        onCloseCancelled,
        quit,
        persistOpenTabs,
      });
      win.closeHandler = (event) => session.handleClose(event);
    });

    const finishClose = async () => {
      const { flow } = requestClose();
      await flushPromises();
      session.handleCloseAcknowledged();
      await flow;
    };

    it("on quit before the renderer has reported, leaves the stored session alone", async () => {
      quitting = true;
      await finishClose();
      expect(persistOpenTabs).not.toHaveBeenCalled();
    });

    it("on quit, stores every saved tab and drops the untitled one", async () => {
      activateOnRequest();
      quitting = true;
      session.setDocumentState({
        activeTabId: "b",
        tabs: [savedTab("a", "/a.excalidraw"), savedTab("b", "/b.excalidraw"), unsavedTab("c")],
      });
      userChooses(DONT_SAVE);
      await finishClose();
      expect(persistOpenTabs).toHaveBeenCalledTimes(1);
      expect(persistOpenTabs).toHaveBeenCalledWith({
        tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
        activeIndex: 1,
      });
    });

    it("on window close of a blank tab, does not touch the stored session", async () => {
      session.setDocumentState({
        activeTabId: "b",
        tabs: [savedTab("a", "/a.excalidraw"), unsavedTab("b")],
      });
      userChooses(DONT_SAVE);
      await finishClose();
      expect(persistOpenTabs).not.toHaveBeenCalled();
    });
  });

  it("close-tab on the last tab tells the caller to close the window instead", async () => {
    session.setDocumentState({ activeTabId: "a", tabs: [unsavedTab("a")] });
    expect(await session.confirmCloseTab("a")).toBe("window");
    expect(showMessageBox).not.toHaveBeenCalled();
  });

  it("close-tab asks only about that tab, then allows removing it", async () => {
    activateOnRequest();
    session.setDocumentState(twoUnsaved());
    userChooses(DONT_SAVE);
    expect(await session.confirmCloseTab("b")).toBe(true);
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(sentChannels()).toEqual(["activate-tab"]);
  });

  it("close-tab Cancel keeps the tab", async () => {
    session.setDocumentState(twoUnsaved());
    userChooses(CANCEL);
    expect(await session.confirmCloseTab("a")).toBe(false);
  });

  it("reload asks about every dirty untitled tab and stores the full set", async () => {
    const persistOpenTabs = vi.fn();
    session = createWindowSession({
      win,
      showMessageBox,
      isQuitting: () => false,
      onCloseCancelled,
      quit,
      persistOpenTabs,
    });
    session.setDocumentState({
      activeTabId: "a",
      tabs: [savedTab("a", "/a.excalidraw"), savedTab("b", "/b.excalidraw")],
    });
    const prepared = session.prepareToDiscardContents();
    await flushPromises();
    session.handleCloseAcknowledged();
    expect(await prepared).toBe(true);
    expect(persistOpenTabs).toHaveBeenCalledWith({
      tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
      activeIndex: 0,
    });
  });
});
