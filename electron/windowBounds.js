// The main window's size and position, remembered across launches in the same store as
// openTabs (key "windowBounds"). config.json windowWidth/windowHeight only size the first launch.

const MIN_WIDTH = 900;
// not a window constraint, just the smallest saved height worth restoring
const MIN_HEIGHT = 400;
const SAVE_DELAY_MS = 500;
// how much of the window's top edge must be on some display for the saved spot to count
const MIN_VISIBLE_WIDTH = 100;
const TITLE_BAR_HEIGHT = 40;

const isFiniteNumber = (value) => typeof value === "number" && Number.isFinite(value);

const isRect = (rect) =>
  rect != null &&
  isFiniteNumber(rect.x) &&
  isFiniteNumber(rect.y) &&
  isFiniteNumber(rect.width) &&
  isFiniteNumber(rect.height) &&
  rect.width > 0 &&
  rect.height > 0;

// Store payloads are untrusted (hand-edited json, older builds). Null if unusable.
const normalizeStoredBounds = (raw) => {
  if (!raw || typeof raw !== "object") return null;
  if (!isFiniteNumber(raw.width) || !isFiniteNumber(raw.height)) return null;
  if (raw.width <= 0 || raw.height <= 0) return null;
  const bounds = {
    width: Math.round(raw.width),
    height: Math.round(raw.height),
    maximized: raw.maximized === true,
  };
  if (isFiniteNumber(raw.x) && isFiniteNumber(raw.y)) {
    bounds.x = Math.round(raw.x);
    bounds.y = Math.round(raw.y);
  }
  return bounds;
};

const clamp = (value, min, max) => Math.min(Math.max(value, min), Math.max(min, max));

// The work area holding enough of the window's title bar to grab it, or null if none does.
const workAreaShowing = ({ x, y, width }, workAreas) =>
  workAreas.find((area) => {
    const overlap = Math.min(x + width, area.x + area.width) - Math.max(x, area.x);
    const titleBarOnScreen = y >= area.y && y + TITLE_BAR_HEIGHT <= area.y + area.height;
    return overlap >= Math.min(MIN_VISIBLE_WIDTH, width) && titleBarOnScreen;
  }) ?? null;

// BrowserWindow options for launch. Saved bounds win when they fit a connected display;
// a saved spot that is now off-screen (monitor unplugged) is dropped and the window centered.
// Without x/y, Electron centers the window on the primary display.
const resolveWindowBounds = ({
  saved,
  workAreas = [],
  primaryWorkArea,
  fallbackWidth,
  fallbackHeight,
  minWidth = MIN_WIDTH,
  minHeight = MIN_HEIGHT,
}) => {
  const areas = workAreas.filter(isRect);
  const primary = isRect(primaryWorkArea) ? primaryWorkArea : (areas[0] ?? null);
  const fitTo = (width, height, area) => ({
    width: area ? clamp(width, minWidth, area.width) : Math.max(width, minWidth),
    height: area ? clamp(height, minHeight, area.height) : Math.max(height, minHeight),
  });

  const bounds = normalizeStoredBounds(saved);
  if (!bounds) {
    const width = isFiniteNumber(fallbackWidth) && fallbackWidth > 0 ? fallbackWidth : 1512;
    const height = isFiniteNumber(fallbackHeight) && fallbackHeight > 0 ? fallbackHeight : 982;
    return { ...fitTo(Math.round(width), Math.round(height), primary), maximized: false };
  }

  const area = "x" in bounds ? workAreaShowing(bounds, areas) : null;
  if (!area) {
    return { ...fitTo(bounds.width, bounds.height, primary), maximized: bounds.maximized };
  }
  const size = fitTo(bounds.width, bounds.height, area);
  // keep the resized window inside the display it was on
  const x = clamp(bounds.x, area.x, area.x + area.width - size.width);
  const y = clamp(bounds.y, area.y, area.y + area.height - size.height);
  return { x, y, ...size, maximized: bounds.maximized };
};

// What to store for a window. getNormalBounds is the restore size even while maximized,
// minimized or full screen, so un-maximizing after a relaunch lands where the user left it.
const boundsSnapshot = (win) => {
  const { x, y, width, height } = win.getNormalBounds();
  return { x, y, width, height, maximized: win.isMaximized() };
};

// Saves after resizing/moving settles (not on every event), and right away on close.
const createBoundsPersister = ({
  win,
  save,
  delayMs = SAVE_DELAY_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) => {
  let timer = null;

  const cancel = () => {
    if (timer !== null) clearTimer(timer);
    timer = null;
  };

  const saveNow = () => {
    cancel();
    if (win.isDestroyed()) return;
    try {
      save(boundsSnapshot(win));
    } catch (err) {
      console.error("[main] Failed to save window bounds:", err);
    }
  };

  const schedule = () => {
    cancel();
    timer = setTimer(saveNow, delayMs);
  };

  return { schedule, saveNow, cancel };
};

module.exports = {
  MIN_WIDTH,
  MIN_HEIGHT,
  SAVE_DELAY_MS,
  normalizeStoredBounds,
  resolveWindowBounds,
  boundsSnapshot,
  createBoundsPersister,
};
