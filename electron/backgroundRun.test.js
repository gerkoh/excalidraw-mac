import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  BACKGROUND_FLAG,
  backgroundWindowOptions,
  hideFromDock,
  isBackgroundRun,
  showInBackground,
} = require("./backgroundRun");

describe("a copy of the app run by a test", () => {
  it("is asked for with a flag, and only then", () => {
    expect(isBackgroundRun(["/app", "--user-data-dir=/tmp/x", BACKGROUND_FLAG])).toBe(true);
    expect(isBackgroundRun(["/app", "/d/plan.excalidraw"])).toBe(false);
  });

  it("leaves the Dock and the app switcher", () => {
    const app = { dock: { hide: vi.fn() }, setActivationPolicy: vi.fn() };
    hideFromDock(app);
    expect(app.dock.hide).toHaveBeenCalled();
    expect(app.setActivationPolicy).toHaveBeenCalledWith("accessory");
    // elsewhere than macOS there is neither
    expect(() => hideFromDock({})).not.toThrow();
  });

  it("opens its window unseen, and never lets it come forward", () => {
    expect(backgroundWindowOptions()).toEqual({ show: false });
    const win = {
      setOpacity: vi.fn(),
      setIgnoreMouseEvents: vi.fn(),
      showInactive: vi.fn(),
      show: vi.fn(),
      focus: vi.fn(),
    };
    const { show, focus } = win;
    showInBackground(win);
    expect(win.setOpacity).toHaveBeenCalledWith(0);
    expect(win.setIgnoreMouseEvents).toHaveBeenCalledWith(true);
    expect(win.showInactive).toHaveBeenCalledTimes(1);
    // what the app calls to bring its window forward no longer does
    win.show();
    win.focus();
    expect(show).not.toHaveBeenCalled();
    expect(focus).not.toHaveBeenCalled();
    expect(win.showInactive).toHaveBeenCalledTimes(2);
  });
});
