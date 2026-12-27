import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { createMcpSocketServer, createRendererRouter, MAX_REQUEST_BYTES } = require("./mcpBridge");

// --- socket server, against a real Unix socket ---

const connect = (socketPath) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath, () => resolve(socket));
    socket.once("error", reject);
  });

const request = (socket, message) =>
  new Promise((resolve) => {
    let buffer = "";
    const onData = (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      socket.off("data", onData);
      resolve(JSON.parse(buffer.slice(0, newline)));
    };
    socket.setEncoding("utf8");
    socket.on("data", onData);
    socket.write(typeof message === "string" ? message : `${JSON.stringify(message)}\n`);
  });

describe("createMcpSocketServer", () => {
  let dir;
  let socketPath;
  let server;
  let client;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcp-"));
    socketPath = path.join(dir, "mcp.sock");
  });

  afterEach(async () => {
    client?.destroy();
    await server?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("answers requests with results and errors, on an owner-only socket", async () => {
    const handle = vi.fn(async (method, params) => {
      if (method === "boom") throw new Error("nope");
      return { echo: params };
    });
    server = createMcpSocketServer({ net, fs, socketPath, handle });
    await server.start();
    expect(fs.statSync(socketPath).mode & 0o777).toBe(0o600);

    client = await connect(socketPath);
    expect(await request(client, { id: 1, method: "list_tabs", params: { a: 1 } })).toEqual({
      id: 1,
      result: { echo: { a: 1 } },
    });
    expect(await request(client, { id: 2, method: "boom" })).toEqual({
      id: 2,
      error: { message: "nope" },
    });
    expect(await request(client, "not json\n")).toEqual({
      id: null,
      error: { message: "Malformed request." },
    });
  });

  it("takes a request as large as an image, and hangs up on one that is larger", async () => {
    const handle = vi.fn(async (_method, params) => ({ got: params.data.length }));
    server = createMcpSocketServer({ net, fs, socketPath, handle });
    await server.start();

    // sent in pieces, as a socket delivers it
    client = await connect(socketPath);
    const data = "A".repeat(MAX_REQUEST_BYTES - 1024);
    expect(await request(client, { id: 1, method: "insert_image", params: { data } })).toEqual({
      id: 1,
      result: { got: data.length },
    });
    // the same connection still answers, and the big request is no longer counted
    expect(await request(client, { id: 2, method: "insert_image", params: { data } })).toEqual({
      id: 2,
      result: { got: data.length },
    });
    client.destroy();

    client = await connect(socketPath);
    const closed = new Promise((resolve) => client.once("close", resolve));
    const refused = request(client, "A".repeat(MAX_REQUEST_BYTES + 1));
    expect(await refused).toEqual({ id: null, error: { message: "Request too large." } });
    await closed;
    expect(handle).toHaveBeenCalledTimes(2);
  });

  it("leaves another running copy's socket alone", async () => {
    const other = createMcpSocketServer({ net, fs, socketPath, handle: async () => "other" });
    await other.start();
    server = createMcpSocketServer({ net, fs, socketPath, handle: async () => "mine" });
    await expect(server.start()).rejects.toThrow(/Another copy/);
    client = await connect(socketPath);
    expect(await request(client, { id: 1, method: "list_tabs" })).toEqual({
      id: 1,
      result: "other",
    });
    client.destroy();
    await other.stop();
  });

  it("replaces a stale socket file and removes the socket on stop", async () => {
    fs.writeFileSync(socketPath, "left over from a crash");
    server = createMcpSocketServer({ net, fs, socketPath, handle: async () => ({}) });
    await server.start();
    expect(server.isRunning()).toBe(true);
    await server.stop();
    expect(server.isRunning()).toBe(false);
    expect(fs.existsSync(socketPath)).toBe(false);
  });
});

// --- routing between windows ---

const fakeWindow = (id, answer) => {
  const win = {
    webContents: {
      id,
      send: vi.fn((channel, { requestId, method, params }) => {
        Promise.resolve()
          .then(() => answer(method, params))
          .then(
            (result) => router.handleResponse(id, { requestId, result }),
            (err) => router.handleResponse(id, { requestId, error: err.message }),
          );
      }),
    },
    isDestroyed: () => false,
  };
  return win;
};

