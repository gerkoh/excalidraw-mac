const {
  app,
  BrowserWindow,
  clipboard,
  ipcMain,
  dialog,
  Menu,
  nativeTheme,
  net: electronNet,
  powerSaveBlocker,
  protocol,
  screen,
  session: electronSession,
  shell,
  systemPreferences,
} = require("electron");
const fs = require("fs");
const net = require("net");
const path = require("path");
// electron-store v12 is ESM-only. Electron 45's Node can require() it;
// the class is the default export.
const { default: Store } = require("electron-store");
const {
  isAllowedPath,
  isOpenablePath,
  readDrawing,
  writeDrawing,
} = require("./electron/fileService");
const { isImagePath } = require("./electron/embeddedScene");
const { buildMenuTemplate } = require("./electron/menu");
const {
  createCurrentFileRecorder,
  createOpenFileHandler,
  applyReportedFile,
  isReadableFile,
  noDrawingError,
} = require("./electron/document");
const {
  backgroundColorFor,
  createThemeController,
  readMacSystemIsDark,
  watchMacSystemAppearance,
} = require("./electron/theme");
const { attachNavigationGuard } = require("./electron/navigationGuard");
const {
  copyVideoForDrawing,
  createVideoProtocolHandler,
  existingFolderOf,
  locateVideo,
  videoProblem,
} = require("./electron/videoFile");
const { createFrameGrabber } = require("./electron/videoFrames");
const { VIDEO_EXTENSIONS, VIDEO_SCHEME, fileLink } = require("./shared/videoLink.mjs");
const {
  APP_SCHEME,
  APP_URL,
  createAppProtocolHandler,
  registerAppScheme,
} = require("./electron/appProtocol");
const { restrictPermissions } = require("./electron/permissions");
const { createFileAccess } = require("./electron/fileAccess");
const { createWindowSession } = require("./electron/windowSession");
const {
  TAB_LIMIT_NOTICE,
  filterStoredTabs,
  normalizeStoredSession,
} = require("./electron/tabSession");
const { windowChromeOptions } = require("./electron/windowChrome");
const {
  MIN_WIDTH,
  createBoundsPersister,
  resolveWindowBounds,
} = require("./electron/windowBounds");
const {
  buildSectionMenuTemplate,
  buildSlideMenuTemplate,
  buildSlidesMenuTemplate,
  createPresenter,
} = require("./electron/presentation");
const { getLibraryPath } = require("./electron/libraryStore");
const { registerLibraryIpcHandlers } = require("./electron/libraryIpc");
const {
  SOCKET_FILE_NAME,
  createMcpSocketServer,
  createRendererRouter,
} = require("./electron/mcpBridge");
const { buildConnectionInfo } = require("./electron/mcpConnect");
const { resolveExportFolder, writeExport } = require("./electron/mcpExport");
const { pickSavePath, resolveSaveFolder } = require("./electron/mcpSave");
const {
  CONFIG_FILE_NAME,
  configProblemsDialog,
  expandHome,
  loadConfig,
} = require("./electron/config");
const { writeFileAtomic } = require("./electron/atomicWrite");
const {
  backgroundWindowOptions,
  hideFromDock,
  isBackgroundRun,
  showInBackground,
  silenceDialogs,
} = require("./electron/backgroundRun");

// A copy started by a test (scripts/smoke.mjs) while the user works: unseen and never in front.
const inBackground = isBackgroundRun();
if (inBackground) {
  hideFromDock(app);
  silenceDialogs(dialog);
}
const {
  registerLibraryProtocolClient,
  createLibraryInstallQueue,
  handleLibraryInstallUrl,
} = require("./electron/libraryInstall");

// stores last opened file path + theme preference (initialized after app is initialized)
let store;
// "file became current": persists lastOpenedPath + adds to Open Recent (initialized with store)
let recordCurrentFile;
// View -> Appearance preference + effective theme (initialized with store)
let theme;
// The MCP bridge for AI assistants: routes requests to windows, and the socket the bridge script connects to
let mcpRouter;
let mcpServer;

