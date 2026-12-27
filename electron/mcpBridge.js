// Lets the MCP bridge script (run by an AI assistant) reach the running app.
//
//   bridge script ──newline-delimited JSON over a Unix socket──▶ socket server (here)
//   ──IPC "mcp-request"──▶ the window that owns the tab ──"mcp-response"──▶ back the same way
//
// The socket lives in the app's data folder and is chmod 600, so only this user can connect.
// Electron and Node are injected, so all of this runs in unit tests.

const MCP_METHODS = [
  "list_tabs",
  "read_drawing_json",
  "view_drawing_image",
  "export_image",
  "fit_view",
  "add_elements",
  "draw_diagram",
  "draw_table",
  "arrange_slides",
  "update_slides",
  "update_elements",
  "delete_elements",
  "insert_math",
  "plot_graph",
  "insert_code",
  "insert_image",
  "insert_video",
  "view_video_frames",
  "insert_table",
  "new_tab",
  "close_tab",
  "open_file",
  "save_as",
];

const SOCKET_FILE_NAME = "mcp.sock";
// The largest request is insert_image's: an image file of up to 16 MB (MAX_IMAGE_FILE_BYTES in
// mcp/imageFile.cjs), which is a third longer as base64. Every other request is a few kilobytes.
const MAX_REQUEST_BYTES = 22 * 1024 * 1024;
const RENDERER_TIMEOUT_MS = 15000;

// Tab ids are only unique within a window, so an assistant sees "w<webContentsId>:<tabId>".
const toGlobalTabId = (webContentsId, tabId) => `w${webContentsId}:${tabId}`;
const parseGlobalTabId = (globalId) => {
  const match = /^w(\d+):(.+)$/.exec(String(globalId));
  return match ? { webContentsId: Number(match[1]), tabId: match[2] } : null;
};

// --- Routing: which window handles a request ---

