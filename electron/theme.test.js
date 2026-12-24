import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import { EventEmitter } from "events";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  BACKGROUND_COLORS,
  backgroundColorFor,
  buildAppearanceMenuItem,
  NATIVE_CHROME_THEME,
  readMacSystemIsDark,
  watchMacSystemAppearance,
  createThemeController,
} = require("./theme");

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("backgroundColorFor", () => {
  it("uses Excalidraw's dark canvas colour for dark and white for light", () => {
    expect(backgroundColorFor("dark")).toBe(BACKGROUND_COLORS.dark);
    expect(backgroundColorFor("light")).toBe(BACKGROUND_COLORS.light);
    expect(BACKGROUND_COLORS).toEqual({ light: "#ffffff", dark: "#121212" });
  });
});

describe("buildAppearanceMenuItem", () => {
  cases(["system", "light", "dark"])("checks exactly one item for %s", (themePreference) => {
    const { submenu } = buildAppearanceMenuItem({ themePreference, setThemePreference: vi.fn() });
    expect(submenu.filter((item) => item.checked).map((item) => item.id)).toEqual([
      `appearance-${themePreference}`,
    ]);
  });
});

describe("readMacSystemIsDark", () => {
  it("is dark only when AppleInterfaceStyle is Dark", () => {
    const systemPreferences = {
      getUserDefault: vi.fn(() => "Dark"),
    };
    expect(readMacSystemIsDark(systemPreferences)).toBe(true);
    expect(systemPreferences.getUserDefault).toHaveBeenCalledWith("AppleInterfaceStyle", "string");
  });

  it("treats a missing defaults key as light", () => {
    expect(
      readMacSystemIsDark({
        getUserDefault: () => {
          throw new Error("key missing");
        },
      }),
    ).toBe(false);
  });
});

describe("watchMacSystemAppearance", () => {
  it("broadcasts when macOS changes appearance", () => {
    const listener = vi.fn();
    let notify;
    const systemPreferences = {
      subscribeNotification: vi.fn((name, callback) => {
        notify = callback;
        return 1;
      }),
    };
    watchMacSystemAppearance(systemPreferences, listener);
    expect(systemPreferences.subscribeNotification).toHaveBeenCalledWith(
      "AppleInterfaceThemeChangedNotification",
      expect.any(Function),
    );
    notify("AppleInterfaceThemeChangedNotification", {}, "");
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it("does nothing when the platform has no notification API", () => {
    expect(() => watchMacSystemAppearance({}, vi.fn())).not.toThrow();
  });
});

const createFakeNativeTheme = () => {
  const nativeTheme = new EventEmitter();
  nativeTheme.themeSource = "system";
  return nativeTheme;
};

const createFakeStore = (initial = {}) => {
  const data = { ...initial };
  return {
    data,
    get: vi.fn((key) => data[key]),
    set: vi.fn((key, value) => {
      data[key] = value;
    }),
  };
};

const createFakeWindow = ({ destroyed = false } = {}) => ({
  isDestroyed: vi.fn(() => destroyed),
  setBackgroundColor: vi.fn(),
  webContents: { send: vi.fn() },
});

describe("createThemeController", () => {
  const setup = ({ stored, systemIsDark = false, windows = [createFakeWindow()] } = {}) => {
    const store = createFakeStore(stored === undefined ? {} : { themePreference: stored });
    const nativeTheme = createFakeNativeTheme();
    const rebuildMenu = vi.fn();
    let systemDark = systemIsDark;
    let notifySystemChange = () => {};
    const controller = createThemeController({
      store,
      nativeTheme,
      getAllWindows: () => windows,
      rebuildMenu,
      isSystemDark: () => systemDark,
      onSystemThemeChange: (listener) => {
        notifySystemChange = listener;
      },
    });
    return {
      store,
      nativeTheme,
      rebuildMenu,
      windows,
      controller,
      setSystemDark(next) {
        systemDark = next;
        notifySystemChange();
      },
    };
  };

  describe("init", () => {
    it("broadcasts when the Mac appearance changes while following the system", () => {
      const { windows, controller, setSystemDark } = setup({ stored: "system" });
      controller.init();

      setSystemDark(true);

      expect(windows[0].webContents.send).toHaveBeenLastCalledWith("theme-changed", "dark");
      expect(windows[0].setBackgroundColor).toHaveBeenLastCalledWith("#121212");
    });
  });

  describe("broadcast", () => {
    it("skips destroyed windows", () => {
      const destroyed = createFakeWindow({ destroyed: true });
      const live = createFakeWindow();
      const { controller } = setup({ windows: [destroyed, live] });
      controller.broadcast();
      expect(destroyed.webContents.send).not.toHaveBeenCalled();
      expect(destroyed.setBackgroundColor).not.toHaveBeenCalled();
      expect(live.webContents.send).toHaveBeenCalledWith("theme-changed", "light");
    });
  });

  describe("setPreference", () => {
    cases(["system", "light", "dark"])(
      "persists %s, keeps native chrome dark, rebuilds the menu and broadcasts",
      (preference) => {
        const { store, nativeTheme, rebuildMenu, windows, controller } = setup({
          systemIsDark: true,
        });
        controller.init();

        expect(controller.setPreference(preference)).toBe(true);

        expect(store.set).toHaveBeenCalledWith("themePreference", preference);
        expect(nativeTheme.themeSource).toBe(NATIVE_CHROME_THEME);
        expect(rebuildMenu).toHaveBeenCalledTimes(1);
        expect(controller.getPreference()).toBe(preference);
        const expected = preference === "light" ? "light" : "dark";
        expect(windows[0].webContents.send).toHaveBeenLastCalledWith("theme-changed", expected);
      },
    );

    cases([undefined, null, "", "Dark", "sepia", 0, {}])(
      "rejects %j without side effects",
      (preference) => {
        const { store, nativeTheme, rebuildMenu, windows, controller } = setup({ stored: "light" });
        controller.init();

        expect(controller.setPreference(preference)).toBe(false);

        expect(store.set).not.toHaveBeenCalled();
        expect(nativeTheme.themeSource).toBe(NATIVE_CHROME_THEME);
        expect(rebuildMenu).not.toHaveBeenCalled();
        expect(windows[0].webContents.send).not.toHaveBeenCalled();
        expect(console.error).toHaveBeenCalled();
      },
    );
  });
});