// config file path — in dev, config.json is in project root (__dirname);
// in production, scripts/package.mjs copies it to Contents/Resources/
const configPath = app.isPackaged
  ? path.join(process.resourcesPath, CONFIG_FILE_NAME)
  : path.join(__dirname, CONFIG_FILE_NAME);
// only the valid options (see electron/config.js), read fresh each time
const readConfig = async () => (await loadConfig(configPath, fs)).config;

registerAppScheme(protocol);

// the drawings the page may read and write (see electron/fileAccess.js)
const fileAccess = createFileAccess();
const isOpenDrawing = (filePath) => isAllowedPath(filePath) && fileAccess.isGranted(filePath);

// The app's own windows. A window that photographs a video for an assistant (below) is not one:
// it has no tabs, takes no menu commands and answers no requests.
const frameWindows = new WeakSet();
const appWindows = () => BrowserWindow.getAllWindows().filter((win) => !frameWindows.has(win));

// Still pictures of a video (electron/videoFrames.js), taken in a window that is never shown.
const grabFrames = createFrameGrabber({
  createWindow: ({ width, height }) => {
    const win = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      skipTaskbar: true,
      focusable: false,
      webPreferences: { offscreen: true, backgroundThrottling: false },
    });
    frameWindows.add(win);
    // it shows one video and goes nowhere else
    win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    win.webContents.on("will-navigate", (event) => event.preventDefault());
    return win;
  },
});

// --- Window sessions (document state + close handshake), keyed by webContents id ---

const sessions = new Map();
let isQuitting = false;
// per-window launch flags (blank tab, or blank tab plus the open dialog). Consumed by get-open-tabs.
const windowStartup = new WeakMap();

// full screen + awake display while presenting, keyed the same way
const presenters = new Map();

const sessionFor = (webContents) => sessions.get(webContents.id);

// The app keeps one window. It may not be the focused one: while a sheet (like the popup
// below) is up, macOS reports no focused window, and treating that as "no window" made ⌘T
// open a second one.
const theWindow = () => appWindows()[0] ?? null;

// "This window already has 8 tabs": shown instead of adding a tab to a full window.
// Pressing ⌘T again while it is up doesn't stack a second one.
let tabLimitShowing = false;
const showTabLimit = async (win) => {
  if (tabLimitShowing) return;
  tabLimitShowing = true;
  try {
    await dialog.showMessageBox(win, TAB_LIMIT_NOTICE);
  } finally {
    tabLimitShowing = false;
  }
};

// --- IPC Handlers (registered inside app.whenReady) ---

