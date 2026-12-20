import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  createPresenter,
  buildSlideMenuTemplate,
  buildSlidesMenuTemplate,
  buildSectionMenuTemplate,
} = require("./presentation");

// a window whose full-screen changes finish only when the test says so, like macOS's animation
const setup = ({ fullScreen = false } = {}) => {
  let full = fullScreen;
  let target = null;
  let presenter;
  const win = {
    isDestroyed: vi.fn(() => false),
    isFullScreen: () => target ?? full,
    setFullScreen: vi.fn((next) => {
      if (target !== null) throw new Error("asked during a transition");
      if (next === full) throw new Error("asked for what it already is");
      target = next;
    }),
  };
  const powerSaveBlocker = { start: vi.fn(() => 0), stop: vi.fn() };
  presenter = createPresenter({ win, powerSaveBlocker });
  const finish = () => {
    if (target === null) return undefined;
    full = target;
    target = null;
    return full ? presenter.entered() : presenter.left();
  };
  const settle = () => {
    while (target !== null) finish();
    return full;
  };
  return { win, powerSaveBlocker, presenter, finish, settle };
};

describe("createPresenter", () => {
  it("goes full screen and keeps the display awake, then undoes both", () => {
    const { powerSaveBlocker, presenter, settle } = setup();
    presenter.start();
    expect(settle()).toBe(true);
    expect(powerSaveBlocker.start).toHaveBeenCalledWith("prevent-display-sleep");
    presenter.stop();
    expect(settle()).toBe(false);
    expect(powerSaveBlocker.stop).toHaveBeenCalledWith(0);
  });

  it("stays in full screen if the window already was", () => {
    const { win, powerSaveBlocker, presenter } = setup({ fullScreen: true });
    presenter.start();
    presenter.stop();
    expect(win.setFullScreen).not.toHaveBeenCalled();
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(1);
  });

  it("ignores repeated starts and stops", () => {
    const { powerSaveBlocker, presenter } = setup();
    presenter.stop();
    presenter.start();
    presenter.start();
    presenter.stop();
    presenter.stop();
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(1);
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(1);
  });

  it("ends when the user leaves full screen, also if it was full screen before", () => {
    for (const fullScreen of [false, true]) {
      const { win, presenter, settle, finish } = setup({ fullScreen });
      presenter.start();
      settle();
      win.setFullScreen(false);
      expect(finish()).toBe(true);
      presenter.stop();
      expect(settle()).toBe(false);
    }
  });

  it("stopping during the way in still ends up out of full screen", () => {
    const { presenter, settle } = setup();
    presenter.start();
    presenter.stop();
    expect(settle()).toBe(false);
  });

  it("starting again at any point of the way in or out keeps presenting", () => {
    for (const finished of [0, 1]) {
      const { presenter, finish, settle } = setup();
      presenter.start();
      if (finished) finish();
      presenter.stop();
      presenter.start();
      expect(settle()).toBe(true);
      presenter.stop();
      expect(settle()).toBe(false);
    }
  });

  it("starting while the user's own way out is still animating goes back in", () => {
    const { win, presenter, finish, settle } = setup({ fullScreen: true });
    win.setFullScreen(false);
    presenter.start();
    expect(finish()).toBe(false);
    expect(settle()).toBe(true);
    presenter.stop();
    expect(settle()).toBe(false);
  });

  it("presents in the window as it is, awake but not full screen", () => {
    const { win, powerSaveBlocker, presenter } = setup();
    presenter.start({ windowed: true });
    expect(win.setFullScreen).not.toHaveBeenCalled();
    expect(powerSaveBlocker.start).toHaveBeenCalledTimes(1);
    presenter.stop();
    expect(win.setFullScreen).not.toHaveBeenCalled();
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(1);
  });

  it("swaps between the window and full screen without ending", () => {
    const { presenter, finish, settle } = setup();
    presenter.start({ windowed: true });
    // sent again while presenting, it changes how
    presenter.start({ windowed: false });
    expect(settle()).toBe(true);
    presenter.start({ windowed: true });
    // leaving full screen this way is not the user ending the presentation
    expect(finish()).toBe(false);
    presenter.start({ windowed: false });
    expect(settle()).toBe(true);
    presenter.stop();
    expect(settle()).toBe(false);
  });

  it("leaves the user's own full screen alone when presenting in the window", () => {
    const { win, presenter, finish } = setup({ fullScreen: true });
    presenter.start({ windowed: true });
    expect(win.setFullScreen).not.toHaveBeenCalled();
    // and their leaving it doesn't end the presentation
    win.setFullScreen(false);
    win.setFullScreen.mockClear();
    expect(finish()).toBe(false);
    presenter.stop();
    expect(win.setFullScreen).not.toHaveBeenCalled();
  });

  it("releases the display when the window is already gone", () => {
    const { win, powerSaveBlocker, presenter, finish } = setup();
    presenter.start();
    finish();
    win.isDestroyed.mockReturnValue(true);
    presenter.stop();
    expect(powerSaveBlocker.stop).toHaveBeenCalledTimes(1);
    expect(win.setFullScreen).toHaveBeenCalledTimes(1);
  });
});

describe("buildSlideMenuTemplate", () => {
  it("reports what was picked", () => {
    const choose = vi.fn();
    const template = buildSlideMenuTemplate({ choose });
    template.filter((item) => item.click).forEach((item) => item.click());
    expect(choose.mock.calls.flat()).toEqual([
      "present",
      "add-after",
      "duplicate",
      "rename",
      "toggle-skip",
      "start-section",
      "delete",
    ]);
  });

  it("offers to stop skipping a skipped slide, and can't present from it", () => {
    const template = buildSlideMenuTemplate({ skipped: true, choose: () => {} });
    expect(template[0].enabled).toBe(false);
    expect(template.map((item) => item.label)).toContain("Include Slide");
  });
});

describe("buildSectionMenuTemplate", () => {
  it("reports what was picked", () => {
    const choose = vi.fn();
    const template = buildSectionMenuTemplate({ choose });
    template.filter((item) => item.click).forEach((item) => item.click());
    expect(choose.mock.calls.flat()).toEqual(["rename", "add-title", "toggle-skip", "remove"]);
  });

  it("offers to include a skipped section, and one title slide at most", () => {
    const template = buildSectionMenuTemplate({ skipped: true, hasTitle: true, choose: () => {} });
    expect(template.map((item) => item.label)).toContain("Include Section");
    expect(template.find((item) => item.label === "Add Title Slide").enabled).toBe(false);
  });
});

describe("buildSlidesMenuTemplate", () => {
  it("says how many slides each choice is for, and reports what was picked", () => {
    const choose = vi.fn();
    const template = buildSlidesMenuTemplate({ count: 3, choose });
    expect(template.map((item) => item.label ?? item.type)).toEqual([
      "Skip 3 Slides",
      "New Section from 3 Slides",
      "separator",
      "Delete 3 Slides and Contents",
    ]);
    template.filter((item) => item.click).forEach((item) => item.click());
    expect(choose.mock.calls.flat()).toEqual(["toggle-skip", "group", "delete"]);
  });

  it("offers to include them when all are skipped", () => {
    const template = buildSlidesMenuTemplate({ count: 2, allSkipped: true, choose: () => {} });
    expect(template[0].label).toBe("Include 2 Slides");
  });
});
