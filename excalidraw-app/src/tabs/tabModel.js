import { canAddTab } from "../../../electron/tabSession.js";

let sequence = 0;

export const createTabId = () => {
  sequence += 1;
  return `tab-${sequence}`;
};

// filePath stays null until the canvas reports a successful load or save, so a missing
// file is never announced to the window title. initialFilePath is what the canvas loads.
// loaded: whether the tab's canvas exists. A tab loads the first time it is shown (or an assistant
// works in it) and then stays loaded, so restoring eight tabs reads and draws one, not eight.
export const createTab = (filePath = null) => ({
  id: createTabId(),
  initialFilePath: filePath,
  filePath: null,
  dirty: false,
  hasContent: false,
  loaded: false,
});

export const markLoaded = (session, tabId) => {
  const tab = session.tabs.find((item) => item.id === tabId);
  if (!tab || tab.loaded) return session;
  return {
    ...session,
    tabs: session.tabs.map((item) => (item.id === tabId ? { ...item, loaded: true } : item)),
  };
};

// the shown tab always has its canvas
export const withActiveLoaded = (session) => markLoaded(session, session.activeId);

// The file a tab shows. An unloaded tab will show its initial file: main checked it can be
// read when the tab was restored or opened.
const shownPath = (tab) => (tab.loaded ? tab.filePath : tab.initialFilePath);

export const blankSession = () => {
  const tab = createTab(null);
  return { tabs: [tab], activeId: tab.id };
};

export const sessionFromFiles = (filePaths, activeIndex = 0) => {
  const tabs = filePaths.map((filePath) => createTab(filePath));
  if (tabs.length === 0) return blankSession();
  const index = activeIndex >= 0 && activeIndex < tabs.length ? activeIndex : 0;
  return { tabs, activeId: tabs[index].id };
};

export const tabLabel = (filePath) => {
  if (typeof filePath !== "string" || filePath.trim() === "") return "Untitled";
  const base = filePath.split(/[/\\]/).pop();
  const dot = base.lastIndexOf(".");
  const name = dot > 0 ? base.slice(0, dot) : base;
  return name === "" ? "Untitled" : name;
};

export const addBlankTab = (session) => {
  if (!canAddTab(session.tabs.length)) return session;
  const tab = createTab(null);
  return { tabs: [...session.tabs, tab], activeId: tab.id };
};

// An Untitled tab with nothing drawn in it: no file, and none on its way (initialFilePath).
export const isBlankTab = (tab) => !tab.filePath && !tab.initialFilePath && !tab.hasContent;

// "focus" when that file is already open, "add" when there is room, "full" at the cap.
export const addPathTab = (session, filePath) => {
  const existing = session.tabs.find((tab) => shownPath(tab) === filePath);
  if (existing) return { session: { ...session, activeId: existing.id }, mode: "focus" };
  if (!canAddTab(session.tabs.length)) return { session, mode: "full" };
  const tab = createTab(filePath);
  return { session: { tabs: [...session.tabs, tab], activeId: tab.id }, mode: "add" };
};

export const closeTab = (session, tabId) => {
  const index = session.tabs.findIndex((tab) => tab.id === tabId);
  if (index === -1) return session;
  const tabs = session.tabs.filter((tab) => tab.id !== tabId);
  if (tabs.length === 0) return { tabs, activeId: null };
  if (session.activeId !== tabId) return { ...session, tabs };
  const neighbor = session.tabs[index + 1] ?? session.tabs[index - 1];
  return { tabs, activeId: neighbor.id };
};

export const updateTabState = (session, tabId, state) => {
  const tab = session.tabs.find((item) => item.id === tabId);
  if (!tab) return session;
  const filePath = state.filePath ?? null;
  const dirty = state.dirty === true;
  const hasContent = state.hasContent === true;
  if (tab.filePath === filePath && tab.dirty === dirty && tab.hasContent === hasContent) {
    return session;
  }
  return {
    ...session,
    tabs: session.tabs.map((item) =>
      item.id === tabId ? { ...item, filePath, dirty, hasContent } : item,
    ),
  };
};

export const toSessionReport = (session) => ({
  activeTabId: session.activeId,
  tabs: session.tabs.map((tab) => {
    const filePath = shownPath(tab) ?? null;
    return {
      id: tab.id,
      filePath,
      dirty: tab.dirty === true,
      hasFilePath: filePath !== null,
      // an unloaded tab is a saved file, untouched
      hasContent: tab.loaded ? tab.hasContent === true : true,
    };
  }),
});

// ⌘⌥→ / ⌘⌥←: the next or previous tab, wrapping around at either end.
export const selectAdjacentTab = (session, offset) => {
  const count = session.tabs.length;
  const index = session.tabs.findIndex((tab) => tab.id === session.activeId);
  if (count < 2 || index === -1) return session;
  const next = session.tabs[(((index + offset) % count) + count) % count];
  return { ...session, activeId: next.id };
};

// ⌘1…⌘8 pick that tab; ⌘9 is always the last tab, as in browsers.
export const selectTabByNumber = (session, number) => {
  const target = number === 9 ? session.tabs[session.tabs.length - 1] : session.tabs[number - 1];
  if (!target || target.id === session.activeId) return session;
  return { ...session, activeId: target.id };
};