const registerIpcHandlers = () => {
  ipcMain.handle("get-config", () => readConfig());

  ipcMain.handle("read-file", (_event, filePath) => {
    if (fileAccess.isGranted(filePath)) return readDrawing(filePath);
    console.error("[main] Rejected read of a file that was never opened:", filePath);
    return null;
  });

  ipcMain.handle("write-file", (_event, filePath, content) => {
    if (fileAccess.isGranted(filePath)) return writeDrawing(filePath, content);
    console.error("[main] Rejected write to a file that was never opened:", filePath);
    return false;
  });

  // Returns and clears the pending file path from OS open-file event
  ipcMain.handle("get-pending-file", () => {
    const p = pendingFilePath;
    pendingFilePath = null;
    if (!p) return null;
    // file vanished since open-file was queued: fall back to the restored tabs
    if (!isReadableFile(p)) return null;
    recordCurrentFile(p);
    return p;
  });

  ipcMain.handle("open-file-dialog", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const config = await readConfig();
    const result = await dialog.showOpenDialog(win, {
      defaultPath: expandHome(config?.defaultOpenDir, app.getPath("home")) ?? undefined,
      // PNG and SVG images open as an untitled copy of the drawing inside them
      filters: [
        { name: "Excalidraw drawings and images", extensions: ["excalidraw", "png", "svg"] },
      ],
      properties: ["openFile"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;

    const filePath = result.filePaths[0];
    fileAccess.grant(filePath);
    const content = await readDrawing(filePath);
    if (content === null) {
      if (isImagePath(filePath)) {
        const { title, content: message } = noDrawingError(filePath);
        await dialog.showMessageBox(win, { type: "info", message: title, detail: message });
      }
      return null;
    }
    recordCurrentFile(filePath);
    return { path: filePath, content };
  });

  // A drawing's video: where it is now, and the URL the page plays it from. The page names the
  // drawing only to look beside it; a file is served only if it is a video (electron/videoFile.js).
  ipcMain.handle("locate-video", (_event, video) =>
    locateVideo(
      {
        link: video?.link,
        relativePath: video?.relativePath,
        drawingPath: isOpenDrawing(video?.drawingPath) ? video.drawingPath : undefined,
      },
      fs,
    ),
  );

  // Edit -> Insert Video…, and Locate… on a video whose file has gone
  ipcMain.handle("pick-video", async (event, near) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const config = await readConfig();
    const result = await dialog.showOpenDialog(win, {
      defaultPath:
        (await existingFolderOf(near, fs)) ??
        expandHome(config?.defaultOpenDir, app.getPath("home")) ??
        undefined,
      filters: [{ name: "Videos", extensions: VIDEO_EXTENSIONS }],
      properties: ["openFile"],
    });
    if (result.canceled || result.filePaths.length === 0) return null;
    const [filePath] = result.filePaths;
    const problem = await videoProblem(filePath, fs);
    if (problem) {
      await dialog.showMessageBox(win, {
        type: "info",
        message: "That file isn't a video the app can show",
        detail: `${filePath}\n\nMP4, MOV, M4V and WebM videos can be added.`,
      });
      return null;
    }
    return { path: filePath, link: fileLink(filePath) };
  });

  // a video the app can't play (a codec Chromium lacks) opens in the Mac's own player
  ipcMain.handle("open-video", async (_event, filePath) => {
    if ((await videoProblem(filePath, fs)) !== null) return false;
    return (await shell.openPath(filePath)) === "";
  });

  ipcMain.handle("save-file-dialog", async (event, content) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const config = await readConfig();
    const result = await dialog.showSaveDialog(win, {
      defaultPath: expandHome(config?.defaultOpenDir, app.getPath("home")) ?? undefined,
      filters: [{ name: "Excalidraw", extensions: ["excalidraw"] }],
    });
    if (result.canceled || !result.filePath) return null;

    const filePath = result.filePath;
    fileAccess.grant(filePath);
    if (!(await writeDrawing(filePath, content))) return null;
    recordCurrentFile(filePath);
    return filePath;
  });

  // one report from the renderer covers every tab: the active one drives the title and
  // proxy icon, and any dirty tab lights the edited dot
  ipcMain.on("set-document-state", (event, state) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const session = sessionFor(event.sender);
    if (!session) return;
    session.setDocumentState(state);
    if (win) applyReportedFile(win, session.getActiveFilePath(), isOpenDrawing);
  });

  ipcMain.handle("get-open-tabs", (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const startup = (win && windowStartup.get(win)) || { blank: false, openDialog: false };
    if (win) windowStartup.delete(win);
    if (startup.blank) {
      return { blank: true, openDialog: startup.openDialog === true, tabs: [], activeIndex: 0 };
    }
    const restored = readOpenTabs();
    for (const tab of restored.tabs) fileAccess.grant(tab.filePath);
    return { blank: false, openDialog: false, ...restored };
  });

  ipcMain.handle("confirm-close-tab", async (event, tabId) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    const session = sessionFor(event.sender);
    if (!win || !session) return "cancel";
    const result = await session.confirmCloseTab(tabId);
    if (result === "window") {
      win.close();
      return "window";
    }
    return result ? "remove" : "cancel";
  });

  ipcMain.handle("show-tab-limit", async (event) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (win) await showTabLimit(win);
  });

  ipcMain.on("save-as-result", (event, saved) => {
    sessionFor(event.sender)?.handleSaveAsResult(saved);
  });

  ipcMain.on("close-acknowledged", (event) => {
    sessionFor(event.sender)?.handleCloseAcknowledged();
  });

  ipcMain.handle("get-slides-shown", () => slidesShown());
  ipcMain.on("set-slides-shown", (_event, shown) => setSlidesShown(shown === true));
  ipcMain.handle("get-slide-links-shown", () => slideLinksShown());
  ipcMain.on("set-slide-links-shown", (_event, shown) => setSlideLinksShown(shown === true));

  ipcMain.handle("show-slide-menu", (event, slide) => {
    const win = BrowserWindow.fromWebContents(event.sender);
    if (!win) return null;
    return new Promise((resolve) => {
      // a section's heading has its own menu
      const template = slide?.section
        ? buildSectionMenuTemplate({
            skipped: slide.section.skipped === true,
            hasTitle: slide.section.hasTitle === true,
            choose: resolve,
          })
        : slide?.count > 1
          ? buildSlidesMenuTemplate({
              count: Math.floor(slide.count),
              allSkipped: slide.allSkipped === true,
              choose: resolve,
            })
          : buildSlideMenuTemplate({ skipped: slide?.skipped === true, choose: resolve });
      // macOS reports the close before the click, so leave the click a moment to arrive
      Menu.buildFromTemplate(template).popup({
        window: win,
        callback: () => setTimeout(() => resolve(null), 100),
      });
    });
  });

  ipcMain.on("set-presenting", (event, presenting, options) => {
    const presenter = presenters.get(event.sender.id);
    if (presenting === true) presenter?.start({ windowed: options?.windowed === true });
    else presenter?.stop();
  });

  ipcMain.handle("get-theme", () => theme.getEffectiveTheme());

  // a window's answer to a request relayed from the assistant MCP bridge
  ipcMain.on("mcp-response", (event, payload) =>
    mcpRouter.handleResponse(event.sender.id, payload),
  );
  ipcMain.on("mcp-ready", (event) => mcpRouter.markReady(event.sender.id));

  // Excalidraw's in-app theme toggle maps onto an explicit Light/Dark preference
  ipcMain.on("set-theme-preference", (_event, preference) => theme.setPreference(preference));

  // shape library: ~/Library/Application Support/excalidraw-mac/library.excalidrawlib
  registerLibraryIpcHandlers({
    ipcMain,
    libraryPath: getLibraryPath(app.getPath("userData")),
    installQueue: libraryInstallQueue,
  });
};

