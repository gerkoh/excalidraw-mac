const { buildOpenRecentMenuItem } = require("./document");
const { buildAppearanceMenuItem } = require("./theme");
const { canAddTab } = require("./tabSession");

// --- Application Menu ---

// builds the Menu template; electron calls are injected so this stays unit-testable.
// getOpenTabCount() is null when no window is open, otherwise the number of tabs.
// prepareToDiscardContents(win) asks about every dirty untitled tab and flushes saves
// before a reload. getFocusedWindow() is the app's one window (focused or not), null once
// ⌘W has closed it; createWindow({ blank, openDialog }) then brings a window back.
const buildMenuTemplate = ({
  appName,
  getFocusedWindow,
  getOpenTabCount = () => null,
  createWindow = () => {},
  prepareToDiscardContents = async () => true,
  themePreference,
  setThemePreference,
  assistantEditsAllowed = true,
  setAssistantEditsAllowed = () => {},
  showTabLimit = () => {},
  showConnectAssistant = () => {},
  slidesShown = false,
  setSlidesShown = () => {},
  slideLinksShown = true,
  setSlideLinksShown = () => {},
}) => {
  const sendToFocusedWindow = (channel, ...args) => {
    const win = getFocusedWindow();
    if (win) win.webContents.send(channel, ...args);
  };

  // ⌘1…⌘8 pick a tab and ⌘9 the last one, as in browsers. They stay out of the
  // Window menu (it would list nine near-identical items) but their shortcuts still work.
  const numberedTabItems = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((number) => ({
    label: number === 9 ? "Show Last Tab" : `Show Tab ${number}`,
    accelerator: `Cmd+${number}`,
    visible: false,
    acceleratorWorksWhenHidden: true,
    click: () => sendToFocusedWindow("menu-select-tab", { number }),
  }));

  // ⌘N and ⌘T. With no window, open a blank one; otherwise add a tab in this window, or say
  // the window is full. They stay enabled at the cap so the shortcut never silently does nothing.
  const openNewTab = () => {
    const win = getFocusedWindow();
    if (!win) {
      createWindow({ blank: true });
      return;
    }
    const count = getOpenTabCount();
    if (typeof count === "number" && !canAddTab(count)) {
      showTabLimit(win);
      return;
    }
    win.webContents.send("menu-new-tab");
  };

  return [
    {
      label: appName,
      submenu: [
        { role: "about" },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "File",
      submenu: [
        {
          label: "New",
          accelerator: "Cmd+N",
          click: () => openNewTab(),
        },
        {
          label: "New Tab",
          accelerator: "Cmd+T",
          click: () => openNewTab(),
        },
        { type: "separator" },
        {
          label: "Open…",
          accelerator: "Cmd+O",
          click: () => {
            const win = getFocusedWindow();
            if (!win) {
              createWindow({ blank: true, openDialog: true });
              return;
            }
            win.webContents.send("menu-open");
          },
        },
        buildOpenRecentMenuItem(),
        { type: "separator" },
        {
          label: "Save",
          accelerator: "Cmd+S",
          click: () => sendToFocusedWindow("menu-save"),
        },
        {
          label: "Save As…",
          accelerator: "Cmd+Shift+S",
          click: () => sendToFocusedWindow("menu-save-as"),
        },
        { type: "separator" },
        {
          label: "Close Tab",
          accelerator: "Cmd+W",
          click: () => {
            const win = getFocusedWindow();
            if (!win) return;
            const count = getOpenTabCount();
            // the last tab's ⌘W closes the window; the window-close path remembers that tab
            if (count === null || count <= 1) {
              win.close();
              return;
            }
            win.webContents.send("menu-close-tab");
          },
        },
        {
          label: "Close Window",
          accelerator: "Cmd+Shift+W",
          click: () => {
            const win = getFocusedWindow();
            if (win) win.close();
          },
        },
        { type: "separator" },
        // Off closes the socket the assistant MCP bridge connects to.
        {
          id: "allow-assistant-edits",
          label: "Allow AI Assistants to Edit Drawings",
          type: "checkbox",
          checked: assistantEditsAllowed,
          click: (item) => setAssistantEditsAllowed(item.checked),
        },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
        { type: "separator" },
        {
          label: "Insert Formula…",
          accelerator: "Cmd+Shift+M",
          click: () => sendToFocusedWindow("menu-insert-formula"),
        },
        // no shortcut: ⌘⇧G is Excalidraw's Ungroup
        { label: "Insert Graph…", click: () => sendToFocusedWindow("menu-insert-graph") },
        // ⌘⇧C is free: Excalidraw's C shortcuts are ⌘⌥C (copy styles) and ⇧⌥C (copy as PNG)
        {
          label: "Insert Code Block…",
          accelerator: "Cmd+Shift+C",
          click: () => sendToFocusedWindow("menu-insert-code"),
        },
        { label: "Insert General Table…", click: () => sendToFocusedWindow("menu-insert-table") },
        { label: "Insert Video…", click: () => sendToFocusedWindow("menu-insert-video") },
        { type: "separator" },
        // ⌘D is Excalidraw's Duplicate
        {
          label: "Duplicate into Next Slide",
          accelerator: "Ctrl+Cmd+D",
          click: () => sendToFocusedWindow("menu-carry-to-next-slide"),
        },
      ],
    },
    {
      label: "View",
      submenu: [
        {
          label: "Reload",
          accelerator: "CmdOrCtrl+R",
          click: async () => {
            const win = getFocusedWindow();
            // reloading throws away every tab, so each dirty untitled drawing is asked first
            if (!win || !(await prepareToDiscardContents(win))) return;
            win.webContents.reload();
          },
        },
        { role: "toggleDevTools" },
        { type: "separator" },
        { role: "zoomIn" },
        { role: "zoomOut" },
        { role: "resetZoom" },
        { type: "separator" },
        buildAppearanceMenuItem({ themePreference, setThemePreference }),
        { type: "separator" },
        // ⌃⌘S is the macOS shortcut for showing a sidebar, ⌥⌘P is Keynote's for playing
        {
          label: slidesShown ? "Hide Slides" : "Show Slides",
          accelerator: "Ctrl+Cmd+S",
          click: () => setSlidesShown(!slidesShown),
        },
        // the lines are drawn beside the panel, so there is nothing to show without it
        {
          label: "Show Slide Links",
          type: "checkbox",
          checked: slideLinksShown,
          enabled: slidesShown,
          click: () => setSlideLinksShown(!slideLinksShown),
        },
        {
          label: "Present Slides",
          accelerator: "Alt+Cmd+P",
          click: () => sendToFocusedWindow("menu-present", { fromStart: false }),
        },
        {
          label: "Present from Beginning",
          accelerator: "Alt+Shift+Cmd+P",
          click: () => sendToFocusedWindow("menu-present", { fromStart: true }),
        },
        {
          label: "Present in Full Screen",
          accelerator: "Ctrl+Alt+Cmd+P",
          click: () => sendToFocusedWindow("menu-present", { fromStart: false, fullScreen: true }),
        },
        { type: "separator" },
        { role: "togglefullscreen" },
      ],
    },
    {
      label: "Window",
      submenu: [
        { role: "minimize" },
        { role: "zoom" },
        { type: "separator" },
        {
          label: "Show Previous Tab",
          accelerator: "Cmd+Alt+Left",
          click: () => sendToFocusedWindow("menu-select-tab", { offset: -1 }),
        },
        {
          label: "Show Next Tab",
          accelerator: "Cmd+Alt+Right",
          click: () => sendToFocusedWindow("menu-select-tab", { offset: 1 }),
        },
        ...numberedTabItems,
      ],
    },
    {
      role: "help",
      submenu: [{ label: "Connect an AI Assistant…", click: () => showConnectAssistant() }],
    },
  ];
};

module.exports = { buildMenuTemplate };
