import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useAssistantBridge from "./useAssistantBridge";

// Every request stands in for a tool call that edits tab-1, unless a test sets its own.
const request = vi.hoisted(() => ({ handle: null }));
vi.mock("./handleMcpRequest", () => ({
  TAB_LIMIT_ERROR: "full",
  handleMcpRequest: async (ctx) =>
    request.handle ? request.handle(ctx) : ctx.markAssistantEdit("tab-1"),
}));

describe("useAssistantBridge", () => {
  let onRequest;

  beforeEach(() => {
    vi.useFakeTimers();
    window.electronAPI = {
      onMcpRequest: (handler) => {
        onRequest = handler;
        return () => {};
      },
      sendMcpResponse: vi.fn(),
    };
    focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
    delete window.electronAPI;
    request.handle = null;
  });

  // the user is looking at tab-1 unless a test says otherwise
  let focused;
  const setup = (activeId = "tab-1") => {
    const sessionRef = { current: { activeId } };
    const hook = renderHook(
      (props) =>
        useAssistantBridge({
          sessionRef,
          activeId: props.activeId,
          commit: vi.fn(),
          openPath: vi.fn(),
          loadTab: vi.fn(),
          sessionLoaded: false,
        }),
      { initialProps: { activeId } },
    );
    const goTo = (tabId) => {
      sessionRef.current = { activeId: tabId };
      hook.rerender({ activeId: tabId });
    };
    return { ...hook, goTo };
  };

  const edit = () => act(async () => onRequest(null, { requestId: 1, method: "x", params: {} }));

  it("gives a hidden tab its canvases back before an assistant works in it", async () => {
    let size = { isLoading: false, width: 0, height: 0 };
    const api = { getAppState: () => size };
    const wake = vi.fn(() => {
      size = { ...size, width: 1500, height: 900 };
    });
    request.handle = async (ctx) => (await ctx.waitForApi("tab-1")).getAppState().width;
    const { result } = setup();
    act(() => result.current.apiReporter("tab-1")(api, wake));
    await edit();
    expect(wake).toHaveBeenCalled();
    expect(window.electronAPI.sendMcpResponse).toHaveBeenCalledWith({ requestId: 1, result: 1500 });
  });

  it("marks the tab with who edited it, by the name the assistant gave", async () => {
    const { result } = setup();
    const editAs = (client) =>
      act(async () => onRequest(null, { requestId: 1, method: "x", params: {}, client }));
    await editAs("codex-mcp-client");
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    expect(result.current.editors.get("tab-1")).toBe("Codex");
    // the next edit is by someone else
    await editAs("claude-code");
    expect(result.current.editors.get("tab-1")).toBe("Claude");
    // and one who didn't say
    await edit();
    expect(result.current.editors.get("tab-1")).toBe("An AI assistant");
  });

  it("shows the assistant marker, fades it, then removes it", async () => {
    const { result } = setup();
    await edit();
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current.assistantTabs.get("tab-1")).toBe("leaving");
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.assistantTabs.has("tab-1")).toBe(false);
  });

  it("keeps the marker on a tab the user isn't on until they come to it", async () => {
    const { result, goTo } = setup("tab-2");
    await edit();
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    act(() => goTo("tab-1"));
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current.assistantTabs.get("tab-1")).toBe("leaving");
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.assistantTabs.has("tab-1")).toBe(false);
  });

  it("keeps the marker while another app is in front, until the window is back", async () => {
    focused = false;
    const { result } = setup();
    await edit();
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    // an edit while they are still away changes nothing
    await edit();
    act(() => vi.advanceTimersByTime(60000));
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    focused = true;
    act(() => window.dispatchEvent(new window.Event("focus")));
    act(() => vi.advanceTimersByTime(4100));
    expect(result.current.assistantTabs.has("tab-1")).toBe(false);
  });

  it("brings a fading marker back when an assistant edits again", async () => {
    const { result } = setup();
    await edit();
    act(() => vi.advanceTimersByTime(4050));
    expect(result.current.assistantTabs.get("tab-1")).toBe("leaving");
    await edit();
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
    // the fade's pending removal was cancelled
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.assistantTabs.get("tab-1")).toBe("editing");
  });
});