// --- Window ---

// read once at startup; createWindow stays synchronous so `activate` can't race into two windows
let windowConfig = null;

// openTabs is written on quit and window close. A build from before tabs only has lastOpenedPath.
const readOpenTabs = () => {
  const stored = store.get("openTabs");
  if (stored == null) {
    const last = store.get("lastOpenedPath");
    if (typeof last === "string" && isAllowedPath(last) && isReadableFile(last)) {
      return { tabs: [{ filePath: last }], activeIndex: 0 };
    }
    return { tabs: [], activeIndex: 0 };
  }
  return filterStoredTabs(normalizeStoredSession(stored), (tab) => {
    if (!isAllowedPath(tab.filePath) || !isReadableFile(tab.filePath)) {
      console.error("[main] Dropping a restored tab that can't be opened:", tab.filePath);
      return false;
    }
    return true;
  });
};

const persistOpenTabs = (snapshot) => {
  const checked = filterStoredTabs(snapshot, (tab) => isOpenDrawing(tab.filePath));
  store.set("openTabs", checked);
  const active = checked.tabs[checked.activeIndex] ?? null;
  store.set("lastOpenedPath", active ? active.filePath : null);
  for (const tab of checked.tabs) app.addRecentDocument(tab.filePath);
};

// size and position from the last run; config windowWidth/windowHeight only size the first launch
const launchBounds = () =>
  resolveWindowBounds({
    saved: store.get("windowBounds"),
    workAreas: screen.getAllDisplays().map((display) => display.workArea),
    primaryWorkArea: screen.getPrimaryDisplay().workArea,
    fallbackWidth: windowConfig?.windowWidth,
    fallbackHeight: windowConfig?.windowHeight,
  });

