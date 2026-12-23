// A copy of the app started by a test while the user works in other apps. With
// --test-in-background it never comes to the front, never takes the keyboard and shows nothing
// on screen: its window is open (so the page lays out, draws and answers as usual) but fully
// transparent and deaf to the mouse, and the app has no Dock icon and is not in ⌘Tab.
// The page is driven over the debugging port and the MCP socket, which need neither.

const BACKGROUND_FLAG = "--test-in-background";

const isBackgroundRun = (argv = process.argv) => argv.includes(BACKGROUND_FLAG);

// BrowserWindow options: created hidden, shown later without being activated.
const backgroundWindowOptions = () => ({ show: false });

// Before any window: out of the Dock and the app switcher (macOS).
const hideFromDock = (app) => {
  app.dock?.hide();
  app.setActivationPolicy?.("accessory");
};

// Shows the window where nobody sees it, and keeps it from ever being brought forward: the
// app's own code calls show() and focus() in places (opening a file, a prompt), which would
// put it in front of what the user is doing.
const showInBackground = (win) => {
  win.setOpacity(0);
  win.setIgnoreMouseEvents(true);
  win.showInactive();
  win.show = () => win.showInactive();
  win.focus = () => {};
  return win;
};

module.exports = {
  BACKGROUND_FLAG,
  backgroundWindowOptions,
  hideFromDock,
  isBackgroundRun,
  showInBackground,
};
