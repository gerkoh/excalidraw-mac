import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import useClaudeBridge from "./useClaudeBridge";

// Every request stands in for a tool call that edits tab-1.
vi.mock("./handleMcpRequest", () => ({
  TAB_LIMIT_ERROR: "full",
  handleMcpRequest: async (ctx) => ctx.markClaudeEdit("tab-1"),
}));

describe("useClaudeBridge", () => {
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
  });
  afterEach(() => {
    vi.useRealTimers();
    delete window.electronAPI;
  });

  const setup = () =>
    renderHook(() =>
      useClaudeBridge({
        sessionRef: { current: null },
        commit: vi.fn(),
        openPath: vi.fn(),
        loadTab: vi.fn(),
        sessionLoaded: false,
      }),
    );

  const edit = () => act(async () => onRequest(null, { requestId: 1, method: "x", params: {} }));

  it("shows the Claude marker, fades it, then removes it", async () => {
    const { result } = setup();
    await edit();
    expect(result.current.claudeTabs.get("tab-1")).toBe("editing");
    act(() => vi.advanceTimersByTime(4000));
    expect(result.current.claudeTabs.get("tab-1")).toBe("leaving");
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.claudeTabs.has("tab-1")).toBe(false);
  });

  it("brings a fading marker back when Claude edits again", async () => {
    const { result } = setup();
    await edit();
    act(() => vi.advanceTimersByTime(4050));
    expect(result.current.claudeTabs.get("tab-1")).toBe("leaving");
    await edit();
    expect(result.current.claudeTabs.get("tab-1")).toBe("editing");
    // the fade's pending removal was cancelled
    act(() => vi.advanceTimersByTime(100));
    expect(result.current.claudeTabs.get("tab-1")).toBe("editing");
  });
});