const currentTabCount = () => {
  const win = theWindow();
  if (!win) return null;
  const session = sessionFor(win.webContents);
  return session ? session.getTabCount() : null;
};

const createWindow = ({ blank = false, openDialog = false } = {}) => {
  // one window only: anything asking for another brings the existing one forward
  const existing = theWindow();
  if (existing) {
    if (existing.isMinimized()) existing.restore();
    existing.focus();
    return existing;
  }
  const { maximized, ...bounds } = launchBounds();
  const win = new BrowserWindow({
    // no x/y means centered
    ...bounds,
    // 8 tabs at their 96pt minimum, plus the traffic lights and the + button, fit from here
    minWidth: MIN_WIDTH,
    icon: path.join(__dirname, "excalidraw-app/icon.png"),
    // replaced by the file name once the renderer reports its current file
    title: app.name,
    // paint the effective theme's background before the renderer loads (no white flash in dark mode)
    backgroundColor: backgroundColorFor(theme.getEffectiveTheme()),
    // The renderer draws the tabs in the title-bar row. hiddenInset keeps the
    // traffic lights and drops the centered window title, which would repeat the tab.
    ...windowChromeOptions(),
    ...(inBackground && backgroundWindowOptions()),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
    },
  });

  if (inBackground) showInBackground(win);
  else if (maximized) win.maximize();

  // remembered for the next launch: after a resize/move settles, and on close
  const boundsPersister = createBoundsPersister({
    win,
    save: (snapshot) => store.set("windowBounds", snapshot),
  });
  win.on("resize", boundsPersister.schedule);
  win.on("move", boundsPersister.schedule);

  // the title tracks the current file, so ignore index.html's <title>
  win.on("page-title-updated", (e) => e.preventDefault());

  const presenter = createPresenter({ win, powerSaveBlocker });

  // Full screen hides the traffic lights, so the tab strip drops its left inset.
  const sendChrome = (chrome) => {
    if (!win.isDestroyed()) win.webContents.send("window-chrome", chrome);
  };
  win.on("enter-full-screen", () => {
    presenter.entered();
    sendChrome({ fullScreen: true });
  });
  win.on("leave-full-screen", () =>
    sendChrome({ fullScreen: false, endsPresentation: presenter.left() }),
  );

  // the id is unavailable once the window is destroyed, so capture it for cleanup
  const webContentsId = win.webContents.id;
  const session = createWindowSession({
    win,
    showMessageBox: (parent, options) => dialog.showMessageBox(parent, options),
    isQuitting: () => isQuitting,
    onCloseCancelled: () => {
      isQuitting = false;
    },
    quit: () => app.quit(),
    persistOpenTabs,
  });
  sessions.set(webContentsId, session);
  presenters.set(webContentsId, presenter);

  win.on("close", (event) => {
    // synchronous and independent of the close handshake, which may still cancel the close
    boundsPersister.saveNow();
    session.handleClose(event);
  });
  windowStartup.set(win, { blank, openDialog });

  win.on("closed", () => {
    boundsPersister.cancel();
    sessions.delete(webContentsId);
    presenter.stop();
    presenters.delete(webContentsId);
    mcpRouter?.forgetWindow(webContentsId);
  });
  win.webContents.on("render-process-gone", () => {
    presenter.stop();
    session.handleRendererGone();
  });
  // A reload drops the renderer's listener until it says it is ready again, and ends a
  // presentation. Only the page itself counts: an embedded video loads in a frame of its own.
  win.webContents.on("did-start-navigation", ({ isMainFrame, isSameDocument }) => {
    if (!isMainFrame || isSameDocument) return;
    mcpRouter?.markNotReady(webContentsId);
    presenter.stop();
  });

  attachNavigationGuard(win.webContents, {
    appUrl: APP_URL,
    openExternal: (url) => shell.openExternal(url),
  });

  win.loadURL(APP_URL);
  return win;
};

// --- Application Menu ---

