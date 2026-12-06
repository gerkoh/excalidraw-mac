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

  it("clears the edited dot when the drawing becomes clean (auto-save finished)", () => {
    session.setDocumentState({ dirty: true, hasFilePath: true, hasContent: true });
    session.setDocumentState({ dirty: false, hasFilePath: true, hasContent: true });
    expect(win.setDocumentEdited).toHaveBeenLastCalledWith(false);
  });

  it("treats garbage from the renderer as clean", () => {
    session.setDocumentState("dirty");
    expect(session.getDocumentState().dirty).toBe(false);
    expect(win.setDocumentEdited).toHaveBeenLastCalledWith(false);
  });

  it("does not touch a destroyed window", () => {
    win.destroyed = true;
    session.setDocumentState(UNSAVED_UNTITLED);
    expect(win.setDocumentEdited).not.toHaveBeenCalled();
    expect(session.getDocumentState()).toEqual(UNSAVED_UNTITLED);
  });
});

describe("handleClose", () => {
  it("always prevents the first close so the renderer can save", () => {
    const { event } = requestClose();
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
  });

  it("asks the renderer for its final save, then closes once acknowledged", async () => {
    const { flow } = requestClose();
    await flushPromises();
    expect(sentChannels()).toEqual(["before-close"]);
    expect(win.close).not.toHaveBeenCalled();

    session.handleCloseAcknowledged();
    await flow;

    expect(win.close).toHaveBeenCalledTimes(1);
    expect(win.closed).toBe(true);
  });

  it("lets the close through after the handshake (no second prevent)", async () => {
    const { flow } = requestClose();
    await flushPromises();
    session.handleCloseAcknowledged();
    await flow;
    const event = closeEvent();
    await session.handleClose(event);
    expect(event.preventDefault).not.toHaveBeenCalled();
  });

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

  it("uses a 3 second timeout", () => {
    expect(CLOSE_ACK_TIMEOUT_MS).toBe(3000);
  });

  it("ignores a late acknowledgement after the timeout", async () => {
    requestClose();
    await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS);
    session.handleCloseAcknowledged();
    await flushPromises();
    expect(win.close).toHaveBeenCalledTimes(1);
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

  it("does not prompt for a titled drawing, even if dirty (it is saved on close)", async () => {
    session.setDocumentState({ dirty: true, hasFilePath: true, hasContent: true });
    requestClose();
    await flushPromises();
    expect(showMessageBox).not.toHaveBeenCalled();
    expect(sentChannels()).toEqual(["before-close"]);
  });

  describe("unsaved untitled drawing", () => {
    beforeEach(() => session.setDocumentState(UNSAVED_UNTITLED));

    it("prompts before asking for the final save", async () => {
      userChooses(DONT_SAVE);
      requestClose();
      await flushPromises();
      expect(showMessageBox).toHaveBeenCalledTimes(1);
      expect(showMessageBox.mock.invocationCallOrder[0]).toBeLessThan(
        win.webContents.send.mock.invocationCallOrder[0],
      );
    });

    it("Don't Save closes after the handshake", async () => {
      userChooses(DONT_SAVE);
      const { flow } = requestClose();
      await flushPromises();
      expect(sentChannels()).toEqual(["before-close"]);
      session.handleCloseAcknowledged();
      await flow;
      expect(win.closed).toBe(true);
      expect(onCloseCancelled).not.toHaveBeenCalled();
    });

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

    it("Save then cancelling the Save As dialog aborts the close", async () => {
      userChooses(SAVE);
      const { flow } = requestClose();
      await flushPromises();
      session.handleSaveAsResult(false);
      await flow;
      expect(win.close).not.toHaveBeenCalled();
      expect(sentChannels()).toEqual(["save-as-request"]);
      expect(onCloseCancelled).toHaveBeenCalledTimes(1);
    });

    it("the safety timeout never cuts off the prompt", async () => {
      let answer;
      showMessageBox.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve;
        }),
      );
      requestClose();
      await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS * 20);
      expect(win.close).not.toHaveBeenCalled();
      expect(sentChannels()).toEqual([]);

      answer({ response: CANCEL });
      await flushPromises();
      expect(win.close).not.toHaveBeenCalled();
    });

    it("the safety timeout never cuts off the Save As dialog, and starts only after it", async () => {
      userChooses(SAVE);
      requestClose();
      await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS * 20);
      expect(win.close).not.toHaveBeenCalled();

      session.handleSaveAsResult(true);
      await vi.advanceTimersByTimeAsync(CLOSE_ACK_TIMEOUT_MS - 1);
      expect(win.close).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(win.close).toHaveBeenCalledTimes(1);
    });

    it("a later close prompts again after a cancelled one", async () => {
      userChooses(CANCEL);
      await requestClose().flow;
      userChooses(DONT_SAVE);
      const { flow } = requestClose();
      await flushPromises();
      session.handleCloseAcknowledged();
      await flow;
      expect(showMessageBox).toHaveBeenCalledTimes(2);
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

    it("does not quit when the user cancels", async () => {
      quitting = true;
      session.setDocumentState(UNSAVED_UNTITLED);
      userChooses(CANCEL);
      await requestClose().flow;
      expect(quit).not.toHaveBeenCalled();
      expect(onCloseCancelled).toHaveBeenCalledTimes(1);
    });

    it("reads the quitting flag when the close finishes, not when it started", async () => {
      const { flow } = requestClose();
      await flushPromises();
      quitting = true;
      session.handleCloseAcknowledged();
      await flow;
      expect(quit).toHaveBeenCalledTimes(1);
    });
  });

  describe("renderer gone", () => {
    it("closes immediately without prompting or waiting when the renderer has crashed", async () => {
      session.setDocumentState(UNSAVED_UNTITLED);
      win.webContents.isCrashed.mockReturnValue(true);
      await requestClose().flow;
      expect(showMessageBox).not.toHaveBeenCalled();
      expect(sentChannels()).toEqual([]);
      expect(win.closed).toBe(true);
    });

    it("closes immediately when webContents is already destroyed", async () => {
      win.webContents.isDestroyed.mockReturnValue(true);
      await requestClose().flow;
      expect(win.closed).toBe(true);
    });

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

    it("is harmless when nothing is pending", () => {
      expect(() => session.handleRendererGone()).not.toThrow();
    });
  });
});