describe("useAssistantBridge blank tabs", () => {
  let ctx;
  let sessionRef;
  let hook;

  beforeEach(async () => {
    vi.useFakeTimers();
    let onRequest;
    window.electronAPI = {
      onMcpRequest: (handler) => {
        onRequest = handler;
        return () => {};
      },
      sendMcpResponse: vi.fn(),
    };
    sessionRef = {
      current: {
        activeId: "saved",
        tabs: [
          { id: "saved", filePath: "/d/a.excalidraw" },
          { id: "loading", filePath: null, initialFilePath: "/d/b.excalidraw" },
          { id: "drawn", filePath: null, hasContent: true },
          { id: "blank", filePath: null, hasContent: false },
        ],
      },
    };
    const commit = (next) => {
      sessionRef.current = next;
    };
    hook = renderHook(() => useAssistantBridge({ sessionRef, commit, sessionLoaded: false }));
    request.handle = async (given) => {
      ctx = given;
    };
    await act(async () => onRequest(null, { requestId: 1, method: "x", params: {} }));
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.electronAPI;
    request.handle = null;
  });

  it("reuses a blank tab once, then adds one for the next caller", () => {
    expect(ctx.addTab()).toBe("blank");
    expect(sessionRef.current.activeId).toBe("blank");
    expect(sessionRef.current.tabs).toHaveLength(4);
    // still blank, but promised to the first caller
    const second = ctx.addTab();
    expect(second).not.toBe("blank");
    expect(sessionRef.current.tabs).toHaveLength(5);
    expect(sessionRef.current.activeId).toBe(second);
  });

  it("hands out an abandoned blank tab again after a while", () => {
    ctx.addTab();
    vi.advanceTimersByTime(10 * 60 * 1000);
    expect(ctx.addTab()).toBe("blank");
    expect(sessionRef.current.tabs).toHaveLength(4);
  });

  it("reuses a blank tab in a full window, and fails only when there is none", () => {
    const extra = [1, 2, 3, 4].map((n) => ({ id: `s${n}`, filePath: `/d/${n}.excalidraw` }));
    sessionRef.current = {
      ...sessionRef.current,
      tabs: [...sessionRef.current.tabs, ...extra],
    };
    expect(ctx.addTab()).toBe("blank");
    expect(ctx.addTab()).toBeNull();
  });

  it("leaves a tab alone whose canvas has a shape the session doesn't know of yet", () => {
    act(() => hook.result.current.apiReporter("blank")({ getSceneElements: () => [{}] }));
    expect(ctx.isEmptyTab(sessionRef.current.tabs[3])).toBe(false);
    expect(ctx.addTab()).not.toBe("blank");
  });

  it("closes a tab and shows its neighbour", () => {
    ctx.addTab();
    ctx.closeTab("blank");
    expect(sessionRef.current.tabs.map((tab) => tab.id)).toEqual(["saved", "loading", "drawn"]);
    expect(sessionRef.current.activeId).toBe("drawn");
  });
});

// What an assistant changed is outlined only once the user can see it: its tab must be the one
// showing and the window must have focus.
describe("useAssistantBridge flash", () => {
  let focused;
  const api = { getAppState: () => ({ isLoading: false }) };

  beforeEach(() => {
    focused = true;
    vi.spyOn(document, "hasFocus").mockImplementation(() => focused);
    window.electronAPI = { onMcpRequest: () => () => {}, sendMcpResponse: vi.fn() };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    delete window.electronAPI;
  });

  const setup = (activeId) => {
    const sessionRef = { current: { activeId, tabs: [{ id: "tab-1" }, { id: "tab-2" }] } };
    const hook = renderHook((props) => useAssistantBridge({ sessionRef, ...props }), {
      initialProps: { activeId, sessionLoaded: false },
    });
    act(() => {
      hook.result.current.apiReporter("tab-1")(api);
      hook.result.current.apiReporter("tab-2")(api);
    });
    const switchTo = (tabId) => {
      sessionRef.current = { ...sessionRef.current, activeId: tabId };
      hook.rerender({ activeId: tabId, sessionLoaded: false });
    };
    const edit = (tabId, ids) => act(() => hook.result.current.markAssistantEdit(tabId, ids));
    return { hook, switchTo, edit };
  };

  it("flashes right away in the tab the user is looking at", () => {
    const { hook, edit } = setup("tab-1");
    edit("tab-1", ["a"]);
    expect(hook.result.current.flash).toMatchObject({ tabId: "tab-1", ids: ["a"], api });
  });

  it("waits for the user to switch to a background tab, gathering every edit", () => {
    const { hook, switchTo, edit } = setup("tab-1");
    edit("tab-2", ["a"]);
    edit("tab-2", ["b", "a"]);
    expect(hook.result.current.flash).toBeNull();
    act(() => switchTo("tab-2"));
    expect(hook.result.current.flash).toMatchObject({ tabId: "tab-2", ids: ["a", "b"] });

    // shown once: coming back later doesn't replay it
    act(() => hook.result.current.endFlash());
    act(() => switchTo("tab-1"));
    act(() => switchTo("tab-2"));
    expect(hook.result.current.flash).toBeNull();
  });

  it("waits for the window to get focus when the user is in another app", () => {
    const { hook, edit } = setup("tab-1");
    focused = false;
    edit("tab-1", ["a"]);
    expect(hook.result.current.flash).toBeNull();
    focused = true;
    act(() => window.dispatchEvent(new window.Event("focus")));
    expect(hook.result.current.flash).toMatchObject({ tabId: "tab-1", ids: ["a"] });
  });

  it("marks the tab but outlines nothing when nothing is left to show", () => {
    const { hook, edit } = setup("tab-1");
    edit("tab-1", []);
    expect(hook.result.current.flash).toBeNull();
    expect(hook.result.current.assistantTabs.get("tab-1")).toBe("editing");
  });
});