const buildMenu = () => {
  const template = buildMenuTemplate({
    appName: app.name,
    getFocusedWindow: () => theWindow(),
    getOpenTabCount: () => currentTabCount(),
    showTabLimit: (win) => showTabLimit(win),
    createWindow: (options) => createWindow(options),
    prepareToDiscardContents: async (win) => {
      const session = sessionFor(win.webContents);
      return session ? session.prepareToDiscardContents() : true;
    },
    themePreference: theme.getPreference(),
    setThemePreference: (preference) => theme.setPreference(preference),
    assistantEditsAllowed: assistantEditsAllowed(),
    setAssistantEditsAllowed: (allowed) => setAssistantEditsAllowed(allowed),
    showConnectAssistant: () => showConnectAssistant(),
    slidesShown: slidesShown(),
    setSlidesShown: (shown) => setSlidesShown(shown),
    slideLinksShown: slideLinksShown(),
    setSlideLinksShown: (shown) => setSlideLinksShown(shown),
  });
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
};

// --- Slides panel ---

// off until the user shows it, then as they left it
const slidesShown = () => store?.get("showSlides") === true;

const setSlidesShown = (shown) => {
  store.set("showSlides", shown);
  buildMenu();
  for (const win of appWindows()) {
    win.webContents.send("slides-shown-changed", shown);
  }
};

// The lines from an element to its copy on the next slide: on until the user hides them.
const slideLinksShown = () => store?.get("showSlideLinks") !== false;

const setSlideLinksShown = (shown) => {
  store.set("showSlideLinks", shown);
  buildMenu();
  for (const win of appWindows()) {
    win.webContents.send("slide-links-shown-changed", shown);
  }
};

// --- an assistant (MCP bridge) ---

const mcpSocketPath = () => path.join(app.getPath("userData"), SOCKET_FILE_NAME);

// On unless turned off. The setting was called allowClaudeEdits before any assistant could
// connect: a choice made then still stands until it is made again under the new name.
const assistantEditsAllowed = () =>
  (store?.get("allowAssistantEdits") ?? store?.get("allowClaudeEdits")) !== false;

// While another copy still holds the socket (usually one that is quitting as this one
// launches), try again until it lets go.
const MCP_RETRY_MS = 2000;
let mcpRetryTimer = null;

const syncMcpServer = async () => {
  clearTimeout(mcpRetryTimer);
  mcpRetryTimer = null;
  try {
    if (assistantEditsAllowed()) await mcpServer.start();
    else await mcpServer.stop();
  } catch (err) {
    console.error(
      "[main] The socket AI assistants connect to is unavailable, retrying:",
      err.message,
    );
    if (assistantEditsAllowed()) mcpRetryTimer = setTimeout(syncMcpServer, MCP_RETRY_MS);
  }
};

const setAssistantEditsAllowed = (allowed) => {
  store.set("allowAssistantEdits", Boolean(allowed));
  syncMcpServer();
  buildMenu();
};

const showConnectAssistant = async () => {
  const info = buildConnectionInfo({
    isPackaged: app.isPackaged,
    execPath: process.execPath,
    resourcesPath: process.resourcesPath,
    appDir: __dirname,
    socketPath: mcpSocketPath(),
  });
  const parent = BrowserWindow.getFocusedWindow() ?? undefined;
  const { response } = await dialog.showMessageBox(parent, {
    type: "info",
    message: "Connect an AI assistant to excalidraw-mac",
    detail:
      "Any assistant that can use MCP servers (Claude, Codex, Cursor and others) can then " +
      "read and draw in your open tabs. Changes are autosaved like your own, and ⌘Z undoes " +
      "them.\n\n" +
      "JSON config: add the copied entry to the assistant's MCP settings (for Claude Desktop, " +
      "claude_desktop_config.json; for Cursor, mcp.json), then restart it.\n" +
      "Claude Code or Codex: paste the copied command into a terminal." +
      (assistantEditsAllowed()
        ? ""
        : "\n\nEdits by assistants are off: turn on File → Allow AI Assistants to Edit Drawings."),
    buttons: ["Copy JSON Config", "Copy Claude Code Command", "Copy Codex Command", "Close"],
    defaultId: 0,
    cancelId: 3,
  });
  const copied = [info.jsonConfig, info.claudeCodeCommand, info.codexCommand][response];
  if (copied) clipboard.writeText(copied);
};