const createRendererRouter = ({
  getWindows,
  getFocusedWindow,
  isAllowedPath,
  isReadableFile,
  grantAccess = () => {},
  writeExport,
  pickSavePath,
  prepareVideo,
  grabVideoFrames,
  onSaved = () => {},
  timeoutMs = RENDERER_TIMEOUT_MS,
}) => {
  let nextRequestId = 1;
  const pending = new Map();
  // Windows whose renderer is listening for requests. A window that is still loading (just
  // launched, or reloading) gets its requests once it says it is ready, not before.
  const ready = new Set();
  const readyWaiters = new Map();

  // list_tabs right after launch can arrive before any window exists
  let firstReadyWaiters = [];

  const markReady = (webContentsId) => {
    ready.add(webContentsId);
    for (const resolve of firstReadyWaiters) resolve();
    firstReadyWaiters = [];
    for (const resolve of readyWaiters.get(webContentsId) ?? []) resolve();
    readyWaiters.delete(webContentsId);
  };

  const markNotReady = (webContentsId) => ready.delete(webContentsId);

  const whenReady = (webContentsId) =>
    ready.has(webContentsId)
      ? Promise.resolve()
      : new Promise((resolve) => {
          readyWaiters.set(webContentsId, [...(readyWaiters.get(webContentsId) ?? []), resolve]);
        });

  const liveWindows = () => getWindows().filter((win) => !win.isDestroyed());

  const defaultWindow = () => {
    const focused = getFocusedWindow();
    if (focused && !focused.isDestroyed()) return focused;
    const [first] = liveWindows();
    if (!first) throw new Error("excalidraw-mac has no open window. Open one, then try again.");
    return first;
  };

  const windowById = (webContentsId) => {
    const win = liveWindows().find((candidate) => candidate.webContents.id === webContentsId);
    if (!win) throw new Error("That tab's window has been closed. Call list_tabs again.");
    return win;
  };

  const ask = (win, method, params, client) =>
    new Promise((resolve, reject) => {
      const requestId = nextRequestId++;
      const webContentsId = win.webContents.id;
      // the clock covers waiting for the window to load as well as its answer
      const timer = setTimeout(() => {
        pending.delete(requestId);
        reject(new Error("excalidraw-mac did not answer in time."));
      }, timeoutMs);
      pending.set(requestId, { resolve, reject, timer, webContentsId });
      whenReady(webContentsId).then(() => {
        if (!pending.has(requestId) || win.isDestroyed()) return;
        win.webContents.send("mcp-request", {
          requestId,
          method,
          params,
          ...(client && { client }),
        });
      });
    });

  // Called by main's ipcMain "mcp-response" listener.
  const handleResponse = (webContentsId, { requestId, result, error } = {}) => {
    const entry = pending.get(requestId);
    // only the window that was asked may answer
    if (!entry || entry.webContentsId !== webContentsId) return;
    pending.delete(requestId);
    clearTimeout(entry.timer);
    if (error) entry.reject(new Error(error));
    else entry.resolve(result);
  };

  const globalize = (win, result) =>
    result && typeof result.tabId === "string"
      ? { ...result, tabId: toGlobalTabId(win.webContents.id, result.tabId) }
      : result;

  // `client` is the name the assistant gave itself; the window shows it on the tab it edits.
  const route = async (method, params = {}, client = undefined) => {
    if (!MCP_METHODS.includes(method)) throw new Error(`Unknown method "${method}".`);

    if (liveWindows().length === 0) {
      // just launched: wait for the first window instead of failing or listing no tabs
      await new Promise((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error("excalidraw-mac has no open window. Open one, then try again.")),
          timeoutMs,
        );
        firstReadyWaiters.push(() => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    if (method === "list_tabs") {
      const windows = liveWindows();
      const focused = getFocusedWindow();
      const perWindow = await Promise.all(
        windows.map(async (win, index) => {
          const { tabs } = await ask(win, "list_tabs", {}, client);
          return tabs.map((tab) => ({
            ...tab,
            tabId: toGlobalTabId(win.webContents.id, tab.tabId),
            window: index + 1,
            focusedWindow: win === focused,
          }));
        }),
      );
      return { tabs: perWindow.flat() };
    }

    if (method === "open_file") {
      const { filePath } = params;
      if (typeof filePath !== "string" || !isAllowedPath(filePath)) {
        throw new Error("Only absolute paths to .excalidraw files can be opened.");
      }
      if (!isReadableFile(filePath)) throw new Error(`Cannot read ${filePath}.`);
      // the page reads the file itself, and may only read files it was given
      grantAccess(filePath);
    }

    let win;
    let forwarded = params;
    if (params.tabId !== undefined && params.tabId !== null) {
      const parsed = parseGlobalTabId(params.tabId);
      if (!parsed) throw new Error(`"${params.tabId}" is not a tab id. Call list_tabs first.`);
      win = windowById(parsed.webContentsId);
      forwarded = { ...params, tabId: parsed.tabId };
    } else {
      win = defaultWindow();
    }
    // main picks the file (config folder, a free name); the window adopts it and writes it
    if (method === "save_as") {
      const { fileName, ...rest } = forwarded;
      forwarded = { ...rest, filePath: await pickSavePath(fileName) };
    }
    // Main checks the file and copies it next to the user's drawings (electron/videoFile.js);
    // the window is given where it ended up, and links to that.
    let video;
    if (method === "insert_video") {
      const { tabs } = await ask(win, "list_tabs", {}, client);
      const tab = tabs.find((each) =>
        forwarded.tabId === undefined || forwarded.tabId === null
          ? each.active
          : each.tabId === forwarded.tabId,
      );
      if (!tab) throw new Error(`No tab with id "${params.tabId}". Call list_tabs first.`);
      const { copy = true, ...rest } = forwarded;
      video = await prepareVideo({ path: rest.path, drawingPath: tab.filePath, copy });
      // the tab that was looked up, whichever one is active by the time the window answers
      forwarded = { ...rest, tabId: tab.tabId, path: video.path };
    }
    const result = await ask(win, method, forwarded, client);
    if (video) return globalize(win, { ...result, copied: video.copied });
    // The window says which video and which moments; only main can read the file, so the
    // pictures are taken here (electron/videoFrames.js).
    if (method === "view_video_frames") {
      const { video: which, times, ...rest } = result;
      return globalize(win, { ...rest, ...(await grabVideoFrames({ video: which, times })) });
    }

    // The window renders the image; only main writes files (see electron/mcpExport.js).
    if (method === "export_image") {
      const { data, drawingPath, format, ...rest } = result;
      const saved = await writeExport({ drawingPath, format, data, fileName: params.fileName });
      return globalize(win, {
        ...rest,
        ...saved,
        ...(params.includeImage && format === "png" && { image: data }),
      });
    }
    if (method === "save_as") onSaved(result.path);
    return globalize(win, result);
  };

  // A closed window can't answer; fail its requests now instead of at the timeout.
  const forgetWindow = (webContentsId) => {
    ready.delete(webContentsId);
    readyWaiters.delete(webContentsId);
    for (const [requestId, entry] of pending) {
      if (entry.webContentsId !== webContentsId) continue;
      pending.delete(requestId);
      clearTimeout(entry.timer);
      entry.reject(new Error("The window closed before it answered."));
    }
  };

  return { route, handleResponse, forgetWindow, markReady, markNotReady };
};

// --- Socket server ---

const createMcpSocketServer = ({ net, fs, socketPath, handle, log = console }) => {
  let server = null;
  const sockets = new Set();

  const reply = (socket, message) => {
    if (!socket.destroyed) socket.write(`${JSON.stringify(message)}\n`);
  };

  const onLine = async (socket, line) => {
    let request;
    try {
      request = JSON.parse(line);
    } catch {
      reply(socket, { id: null, error: { message: "Malformed request." } });
      return;
    }
    const { id, method, params, client } = request ?? {};
    try {
      // a name is a short line of words, whatever was sent
      const by = typeof client === "string" ? client.slice(0, 80) : undefined;
      const result = await handle(method, params ?? {}, by);
      reply(socket, { id, result });
    } catch (err) {
      reply(socket, { id, error: { message: err?.message ?? String(err) } });
    }
  };

  const onConnection = (socket) => {
    sockets.add(socket);
    socket.setEncoding("utf8");
    // A request arrives in many chunks when it carries an image. They are joined once, when
    // the line ends, and only the new chunk is searched for that end.
    let parts = [];
    let held = 0;
    socket.on("data", (chunk) => {
      held += chunk.length;
      if (held > MAX_REQUEST_BYTES) {
        reply(socket, { id: null, error: { message: "Request too large." } });
        socket.destroy();
        return;
      }
      if (!chunk.includes("\n")) {
        parts.push(chunk);
        return;
      }
      let buffer = parts.join("") + chunk;
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (line) onLine(socket, line);
      }
      parts = buffer ? [buffer] : [];
      held = buffer.length;
    });
    socket.on("close", () => sockets.delete(socket));
    socket.on("error", () => sockets.delete(socket));
  };

  // Resolves true when another running copy of the app answers on the socket file.
  const isAnsweredElsewhere = () =>
    new Promise((resolve) => {
      if (!fs.existsSync(socketPath)) {
        resolve(false);
        return;
      }
      const probe = net.createConnection(socketPath);
      probe.once("connect", () => {
        probe.destroy();
        resolve(true);
      });
      probe.once("error", () => resolve(false));
    });

  // A socket file left by a quit or crash would make listen() fail with EADDRINUSE.
  const removeLeftoverSocket = () => {
    try {
      fs.unlinkSync(socketPath);
    } catch (err) {
      if (err.code !== "ENOENT") throw err;
    }
  };

  const start = async () => {
    if (server) return;
    // Never take over a socket another running copy still answers on.
    if (await isAnsweredElsewhere()) {
      throw new Error(
        "Another copy of excalidraw-mac is already accepting connections from AI assistants.",
      );
    }
    removeLeftoverSocket();
    await new Promise((resolve, reject) => {
      const next = net.createServer(onConnection);
      next.once("error", (err) => {
        log.error("[mcp] Could not open the socket AI assistants connect to:", err);
        reject(err);
      });
      next.listen(socketPath, () => {
        try {
          fs.chmodSync(socketPath, 0o600);
        } catch (err) {
          next.close();
          reject(err);
          return;
        }
        server = next;
        resolve();
      });
    });
  };

  // Closing also deletes the socket file (Node does that for path sockets), so only the
  // File menu toggle stops the server. On quit the file is left behind: a bridge then gets
  // "connection refused", and the next launch replaces it.
  const stop = () =>
    new Promise((resolve) => {
      if (!server) {
        resolve();
        return;
      }
      const closing = server;
      server = null;
      for (const socket of sockets) socket.destroy();
      sockets.clear();
      closing.close(() => resolve());
    });

  return { start, stop, isRunning: () => server !== null };
};

module.exports = {
  MAX_REQUEST_BYTES,
  MCP_METHODS,
  SOCKET_FILE_NAME,
  createMcpSocketServer,
  createRendererRouter,
  parseGlobalTabId,
  toGlobalTabId,
};
