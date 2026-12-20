// --- Presenting slides: what only the main process can do ---

// Full screen and keeping the display awake while a window presents. Full screen is only left
// again if presenting is what entered it, so someone already working full screen stays there.
// Presenting `windowed` leaves the window as it is, for slides beside notes or a terminal, and
// the two can be swapped mid-presentation.
//
// macOS animates each way and reports when it is done (`entered`, `left`). Electron queues a
// request made meanwhile, but a queued one that turns out to change nothing blocks those behind
// it. So at most one request is out at a time, and the reports decide what is still needed:
// starting and stopping as fast as you like ends in the right state.
const createPresenter = ({ win, powerSaveBlocker }) => {
  let blockerId = null;
  let full = win.isFullScreen();
  let moving = false;
  // presenting put the window in full screen, or is about to
  let ours = false;
  // this presentation has been full screen, so leaving it now is the user's doing
  let settled = false;
  let windowed = false;

  const presenting = () => blockerId !== null;
  const go = (fullScreen) => {
    if (win.isDestroyed()) return;
    moving = true;
    win.setFullScreen(fullScreen);
  };

  const fill = () => {
    settled = false;
    if (moving) ours = true;
    else if (!full) {
      ours = true;
      go(true);
    } else if (win.isDestroyed() || win.isFullScreen()) settled = true;
    // the user's own way out of full screen is still animating: `left` takes it from there
    else ours = true;
  };

  const start = ({ windowed: inWindow = false } = {}) => {
    if (presenting()) {
      setWindowed(inWindow);
      return;
    }
    blockerId = powerSaveBlocker.start("prevent-display-sleep");
    windowed = inWindow;
    if (!windowed) fill();
  };

  // Swapping while macOS is still animating is ignored: the key can be pressed again.
  const setWindowed = (next) => {
    if (!presenting() || next === windowed || moving) return;
    windowed = next;
    if (!windowed) fill();
    // only out of the full screen that presenting entered
    else if (ours && full) go(false);
  };

  const stop = () => {
    if (!presenting()) return;
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
    if (ours && full && !moving) go(false);
  };

  const entered = () => {
    full = true;
    moving = false;
    if (presenting()) settled = true;
    else if (ours) go(false);
  };

  // Whether leaving full screen ends the presentation: yes if the user left it, no if this is
  // only the previous one on its way out.
  const left = () => {
    full = false;
    moving = false;
    if (presenting() && !windowed && !settled) {
      go(true);
      return false;
    }
    ours = false;
    return presenting() && !windowed;
  };

  return { start, stop, entered, left };
};

// The right-click menu of a slide. choose(action) gets what was picked; the page carries it out.
const buildSlideMenuTemplate = ({ skipped = false, choose }) => [
  { label: "Present from This Slide", enabled: !skipped, click: () => choose("present") },
  { type: "separator" },
  { label: "Add Slide After", click: () => choose("add-after") },
  { label: "Duplicate Slide", click: () => choose("duplicate") },
  { label: "Rename", click: () => choose("rename") },
  { label: skipped ? "Include Slide" : "Skip Slide", click: () => choose("toggle-skip") },
  { label: "New Section from Here", click: () => choose("start-section") },
  { type: "separator" },
  { label: "Delete Slide and Contents", click: () => choose("delete") },
];

// The right-click menu of several slides picked together.
const buildSlidesMenuTemplate = ({ count, allSkipped = false, choose }) => [
  {
    label: allSkipped ? `Include ${count} Slides` : `Skip ${count} Slides`,
    click: () => choose("toggle-skip"),
  },
  { label: `New Section from ${count} Slides`, click: () => choose("group") },
  { type: "separator" },
  { label: `Delete ${count} Slides and Contents`, click: () => choose("delete") },
];

// The right-click menu of a section's heading in the Slides panel.
const buildSectionMenuTemplate = ({ skipped = false, hasTitle = false, choose }) => [
  { label: "Rename Section", click: () => choose("rename") },
  { label: "Add Title Slide", enabled: !hasTitle, click: () => choose("add-title") },
  { label: skipped ? "Include Section" : "Skip Section", click: () => choose("toggle-skip") },
  { type: "separator" },
  { label: "Remove Section", click: () => choose("remove") },
];

module.exports = {
  createPresenter,
  buildSlideMenuTemplate,
  buildSlidesMenuTemplate,
  buildSectionMenuTemplate,
};