// export_image: into config exportDir / defaultOpenDir (read per export, like the dialogs),
// else next to the drawing. exportSources remembers which drawing wrote each image there,
// so re-exporting replaces it and another drawing's same-named image is never overwritten.
const exportImage = async (request) => {
  // the page names the drawing, and the image may be written next to it
  if (request.drawingPath && !isOpenDrawing(request.drawingPath)) {
    throw new Error("That drawing isn't open.");
  }
  const config = await readConfig();
  return writeExport(request, {
    writeFileAtomic,
    exportFolder: resolveExportFolder(config, app.getPath("home")),
    mkdir: (folder) => fs.promises.mkdir(folder, { recursive: true }),
    exists: (target) =>
      fs.promises.lstat(target).then(
        () => true,
        (err) => (err.code === "ENOENT" ? false : Promise.reject(err)),
      ),
    getSources: () => store.get("exportSources"),
    setSources: (sources) => store.set("exportSources", sources),
  });
};

// save_as: an Untitled drawing gets a free name in config defaultOpenDir (read per save).
// insert_video: the file is checked, and copied next to the user's drawings unless told not to
const prepareVideo = async ({ path: source, drawingPath, copy }) => {
  const problem = await videoProblem(source, fs);
  if (problem === "missing") throw new Error(`No file at ${source}.`);
  if (problem === "unreadable") throw new Error(`The app is not allowed to read ${source}.`);
  if (problem) throw new Error(`${source} is not an MP4, MOV, M4V or WebM video.`);
  if (!copy) return { path: source, copied: false };
  const config = await readConfig();
  return copyVideoForDrawing(
    {
      source,
      drawingPath: isAllowedPath(drawingPath) ? drawingPath : null,
      baseDir: expandHome(config?.defaultOpenDir, app.getPath("home")),
    },
    fs,
  );
};

// view_video_frames: the window says which video and which moments; main finds the file and
// takes the pictures
const grabVideoFrames = async ({ video, times }) => {
  const located = await locateVideo(
    {
      link: video?.link,
      relativePath: video?.relativePath,
      drawingPath: isOpenDrawing(video?.drawingPath) ? video.drawingPath : undefined,
    },
    fs,
  );
  if (located.status !== "ok") {
    throw new Error(
      `The video's file is not at ${located.path}: ask the user to find it (Locate… on its box).`,
    );
  }
  return { path: located.path, ...(await grabFrames({ url: located.url, times })) };
};

const pickMcpSavePath = async (fileName) => {
  const config = await readConfig();
  const target = await pickSavePath(fileName, {
    folder: resolveSaveFolder(config, app.getPath("home")),
    mkdir: (folder) => fs.promises.mkdir(folder, { recursive: true }),
    exists: (target) =>
      fs.promises.lstat(target).then(
        () => true,
        (err) => (err.code === "ENOENT" ? false : Promise.reject(err)),
      ),
  });
  fileAccess.grant(target);
  return target;
};

// The launch check: one sheet listing what's wrong with config.json, if anything.
const reportConfigProblems = async (loaded) => {
  const options = configProblemsDialog({ ...loaded, configPath });
  if (!options) return;
  for (const problem of loaded.problems) console.warn("[config]", problem);
  if (loaded.parseError) console.warn("[config]", loaded.parseError.message);
  const win = theWindow();
  await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options));
};

// --- App Lifecycle ---

// Track file path requested via OS open-file (e.g. double-click / Open With)
let pendingFilePath = null;

