import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import useTheme from "./useTheme";
import { cases } from "../../../test/cases.js";

let themeChangedHandler;
let unsubscribe;

const createElectronAPI = ({ getTheme = () => Promise.resolve("light") } = {}) => {
  themeChangedHandler = undefined;
  unsubscribe = vi.fn();
  const api = {
    getTheme: vi.fn(getTheme),
    setThemePreference: vi.fn(),
    onThemeChanged: vi.fn((callback) => {
      themeChangedHandler = callback;
      return unsubscribe;
    }),
  };
  window.electronAPI = api;
  return api;
};

// main -> renderer "theme-changed"
const emitThemeChanged = (theme) => act(() => themeChangedHandler({ sender: {} }, theme));

const renderLoaded = async (initial = "light") => {
  const api = createElectronAPI({ getTheme: () => Promise.resolve(initial) });
  const rendered = renderHook(() => useTheme());
  await waitFor(() => expect(rendered.result.current.theme).toBe(initial));
  return { api, ...rendered };
};

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  delete window.electronAPI;
  vi.restoreAllMocks();
});

describe("useTheme: effective theme from main", () => {
  cases([undefined, null, "system", "sepia"])(
    "falls back to light for an unknown initial theme (%j)",
    async (initial) => {
      createElectronAPI({ getTheme: () => Promise.resolve(initial) });
      const { result } = renderHook(() => useTheme());
      await waitFor(() => expect(result.current.theme).toBe("light"));
    },
  );

  it("falls back to light and logs when getTheme fails", async () => {
    createElectronAPI({ getTheme: () => Promise.reject(new Error("ipc down")) });
    const { result } = renderHook(() => useTheme());
    await waitFor(() => expect(result.current.theme).toBe("light"));
    expect(console.error).toHaveBeenCalled();
  });

  it("ignores unknown themes from main", async () => {
    const { result } = await renderLoaded("dark");
    emitThemeChanged("sepia");
    expect(result.current.theme).toBe("dark");
    expect(console.error).toHaveBeenCalled();
  });

  it("keeps a theme-changed event that arrives before getTheme resolves", async () => {
    let resolveInitial;
    createElectronAPI({
      getTheme: () =>
        new Promise((resolve) => {
          resolveInitial = resolve;
        }),
    });
    const { result } = renderHook(() => useTheme());

    emitThemeChanged("dark");
    await act(async () => resolveInitial("light"));

    expect(result.current.theme).toBe("dark");
  });

  it("keeps a theme-changed event that arrives before getTheme rejects", async () => {
    let rejectInitial;
    createElectronAPI({
      getTheme: () =>
        new Promise((_resolve, reject) => {
          rejectInitial = reject;
        }),
    });
    const { result } = renderHook(() => useTheme());

    emitThemeChanged("dark");
    await act(async () => rejectInitial(new Error("late")));

    expect(result.current.theme).toBe("dark");
  });
});

describe("useTheme: Excalidraw's in-app toggle", () => {
  it("handles toggling back and forth", async () => {
    const { api, result } = await renderLoaded("light");
    result.current.handleAppThemeChange("light");

    result.current.handleAppThemeChange("dark");
    emitThemeChanged("dark");
    result.current.handleAppThemeChange("light");
    emitThemeChanged("light");

    expect(api.setThemePreference.mock.calls).toEqual([["dark"], ["light"]]);
  });
});
