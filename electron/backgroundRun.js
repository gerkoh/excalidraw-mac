// A copy of the app started by a test while the user works in other apps. With
// --test-in-background it never comes to the front, never takes the keyboard and shows nothing
// on screen: its window is open (so the page lays out, draws and answers as usual) but fully
// transparent and deaf to the mouse, and the app has no Dock icon and is not in ⌘Tab.
// It shows no dialogs either. The page is driven over the debugging port and the MCP socket.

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

// A dialog belongs to the screen, not to a window nobody sees: macOS would show a prompt from
// an unseen copy in front of the user's own work, and the copy would wait on it for ever. So
// such a copy shows none and answers each as someone who wants the test to go on: an unsaved
// drawing is not saved (it is throwaway), any other message is acknowledged, and a file
// dialog is cancelled.
const DISCARD = /^(don.?t save|discard)/i;

const answerFor = ({ buttons = [], defaultId = 0 } = {}) => {
  const discard = buttons.findIndex((label) => DISCARD.test(label));
  return { response: discard === -1 ? defaultId : discard, checkboxChecked: false };
};

const silenceDialogs = (dialog, log = console.warn) => {
  // called with (window, options) or (options)
  const optionsOf = (args) => args.at(-1) ?? {};
  dialog.showMessageBox = async (...args) => {
    const options = optionsOf(args);
    log(`[background] not shown: ${options.message ?? "a message"}`);
    return answerFor(options);
  };
  dialog.showMessageBoxSync = (...args) => answerFor(optionsOf(args)).response;
  dialog.showErrorBox = (title, content) => log(`[background] not shown: ${title}: ${content}`);
  dialog.showOpenDialog = async () => ({ canceled: true, filePaths: [] });
  dialog.showSaveDialog = async () => ({ canceled: true, filePath: undefined });
  return dialog;
};

module.exports = {
  BACKGROUND_FLAG,
  backgroundWindowOptions,
  hideFromDock,
  isBackgroundRun,
  showInBackground,
  silenceDialogs,
};