let router;

describe("createRendererRouter", () => {
  let windows;
  let grantAccess;
  let focused;

  beforeEach(() => {
    windows = [
      fakeWindow(7, (method, params) =>
        method === "list_tabs"
          ? { tabs: [{ tabId: "tab-1", name: "plan" }] }
          : { tabId: params.tabId ?? "tab-1", method },
      ),
      fakeWindow(9, (method) =>
        method === "list_tabs" ? { tabs: [{ tabId: "tab-1", name: "other" }] } : { tabId: "tab-5" },
      ),
    ];
    focused = windows[1];
    grantAccess = vi.fn();
    router = createRendererRouter({
      getWindows: () => windows,
      getFocusedWindow: () => focused,
      isAllowedPath: (p) => p.endsWith(".excalidraw") && p.startsWith("/"),
      isReadableFile: (p) => p !== "/missing.excalidraw",
      grantAccess,
      timeoutMs: 50,
    });
    for (const win of windows) router.markReady(win.webContents.id);
  });

  it("waits for the first window when tabs are listed right after launch", async () => {
    windows = [];
    const answer = router.route("list_tabs");
    await Promise.resolve();
    windows = [fakeWindow(12, () => ({ tabs: [{ tabId: "tab-1", name: "plan" }] }))];
    router.markReady(12);
    expect((await answer).tabs).toEqual([
      { tabId: "w12:tab-1", name: "plan", window: 1, focusedWindow: false },
    ]);
  });

  it("holds a request until a loading window says it is ready", async () => {
    const win = fakeWindow(11, () => ({ tabs: [] }));
    windows = [win];
    router.markNotReady(11);
    const answer = router.route("list_tabs");
    await Promise.resolve();
    expect(win.webContents.send).not.toHaveBeenCalled();
    router.markReady(11);
    expect(await answer).toEqual({ tabs: [] });
  });

  it("lists every window's tabs with window-qualified ids", async () => {
    expect(await router.route("list_tabs")).toEqual({
      tabs: [
        { tabId: "w7:tab-1", name: "plan", window: 1, focusedWindow: false },
        { tabId: "w9:tab-1", name: "other", window: 2, focusedWindow: true },
      ],
    });
  });

  it("sends a tab's request to its own window, and others to the focused window", async () => {
    expect(await router.route("read_drawing_json", { tabId: "w7:tab-1" })).toEqual({
      tabId: "w7:tab-1",
      method: "read_drawing_json",
    });
    expect(windows[0].webContents.send).toHaveBeenLastCalledWith("mcp-request", {
      requestId: expect.any(Number),
      method: "read_drawing_json",
      params: { tabId: "tab-1" },
    });
    // who is asking goes to the window with the request
    await router.route("read_drawing_json", { tabId: "w7:tab-1" }, "codex-mcp-client");
    expect(windows[0].webContents.send).toHaveBeenLastCalledWith("mcp-request", {
      requestId: expect.any(Number),
      method: "read_drawing_json",
      params: { tabId: "tab-1" },
      client: "codex-mcp-client",
    });
    expect(await router.route("new_tab")).toEqual({ tabId: "w9:tab-5" });
  });

  it("writes an exported image through main, next to the drawing", async () => {
    const writeExport = vi.fn(async ({ drawingPath, format }) => ({
      path: drawingPath.replace(".excalidraw", `.${format}`),
      format,
      bytes: 3,
    }));
    windows = [
      fakeWindow(4, () => ({
        tabId: "tab-2",
        drawingPath: "/d/plan.excalidraw",
        format: "png",
        data: "AAAA",
        width: 800,
        height: 600,
      })),
    ];
    router = createRendererRouter({
      getWindows: () => windows,
      getFocusedWindow: () => windows[0],
      isAllowedPath: () => true,
      isReadableFile: () => true,
      writeExport,
      timeoutMs: 50,
    });
    router.markReady(4);
    expect(await router.route("export_image", { fileName: "cover", includeImage: true })).toEqual({
      tabId: "w4:tab-2",
      path: "/d/plan.png",
      format: "png",
      bytes: 3,
      width: 800,
      height: 600,
      image: "AAAA",
    });
    expect(writeExport).toHaveBeenCalledWith({
      drawingPath: "/d/plan.excalidraw",
      format: "png",
      data: "AAAA",
      fileName: "cover",
    });
  });

  it("picks the save path in main, sends it to the window, and records the saved file", async () => {
    const pickSavePath = vi.fn(async (fileName) => `/drawings/${fileName}.excalidraw`);
    const onSaved = vi.fn();
    windows = [fakeWindow(4, (_method, params) => ({ tabId: "tab-2", path: params.filePath }))];
    router = createRendererRouter({
      getWindows: () => windows,
      getFocusedWindow: () => windows[0],
      isAllowedPath: () => true,
      isReadableFile: () => true,
      pickSavePath,
      onSaved,
      timeoutMs: 50,
    });
    router.markReady(4);
    expect(await router.route("save_as", { tabId: "w4:tab-2", fileName: "Flow" })).toEqual({
      tabId: "w4:tab-2",
      path: "/drawings/Flow.excalidraw",
    });
    expect(windows[0].webContents.send).toHaveBeenLastCalledWith("mcp-request", {
      requestId: expect.any(Number),
      method: "save_as",
      params: { tabId: "tab-2", filePath: "/drawings/Flow.excalidraw" },
    });
    expect(onSaved).toHaveBeenCalledWith("/drawings/Flow.excalidraw");

    // a name main refuses never reaches the window
    pickSavePath.mockRejectedValueOnce(new Error("fileName must be a plain file name"));
    windows[0].webContents.send.mockClear();
    await expect(router.route("save_as", { fileName: "../x" })).rejects.toThrow(/plain/);
    expect(windows[0].webContents.send).not.toHaveBeenCalled();
  });

  it("has main check and copy an inserted video, and tells the window where it ended up", async () => {
    const prepareVideo = vi.fn(async ({ path: source }) => ({
      path: source.replace("/agent/", "/drawings/excalidraw-videos/plan/"),
      copied: true,
    }));
    const tabs = [
      { tabId: "tab-1", filePath: null, active: false },
      { tabId: "tab-2", filePath: "/drawings/plan.excalidraw", active: true },
    ];
    windows = [
      fakeWindow(4, (method, params) =>
        method === "list_tabs" ? { tabs } : { tabId: params.tabId, id: "v1", path: params.path },
      ),
    ];
    router = createRendererRouter({
      getWindows: () => windows,
      getFocusedWindow: () => windows[0],
      isAllowedPath: () => true,
      isReadableFile: () => true,
      prepareVideo,
      timeoutMs: 50,
    });
    router.markReady(4);

    // no tab named: the one the user is looking at, whose file names the folder
    expect(await router.route("insert_video", { path: "/agent/take.mov", x: 5 })).toEqual({
      tabId: "w4:tab-2",
      id: "v1",
      path: "/drawings/excalidraw-videos/plan/take.mov",
      copied: true,
    });
    expect(prepareVideo).toHaveBeenLastCalledWith({
      path: "/agent/take.mov",
      drawingPath: "/drawings/plan.excalidraw",
      copy: true,
    });
    expect(windows[0].webContents.send).toHaveBeenLastCalledWith("mcp-request", {
      requestId: expect.any(Number),
      method: "insert_video",
      params: { tabId: "tab-2", path: "/drawings/excalidraw-videos/plan/take.mov", x: 5 },
    });

    // an Untitled tab, and a link to the file where it is
    await router.route("insert_video", { tabId: "w4:tab-1", path: "/agent/b.mov", copy: false });
    expect(prepareVideo).toHaveBeenLastCalledWith({
      path: "/agent/b.mov",
      drawingPath: null,
      copy: false,
    });

    // a file main refuses, or a tab that has gone, never reaches the drawing
    windows[0].webContents.send.mockClear();
    prepareVideo.mockRejectedValueOnce(new Error("/agent/x.mov is not an MP4"));
    await expect(router.route("insert_video", { path: "/agent/x.mov" })).rejects.toThrow(/MP4/);
    await expect(
      router.route("insert_video", { tabId: "w4:tab-9", path: "/agent/take.mov" }),
    ).rejects.toThrow(/No tab with id "w4:tab-9"/);
    const sent = windows[0].webContents.send.mock.calls.map(([, request]) => request.method);
    expect(sent).toEqual(["list_tabs", "list_tabs"]);
  });

  it("takes a video's pictures in main, from what the window says to look at", async () => {
    const grabVideoFrames = vi.fn(async () => ({
      path: "/d/take.mov",
      length: 41.5,
      pixels: { width: 1920, height: 1080 },
      frames: [{ seconds: 12.4, data: "AAAA" }],
    }));
    const video = { link: "file:///d/take.mov", drawingPath: "/d/plan.excalidraw" };
    windows = [
      fakeWindow(4, (_method, params) => ({
        tabId: "tab-2",
        id: params.id,
        userAt: 12.4,
        times: [12.4],
        video,
      })),
    ];
    router = createRendererRouter({
      getWindows: () => windows,
      getFocusedWindow: () => windows[0],
      isAllowedPath: () => true,
      isReadableFile: () => true,
      grabVideoFrames,
      timeoutMs: 50,
    });
    router.markReady(4);
    expect(await router.route("view_video_frames", { id: "v1" })).toEqual({
      tabId: "w4:tab-2",
      id: "v1",
      userAt: 12.4,
      path: "/d/take.mov",
      length: 41.5,
      pixels: { width: 1920, height: 1080 },
      frames: [{ seconds: 12.4, data: "AAAA" }],
    });
    expect(grabVideoFrames).toHaveBeenCalledWith({ video, times: [12.4] });

    grabVideoFrames.mockRejectedValueOnce(new Error("The video's file is not at /d/take.mov"));
    await expect(router.route("view_video_frames", { id: "v1" })).rejects.toThrow(/not at/);
  });

  it("refuses unknown methods, bad tab ids and files it may not open", async () => {
    await expect(router.route("rm_rf")).rejects.toThrow(/Unknown method/);
    await expect(router.route("read_drawing_json", { tabId: "tab-1" })).rejects.toThrow(
      /list_tabs/,
    );
    await expect(router.route("read_drawing_json", { tabId: "w99:tab-1" })).rejects.toThrow(
      /closed/,
    );
    await expect(router.route("open_file", { filePath: "/etc/passwd" })).rejects.toThrow(
      /\.excalidraw/,
    );
    await expect(router.route("open_file", { filePath: "/missing.excalidraw" })).rejects.toThrow(
      /Cannot read/,
    );
    expect(grantAccess).not.toHaveBeenCalled();
  });

  it("gives the page access to a file an assistant opens", async () => {
    windows = [fakeWindow(3, () => ({ tabId: "tab-1" }))];
    focused = windows[0];
    router.markReady(3);
    await router.route("open_file", { filePath: "/d/plan.excalidraw" });
    expect(grantAccess.mock.calls).toEqual([["/d/plan.excalidraw"]]);
  });

  it("times out when a window never answers, and ignores answers from the wrong window", async () => {
    windows = [{ webContents: { id: 3, send: vi.fn() }, isDestroyed: () => false }];
    focused = null;
    router.markReady(3);
    const pending = router.route("list_tabs");
    await Promise.resolve();
    const { requestId } = windows[0].webContents.send.mock.calls[0][1];
    router.handleResponse(4, { requestId, result: { tabs: [] } });
    await expect(pending).rejects.toThrow(/did not answer/);
  });

  it("fails a closed window's requests right away", async () => {
    windows = [{ webContents: { id: 3, send: vi.fn() }, isDestroyed: () => false }];
    const pending = router.route("view_drawing_image", { tabId: "w3:tab-1" });
    router.forgetWindow(3);
    await expect(pending).rejects.toThrow(/closed/);
  });
});
