const { contextBridge, ipcRenderer, webUtils } = require("electron");

// sandboxed preload can't require local modules, so this helper stays inline
const subscribe = (channel) => (callback) => {
  ipcRenderer.on(channel, callback);
  return () => ipcRenderer.removeListener(channel, callback);
};

contextBridge.exposeInMainWorld("electronAPI", {
  // Config (read-only — edit config.json directly)
  getConfig: () => ipcRenderer.invoke("get-config"),

  // File I/O: read and write .excalidraw files
  readFile: (filePath) => ipcRenderer.invoke("read-file", filePath),
  writeFile: (filePath, content) => ipcRenderer.invoke("write-file", filePath, content),

  // Tabs restored from the last quit (every tab) or the last window close (the active one).
  // { blank, openDialog, tabs: [{ filePath }], activeIndex }
  getOpenTabs: () => ipcRenderer.invoke("get-open-tabs"),

  // Pending file from OS open-file event (double-click / Open With at launch)
  getPendingFile: () => ipcRenderer.invoke("get-pending-file"),

  // File dialogs
  openFileDialog: () => ipcRenderer.invoke("open-file-dialog"),
  saveFileDialog: (content) => ipcRenderer.invoke("save-file-dialog", content),

  // Videos in a drawing: the drawing links to the file, which main streams to the page.
  // { link, relativePath?, drawingPath? } -> { status: "ok", path, link, url, relativePath } or
  // { status: "missing" | "unreadable" | "not-video", path }
  locateVideo: (video) => ipcRenderer.invoke("locate-video", video),
  // a file dialog: { path, link } or null. `near` is a file whose folder it opens in (the
  // place a missing video was), when that folder is still there
  pickVideo: (near) => ipcRenderer.invoke("pick-video", near),
  // opens a video the app can't play in the Mac's own player
  openVideo: (filePath) => ipcRenderer.invoke("open-video", filePath),
  // where a file dropped on the canvas is on disk
  pathForFile: (file) => webUtils.getPathForFile(file),

  // Menu event listeners (main process → renderer)
  // Each returns an unsubscribe function for cleanup
  onMenuNewTab: subscribe("menu-new-tab"),
  onMenuCloseTab: subscribe("menu-close-tab"),
  onMenuOpen: subscribe("menu-open"),
  onMenuSave: subscribe("menu-save"),
  onMenuSaveAs: subscribe("menu-save-as"),
  // Edit -> Insert Formula… (⌘⇧M)
  onMenuInsertFormula: subscribe("menu-insert-formula"),
  // Edit -> Insert Graph…
  onMenuInsertGraph: subscribe("menu-insert-graph"),
  // Edit -> Insert Code Block…
  onMenuInsertCode: subscribe("menu-insert-code"),
  // Edit -> Insert General Table…
  onMenuInsertTable: subscribe("menu-insert-table"),
  // Edit -> Insert Video…
  onMenuInsertVideo: subscribe("menu-insert-video"),
  // View -> Present Slides (⌥⌘P), Present from Beginning (⌥⇧⌘P) and Present in Full Screen
  // (⌃⌥⌘P): { fromStart, fullScreen }
  onMenuPresent: subscribe("menu-present"),
  // Edit -> Duplicate into Next Slide (⌃⌘D)
  onMenuCarryToNextSlide: subscribe("menu-carry-to-next-slide"),
  // Window -> Show Next/Previous Tab ({ offset }) and ⌘1…⌘9 ({ number })
  onMenuSelectTab: subscribe("menu-select-tab"),

  // OS open-file event (double-click / Open With)
  onOpenFile: subscribe("open-file"),

  // Main asks the renderer to show a tab before the "Save changes?" sheet
  onActivateTab: subscribe("activate-tab"),

  // Close one tab (prompts when that drawing is an unsaved untitled). "remove" | "cancel" | "window"
  confirmCloseTab: (tabId) => ipcRenderer.invoke("confirm-close-tab", tabId),
  // "This window already has 8 tabs" popup, when something would add a tab to a full window
  showTabLimit: () => ipcRenderer.invoke("show-tab-limit"),

  // Theme: effective "light" | "dark" (View -> Appearance preference resolved against macOS)
  getTheme: () => ipcRenderer.invoke("get-theme"),
  setThemePreference: (preference) => ipcRenderer.send("set-theme-preference", preference),
  onThemeChanged: subscribe("theme-changed"),

  // Slides panel (View -> Show Slides), remembered between launches
  getSlidesShown: () => ipcRenderer.invoke("get-slides-shown"),
  setSlidesShown: (shown) => ipcRenderer.send("set-slides-shown", shown),
  onSlidesShownChanged: subscribe("slides-shown-changed"),
  getSlideLinksShown: () => ipcRenderer.invoke("get-slide-links-shown"),
  setSlideLinksShown: (shown) => ipcRenderer.send("set-slide-links-shown", shown),
  onSlideLinksShownChanged: subscribe("slide-links-shown-changed"),
  // Right-click menu of a slide: "present" | "add-after" | "duplicate" |
  // "rename" | "toggle-skip" | "delete" | null
  showSlideMenu: (slide) => ipcRenderer.invoke("show-slide-menu", slide),
  // An awake display while presenting, and full screen unless { windowed }. Sent again while
  // presenting, it swaps between the two.
  setPresenting: (presenting, options) => ipcRenderer.send("set-presenting", presenting, options),

  // { fullScreen } so the tab strip can drop its traffic-light inset; endsPresentation when the
  // user left full screen while presenting
  onWindowChrome: subscribe("window-chrome"),

  // Before-close event (main process asks renderer to save before closing)
  onBeforeClose: subscribe("before-close"),
  acknowledgeClose: () => ipcRenderer.send("close-acknowledged"),

  // Document state ({ filePath, dirty, hasFilePath, hasContent }) for the title,
  // proxy icon, edited dot and "Save changes?" prompt
  setDocumentState: (state) => ipcRenderer.send("set-document-state", state),

  // Save As requested by main after the user picked "Save" in the unsaved-changes prompt
  onSaveAsRequest: subscribe("save-as-request"),
  sendSaveAsResult: (saved) => ipcRenderer.send("save-as-result", saved),

  // Shape library, stored at a fixed path chosen by the main process
  getLibrary: () => ipcRenderer.invoke("get-library"),
  saveLibrary: (libraryItems) => ipcRenderer.invoke("save-library", libraryItems),

  // Library installs from libraries.excalidraw.com (excalidraw-mac:// URLs).
  // The event carries no data; call takePendingLibraryInstalls() to get the requests.
  takePendingLibraryInstalls: () => ipcRenderer.invoke("take-pending-library-installs"),
  onLibraryInstallRequested: subscribe("library-install-requested"),

  // The MCP bridge for AI assistants: main relays a tool call ({ requestId, method, params }) and the
  // renderer answers with { requestId, result } or { requestId, error }
  onMcpRequest: subscribe("mcp-request"),
  sendMcpResponse: (response) => ipcRenderer.send("mcp-response", response),
  // the renderer is listening, so main may start relaying requests to this window
  mcpReady: () => ipcRenderer.send("mcp-ready"),
});
