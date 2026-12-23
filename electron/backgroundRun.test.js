import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  BACKGROUND_FLAG,
  backgroundWindowOptions,
  hideFromDock,
  isBackgroundRun,
  showInBackground,
  silenceDialogs,
} = require("./backgroundRun");
const { PROMPT_OPTIONS } = require("./unsavedChanges");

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

  it("shows no dialog: an unsaved drawing is let go, a message acknowledged, a file dialog cancelled", async () => {
    const real = {
      showMessageBox: vi.fn(),
      showMessageBoxSync: vi.fn(),
      showErrorBox: vi.fn(),
      showOpenDialog: vi.fn(),
      showSaveDialog: vi.fn(),
    };
    const shown = { ...real };
    const log = vi.fn();
    const dialog = silenceDialogs({ ...real }, log);
    // the prompt the app shows before closing a drawing with unsaved changes
    const prompt = PROMPT_OPTIONS ?? { buttons: ["Save", "Don't Save", "Cancel"], defaultId: 0 };
    const { response } = await dialog.showMessageBox({}, prompt);
    expect(prompt.buttons[response]).toMatch(/Don.t Save/);
    expect((await dialog.showMessageBox({ buttons: ["OK"], message: "8 tabs" })).response).toBe(0);
    expect(
      (await dialog.showMessageBox({}, { buttons: ["Copy", "Close"], defaultId: 1 })).response,
    ).toBe(1);
    expect(dialog.showMessageBoxSync({ buttons: ["Keep", "Discard"] })).toBe(1);
    dialog.showErrorBox("Could not save", "disk full");
    expect(log).toHaveBeenCalledWith("[background] not shown: Could not save: disk full");
    expect(await dialog.showOpenDialog({}, {})).toEqual({ canceled: true, filePaths: [] });
    expect((await dialog.showSaveDialog({}, {})).canceled).toBe(true);
    for (const show of Object.values(shown)) expect(show).not.toHaveBeenCalled();
  });
});
