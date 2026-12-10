import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const {
  MIN_WIDTH,
  MIN_HEIGHT,
  normalizeStoredBounds,
  resolveWindowBounds,
  boundsSnapshot,
  createBoundsPersister,
} = require("./windowBounds");

const laptop = { x: 0, y: 25, width: 1512, height: 957 };
// an external monitor to the right of the laptop
const external = { x: 1512, y: 0, width: 2560, height: 1415 };

const resolve = (saved, workAreas = [laptop], extra = {}) =>
  resolveWindowBounds({
    saved,
    workAreas,
    primaryWorkArea: workAreas[0],
    fallbackWidth: 1200,
    fallbackHeight: 800,
    ...extra,
  });

describe("normalizeStoredBounds", () => {
  it("keeps a well-formed record, rounded", () => {
    expect(
      normalizeStoredBounds({ x: 10.4, y: 20, width: 1000.6, height: 700, maximized: true }),
    ).toEqual({ x: 10, y: 20, width: 1001, height: 700, maximized: true });
  });

  it("drops a position that isn't a pair of numbers but keeps the size", () => {
    expect(normalizeStoredBounds({ x: "10", y: 20, width: 1000, height: 700 })).toEqual({
      width: 1000,
      height: 700,
      maximized: false,
    });
  });

  it("rejects anything without a usable size", () => {
    expect(normalizeStoredBounds(null)).toBeNull();
    expect(normalizeStoredBounds("big")).toBeNull();
    expect(normalizeStoredBounds({ x: 0, y: 0 })).toBeNull();
    expect(normalizeStoredBounds({ width: 0, height: 700 })).toBeNull();
    expect(normalizeStoredBounds({ width: Infinity, height: 700 })).toBeNull();
    expect(normalizeStoredBounds({ width: 1000, height: NaN })).toBeNull();
  });
});

describe("resolveWindowBounds", () => {
  it("uses the config size, centered, when nothing is saved", () => {
    expect(resolve(undefined)).toEqual({ width: 1200, height: 800, maximized: false });
  });

  it("falls back to the built-in size when config has none", () => {
    expect(
      resolve(undefined, [external], { fallbackWidth: undefined, fallbackHeight: null }),
    ).toEqual({ width: 1512, height: 982, maximized: false });
  });

  it("fits the first-launch size to the primary display", () => {
    expect(resolve(undefined, [laptop], { fallbackWidth: 3000, fallbackHeight: 2000 })).toEqual({
      width: laptop.width,
      height: laptop.height,
      maximized: false,
    });
  });

  it("restores saved bounds that are on screen", () => {
    const saved = { x: 100, y: 100, width: 1000, height: 700, maximized: false };
    expect(resolve(saved)).toEqual(saved);
  });

  it("restores the maximized flag with the normal-size bounds", () => {
    const saved = { x: 100, y: 100, width: 1000, height: 700, maximized: true };
    expect(resolve(saved)).toEqual(saved);
  });

  it("restores a spot on a second display while it is connected", () => {
    const saved = { x: 2000, y: 200, width: 1600, height: 1000 };
    expect(resolve(saved, [laptop, external])).toEqual({ ...saved, maximized: false });
  });

  it("centers instead when that display is gone", () => {
    const saved = { x: 2000, y: 200, width: 1600, height: 1000 };
    expect(resolve(saved, [laptop])).toEqual({ width: 1512, height: 957, maximized: false });
  });

  it("centers when the title bar is above or below every display", () => {
    expect(resolve({ x: 100, y: -500, width: 1000, height: 700 })).not.toHaveProperty("x");
    expect(resolve({ x: 100, y: 950, width: 1000, height: 700 })).not.toHaveProperty("x");
  });

  it("centers when only a sliver is left on screen", () => {
    expect(resolve({ x: 1450, y: 100, width: 1000, height: 700 })).not.toHaveProperty("x");
  });

  it("clamps the size to the minimum and to the display", () => {
    expect(resolve({ x: 0, y: 25, width: 300, height: 100 })).toEqual({
      x: 0,
      y: 25,
      width: MIN_WIDTH,
      height: MIN_HEIGHT,
      maximized: false,
    });
    expect(resolve({ x: 0, y: 25, width: 4000, height: 3000 })).toEqual({
      x: 0,
      y: 25,
      width: laptop.width,
      height: laptop.height,
      maximized: false,
    });
  });

  it("moves a partly off-screen window back inside its display", () => {
    expect(resolve({ x: 1000, y: 600, width: 1000, height: 700 })).toEqual({
      x: laptop.width - 1000,
      y: laptop.y + laptop.height - 700,
      width: 1000,
      height: 700,
      maximized: false,
    });
  });

  it("ignores malformed display info", () => {
    expect(
      resolveWindowBounds({ saved: { x: 0, y: 0, width: 1000, height: 700 }, workAreas: [null] }),
    ).toEqual({ width: 1000, height: 700, maximized: false });
  });
});

const fakeWindow = ({ maximized = false, destroyed = false } = {}) => ({
  getNormalBounds: () => ({ x: 5, y: 6, width: 1100, height: 800 }),
  isMaximized: () => maximized,
  isDestroyed: () => destroyed,
});

describe("boundsSnapshot", () => {
  it("stores the normal bounds and whether the window was maximized", () => {
    expect(boundsSnapshot(fakeWindow({ maximized: true }))).toEqual({
      x: 5,
      y: 6,
      width: 1100,
      height: 800,
      maximized: true,
    });
  });
});

describe("createBoundsPersister", () => {
  it("writes once after a burst of resize/move events settles", () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn();
      const persister = createBoundsPersister({ win: fakeWindow(), save, delayMs: 500 });
      persister.schedule();
      vi.advanceTimersByTime(300);
      persister.schedule();
      vi.advanceTimersByTime(300);
      expect(save).not.toHaveBeenCalled();
      vi.advanceTimersByTime(200);
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("saves right away on close and drops the pending write", () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn();
      const persister = createBoundsPersister({ win: fakeWindow(), save });
      persister.schedule();
      persister.saveNow();
      expect(save).toHaveBeenCalledTimes(1);
      vi.runAllTimers();
      expect(save).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing for a destroyed window or after cancel", () => {
    vi.useFakeTimers();
    try {
      const save = vi.fn();
      createBoundsPersister({ win: fakeWindow({ destroyed: true }), save }).saveNow();
      const persister = createBoundsPersister({ win: fakeWindow(), save });
      persister.schedule();
      persister.cancel();
      vi.runAllTimers();
      expect(save).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("survives a failing store write", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const persister = createBoundsPersister({
      win: fakeWindow(),
      save: () => {
        throw new Error("disk full");
      },
    });
    expect(() => persister.saveNow()).not.toThrow();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