describe("per-window isolation", () => {
  it("an acknowledgement for one window does not close another", async () => {
    const otherWin = createFakeWindow();
    const other = createSession(otherWin);

    const closingFirst = requestClose();
    const otherEvent = closeEvent();
    const closingOther = other.handleClose(otherEvent);
    await flushPromises();

    other.handleCloseAcknowledged();
    await closingOther;
    expect(otherWin.closed).toBe(true);
    expect(win.close).not.toHaveBeenCalled();

    session.handleCloseAcknowledged();
    await closingFirst.flow;
    expect(win.closed).toBe(true);
  });

  it("document state is per window", () => {
    const other = createSession(createFakeWindow());
    session.setDocumentState(UNSAVED_UNTITLED);
    expect(other.getDocumentState().dirty).toBe(false);
  });

  it("a recreated window starts fresh, even after the previous one closed", async () => {
    session.setDocumentState(UNSAVED_UNTITLED);
    userChooses(DONT_SAVE);
    const { flow } = requestClose();
    await flushPromises();
    session.handleCloseAcknowledged();
    await flow;

    const nextWin = createFakeWindow();
    const next = createSession(nextWin);
    expect(next.getDocumentState().dirty).toBe(false);
    const event = closeEvent();
    const closing = next.handleClose(event);
    expect(event.preventDefault).toHaveBeenCalledTimes(1);
    await flushPromises();
    next.handleCloseAcknowledged();
    await closing;
    expect(nextWin.closed).toBe(true);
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

  it("asks about every dirty untitled tab, showing that tab first", async () => {
    activateOnRequest();
    session.setDocumentState(twoUnsaved());
    userChooses(DONT_SAVE);
    const { flow } = requestClose();
    await flushPromises();
    expect(showMessageBox).toHaveBeenCalledTimes(2);
    expect(sentChannels()).toEqual(["activate-tab", "before-close"]);
    session.handleCloseAcknowledged();
    await flow;
    expect(win.closed).toBe(true);
  });

  it("stops on Cancel and leaves the later tabs unasked", async () => {
    activateOnRequest();
    session.setDocumentState(twoUnsaved());
    userChooses(CANCEL);
    await requestClose().flow;
    expect(showMessageBox).toHaveBeenCalledTimes(1);
    expect(win.close).not.toHaveBeenCalled();
    expect(sentChannels()).not.toContain("before-close");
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

    it("on quit with nothing saved, stores an empty session", async () => {
      quitting = true;
      session.setDocumentState({ activeTabId: "a", tabs: [unsavedTab("a")] });
      userChooses(DONT_SAVE);
      await finishClose();
      expect(persistOpenTabs).toHaveBeenCalledWith({ tabs: [], activeIndex: 0 });
    });

    it("on window close, stores only the active file", async () => {
      session.setDocumentState({
        activeTabId: "b",
        tabs: [savedTab("a", "/a.excalidraw"), savedTab("b", "/b.excalidraw")],
      });
      await finishClose();
      expect(persistOpenTabs).toHaveBeenCalledWith({
        tabs: [{ filePath: "/b.excalidraw" }],
        activeIndex: 0,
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