const handleOpenFile = createOpenFileHandler({
  isAllowedPath: isOpenablePath,
  isReadable: isReadableFile,
  checkContent: async (filePath) =>
    isImagePath(filePath) && (await readDrawing(filePath)) === null
      ? noDrawingError(filePath)
      : null,
  // safe before app "ready" and without a window
  showError: (title, content) => dialog.showErrorBox(title, content),
  // store may not be ready if this fires before app.whenReady() completes
  isStoreReady: () => store != null,
  recordCurrentFile: (filePath) => recordCurrentFile(filePath),
  getWindow: () => appWindows()[0] ?? null,
  describeWindow: (win) => {
    const session = sessionFor(win.webContents);
    if (!session) return { tabCount: 0, hasPath: () => false };
    return {
      tabCount: session.getTabCount(),
      hasPath: (filePath) => session.hasPath(filePath),
    };
  },
  showTabLimit,
  isAppReady: () => app.isReady(),
  setPendingFile: (filePath) => {
    pendingFilePath = filePath;
  },
  createWindow: () => createWindow(),
});

// Library installs from libraries.excalidraw.com arrive as excalidraw-mac:// URLs.
// open-url can fire before the app is ready, so requests are queued until the
// renderer takes them.
const libraryInstallQueue = createLibraryInstallQueue();

registerLibraryProtocolClient({
  app,
  defaultApp: process.defaultApp,
  execPath: process.execPath,
  argv: process.argv,
});

app.on("open-url", (event, url) => {
  event.preventDefault();
  handleLibraryInstallUrl(url, {
    installQueue: libraryInstallQueue,
    getWindow: () => appWindows()[0],
    isAppReady: () => app.isReady(),
    createWindow,
  });
});

// Finder double-click, Open With, and File -> Open Recent / Dock recent items all arrive here
app.on("open-file", (event, filePath) => {
  event.preventDefault();
  fileAccess.grant(filePath);
  handleOpenFile(filePath);
});

// registered once for the app; each window session reads it through isQuitting()
app.on("before-quit", () => {
  isQuitting = true;
});

app.whenReady().then(async () => {
  protocol.handle(
    APP_SCHEME,
    createAppProtocolHandler({
      rootDir: path.join(__dirname, "excalidraw-app/dist"),
      fetchFile: (url) => electronNet.fetch(url),
    }),
  );
  protocol.handle(VIDEO_SCHEME, createVideoProtocolHandler({ fs }));
  restrictPermissions(electronSession.defaultSession, APP_URL);

  // loaded before the store so that, once `store` is set, createWindow has its config
  const launchConfig = await loadConfig(configPath, fs);
  windowConfig = launchConfig.config;
  // saves to ~/Library/Application Support/excalidraw-mac/excalidraw-mac.json
  store = new Store({ name: "excalidraw-mac" });
  recordCurrentFile = createCurrentFileRecorder({
    store,
    addRecentDocument: (filePath) => app.addRecentDocument(filePath),
    isAllowedPath,
  });
  theme = createThemeController({
    store,
    nativeTheme,
    getAllWindows: () => appWindows(),
    rebuildMenu: () => buildMenu(),
    isSystemDark: () => readMacSystemIsDark(systemPreferences),
    onSystemThemeChange: (listener) => watchMacSystemAppearance(systemPreferences, listener),
  });
  theme.init();

  mcpRouter = createRendererRouter({
    getWindows: () => appWindows(),
    getFocusedWindow: () => BrowserWindow.getFocusedWindow(),
    isAllowedPath,
    isReadableFile,
    grantAccess: (filePath) => fileAccess.grant(filePath),
    writeExport: (request) => exportImage(request),
    pickSavePath: pickMcpSavePath,
    prepareVideo,
    grabVideoFrames,
    // like a Save As from the dialog: Open Recent and the last-opened file
    onSaved: (filePath) => isOpenDrawing(filePath) && recordCurrentFile(filePath),
  });
  mcpServer = createMcpSocketServer({
    net,
    fs,
    socketPath: mcpSocketPath(),
    handle: (method, params, client) => mcpRouter.route(method, params, client),
  });
  syncMcpServer();

  registerIpcHandlers();
  buildMenu();
  createWindow();
  // after the window, as a sheet on it, so a bad config.json never holds up launch
  reportConfigProblems(launchConfig);

  app.on("activate", () => {
    if (appWindows().length === 0) {
      createWindow();
    }
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
