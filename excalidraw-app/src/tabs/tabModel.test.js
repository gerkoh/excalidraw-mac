import { describe, it, expect } from "vitest";
import { MAX_TABS } from "../../../electron/tabSession.js";
import {
  addBlankTab,
  addPathTab,
  blankSession,
  closeTab,
  sessionFromFiles,
  tabLabel,
  updateTabState,
  selectAdjacentTab,
  selectTabByNumber,
  markLoaded,
  withActiveLoaded,
  toSessionReport,
} from "./tabModel";

const fileState = (filePath) => ({ filePath, hasFilePath: true, dirty: false, hasContent: true });

describe("tabLabel", () => {
  it("uses the file name without the extension", () => {
    expect(tabLabel("/Users/me/diagram.excalidraw")).toBe("diagram");
    expect(tabLabel("/Users/me/a.b.excalidraw")).toBe("a.b");
  });

  it("is Untitled when there is no file", () => {
    expect(tabLabel(null)).toBe("Untitled");
    expect(tabLabel("")).toBe("Untitled");
    expect(tabLabel("   ")).toBe("Untitled");
  });
});

describe("tab session", () => {
  it("starts from files with the requested one active", () => {
    const session = sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 1);
    expect(session.tabs.map((tab) => tab.initialFilePath)).toEqual([
      "/a.excalidraw",
      "/b.excalidraw",
    ]);
    expect(session.activeId).toBe(session.tabs[1].id);
    expect(session.tabs[1].filePath).toBeNull();
  });

  it("adds a blank tab and selects it, until the cap", () => {
    let session = blankSession();
    session = addBlankTab(session);
    expect(session.tabs).toHaveLength(2);
    expect(session.activeId).toBe(session.tabs[1].id);
    expect(session.tabs[1].initialFilePath).toBeNull();

    while (session.tabs.length < MAX_TABS) session = addBlankTab(session);
    const atCap = addBlankTab(session);
    expect(atCap).toBe(session);
    expect(atCap.tabs).toHaveLength(MAX_TABS);
  });

  it("focuses a path that is already open instead of opening it twice", () => {
    let session = sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 0);
    session = updateTabState(session, session.tabs[1].id, fileState("/b.excalidraw"));
    const result = addPathTab(session, "/b.excalidraw");
    expect(result.mode).toBe("focus");
    expect(result.session.tabs).toHaveLength(2);
    expect(result.session.activeId).toBe(session.tabs[1].id);
  });

  it("adds a path while there is room and reports a full window at the cap", () => {
    let session = blankSession();
    const added = addPathTab(session, "/new.excalidraw");
    expect(added.mode).toBe("add");
    expect(added.session.tabs).toHaveLength(2);
    expect(added.session.tabs[1].initialFilePath).toBe("/new.excalidraw");

    while (session.tabs.length < MAX_TABS) session = addBlankTab(session);
    const blocked = addPathTab(session, "/ninth.excalidraw");
    expect(blocked.mode).toBe("full");
    expect(blocked.session).toBe(session);
  });

  it("closes a tab and selects the neighbour when the active one goes", () => {
    const session = sessionFromFiles(["/a.excalidraw", "/b.excalidraw", "/c.excalidraw"], 1);
    const closed = closeTab(session, session.tabs[1].id);
    expect(closed.tabs.map((tab) => tab.initialFilePath)).toEqual([
      "/a.excalidraw",
      "/c.excalidraw",
    ]);
    expect(closed.activeId).toBe(session.tabs[2].id);
  });

  it("keeps the active tab when a different one is closed", () => {
    const session = sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 0);
    const closed = closeTab(session, session.tabs[1].id);
    expect(closed.activeId).toBe(session.tabs[0].id);
    expect(closed.tabs).toHaveLength(1);
  });

  it("ignores a state report that changes nothing", () => {
    const session = blankSession();
    const next = updateTabState(session, session.activeId, {
      filePath: null,
      dirty: false,
      hasContent: false,
    });
    expect(next).toBe(session);
  });
});

describe("tab shortcuts", () => {
  const three = () => sessionFromFiles(["/a.excalidraw", "/b.excalidraw", "/c.excalidraw"], 0);
  const activeIndex = (session) => session.tabs.findIndex((tab) => tab.id === session.activeId);

  it("moves to the next and previous tab, wrapping around", () => {
    const session = three();
    expect(activeIndex(selectAdjacentTab(session, 1))).toBe(1);
    expect(activeIndex(selectAdjacentTab(session, -1))).toBe(2);
    const last = { ...session, activeId: session.tabs[2].id };
    expect(activeIndex(selectAdjacentTab(last, 1))).toBe(0);
  });

  it("leaves a single tab alone", () => {
    const session = blankSession();
    expect(selectAdjacentTab(session, 1)).toBe(session);
  });

  it("jumps to a numbered tab, with 9 meaning the last tab", () => {
    const session = three();
    expect(activeIndex(selectTabByNumber(session, 2))).toBe(1);
    expect(activeIndex(selectTabByNumber(session, 9))).toBe(2);
    // no such tab, or already there: nothing changes
    expect(selectTabByNumber(session, 5)).toBe(session);
    expect(selectTabByNumber(session, 1)).toBe(session);
  });
});

describe("background tabs load when first shown", () => {
  it("restored tabs start unloaded, and only the active one is loaded", () => {
    const session = withActiveLoaded(
      sessionFromFiles(["/a.excalidraw", "/b.excalidraw", "/c.excalidraw"], 1),
    );
    expect(session.tabs.map((tab) => tab.loaded)).toEqual([false, true, false]);
  });

  it("markLoaded keeps the same session when the tab is already loaded", () => {
    const session = withActiveLoaded(sessionFromFiles(["/a.excalidraw"], 0));
    expect(markLoaded(session, session.tabs[0].id)).toBe(session);
    expect(markLoaded(session, "no-such-tab")).toBe(session);
  });

  it("a tab stays loaded after another one is selected", () => {
    let session = withActiveLoaded(sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 0));
    session = withActiveLoaded(selectTabByNumber(session, 2));
    expect(session.tabs.map((tab) => tab.loaded)).toEqual([true, true]);
  });

  it("reports an unloaded tab by the file it will load, with nothing unsaved", () => {
    const session = withActiveLoaded(sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 0));
    const [, background] = toSessionReport(session).tabs;
    expect(background).toEqual({
      id: session.tabs[1].id,
      filePath: "/b.excalidraw",
      dirty: false,
      hasFilePath: true,
      hasContent: true,
    });
  });

  it("reports a loaded tab whose file never loaded as untitled, as before", () => {
    const session = withActiveLoaded(sessionFromFiles(["/missing.excalidraw"], 0));
    expect(toSessionReport(session).tabs[0]).toMatchObject({ filePath: null, hasFilePath: false });
  });

  it("focuses an unloaded tab of the same file instead of opening it twice", () => {
    const session = withActiveLoaded(sessionFromFiles(["/a.excalidraw", "/b.excalidraw"], 0));
    const result = addPathTab(session, "/b.excalidraw");
    expect(result.mode).toBe("focus");
    expect(result.session.activeId).toBe(session.tabs[1].id);
  });
});
