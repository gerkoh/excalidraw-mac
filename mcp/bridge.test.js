import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  APP_BUNDLE_ID,
  NOT_RUNNING,
  NOT_STARTED,
  callApp,
  defaultSocketPath,
  launchApp,
  launchCommand,
} = require("./socketClient.cjs");
const { TOOLS, toToolResult, toToolError } = require("./tools.cjs");
const { createServer, preferencesGiver, readPreferences } = require("./server.cjs");
const { MAX_IMAGE_FILE_BYTES, readImageFile, sniffImageType } = require("./imageFile.cjs");
const { resolveVideoFile } = require("./videoFile.cjs");
const {
  MAX_TABLE_FILE_BYTES,
  makeTablePager,
  prepareTable,
  readTableFile,
} = require("./tableFile.cjs");
const { createMcpSocketServer, MAX_REQUEST_BYTES, MCP_METHODS } = require("../electron/mcpBridge");

describe("socketClient", () => {
  let dir;
  let socketPath;
  let server;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpc-"));
    socketPath = path.join(dir, "mcp.sock");
  });

  afterEach(async () => {
    await server?.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("round-trips a call through the app's socket server", async () => {
    server = createMcpSocketServer({
      net,
      fs,
      socketPath,
      handle: async (method, params) => {
        if (method === "read_drawing_json") throw new Error("No tab with id");
        return { method, params };
      },
    });
    await server.start();
    expect(await callApp(socketPath, "list_tabs", {})).toEqual({ method: "list_tabs", params: {} });
    await expect(callApp(socketPath, "read_drawing_json", {})).rejects.toThrow("No tab with id");
  });

  it("tells the app who is asking, when the assistant gave its name", async () => {
    const handle = vi.fn(async () => "ok");
    server = createMcpSocketServer({ net, fs, socketPath, handle });
    await server.start();
    await callApp(socketPath, "list_tabs", {}, { client: "codex-mcp-client" });
    expect(handle).toHaveBeenLastCalledWith("list_tabs", {}, "codex-mcp-client");
    await callApp(socketPath, "list_tabs", {});
    expect(handle).toHaveBeenLastCalledWith("list_tabs", {}, undefined);
    // a name is a short line, whatever is sent in its place
    await callApp(socketPath, "list_tabs", {}, { client: "x".repeat(500) });
    expect(handle.mock.lastCall[2]).toHaveLength(80);
    await callApp(socketPath, "list_tabs", {}, { client: { name: "not words" } });
    expect(handle.mock.lastCall[2]).toBeUndefined();
  });

  it("says the app is not running when nothing listens and starting it is off", async () => {
    await expect(callApp(socketPath, "list_tabs", {}, { launch: null })).rejects.toThrow(
      NOT_RUNNING,
    );
  });

  it("starts the app when nothing listens, then sends the request once it is up", async () => {
    const launch = vi.fn(() => {
      // the app takes a moment to open its socket
      setTimeout(() => {
        server = createMcpSocketServer({ net, fs, socketPath, handle: async () => "hello" });
        server.start();
      }, 150);
    });
    expect(await callApp(socketPath, "list_tabs", {}, { launch, pollMs: 50 })).toBe("hello");
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("gives up with a clear message when the started app never answers", async () => {
    const launch = vi.fn();
    await expect(
      callApp(socketPath, "list_tabs", {}, { launch, startWaitMs: 200, pollMs: 50 }),
    ).rejects.toThrow(NOT_STARTED);
    expect(launch).toHaveBeenCalledTimes(1);
  });

  it("does not start the app for errors from a running app", async () => {
    server = createMcpSocketServer({
      net,
      fs,
      socketPath,
      handle: async () => {
        throw new Error("No tab with id");
      },
    });
    await server.start();
    const launch = vi.fn();
    await expect(callApp(socketPath, "read_drawing_json", {}, { launch })).rejects.toThrow(
      "No tab with id",
    );
    expect(launch).not.toHaveBeenCalled();
  });

  it("finds the socket in the app's data folder unless told otherwise", () => {
    expect(defaultSocketPath({}, "/Users/me")).toBe(
      "/Users/me/Library/Application Support/excalidraw-mac/mcp.sock",
    );
    expect(defaultSocketPath({ EXCALIDRAW_MAC_SOCKET: "/tmp/x.sock" }, "/Users/me")).toBe(
      "/tmp/x.sock",
    );
  });
});

describe("launchCommand", () => {
  it("opens the installed app by bundle id unless a launch command is given", () => {
    expect(launchCommand({})).toEqual(["/usr/bin/open", "-b", APP_BUNDLE_ID]);
    expect(
      launchCommand({ EXCALIDRAW_MAC_LAUNCH: JSON.stringify(["/x/Electron", "/code/app"]) }),
    ).toEqual(["/x/Electron", "/code/app"]);
    expect(() => launchCommand({ EXCALIDRAW_MAC_LAUNCH: '"not an array"' })).toThrow(/JSON array/);
  });
});

describe("launchApp", () => {
  it("starts the app detached, without the bridge's run-as-Node setting", () => {
    const child = { on: vi.fn(), unref: vi.fn() };
    const spawnProcess = vi.fn(() => child);
    launchApp(
      {
        ELECTRON_RUN_AS_NODE: "1",
        HOME: "/Users/me",
        EXCALIDRAW_MAC_LAUNCH: JSON.stringify(["/x/excalidraw-mac", "--user-data-dir=/tmp/p"]),
      },
      spawnProcess,
    );
    const [command, args, options] = spawnProcess.mock.calls[0];
    expect(command).toBe("/x/excalidraw-mac");
    expect(args).toEqual(["--user-data-dir=/tmp/p"]);
    expect(options).toMatchObject({ detached: true, stdio: "ignore" });
    expect(options.env).not.toHaveProperty("ELECTRON_RUN_AS_NODE");
    expect(options.env.HOME).toBe("/Users/me");
    expect(child.unref).toHaveBeenCalled();
  });
});

describe("tools", () => {
  it("offers exactly the methods the app accepts", () => {
    expect(TOOLS.map((tool) => tool.name).sort()).toEqual([...MCP_METHODS].sort());
  });

  it("checks inputs before they reach the app", () => {
    const add = TOOLS.find((tool) => tool.name === "add_elements").inputSchema;
    expect(add.safeParse({ elements: [] }).success).toBe(false);
    expect(add.safeParse({ elements: [{ type: "star", x: 0, y: 0 }] }).success).toBe(false);
    const parsed = add.parse({ elements: [{ type: "rectangle", x: 0, y: 0, evil: "drop" }] });
    expect(parsed.elements[0]).not.toHaveProperty("evil");
  });

  it("passes read scopes and highlighting through to the app", () => {
    const read = TOOLS.find((tool) => tool.name === "read_drawing_json");
    expect(read.inputSchema.parse({ scope: "selection" })).toEqual({ scope: "selection" });
    expect(read.inputSchema.safeParse({ scope: "everything" }).success).toBe(false);
    expect(read.description).toMatch(/"this"/);
    const fit = TOOLS.find((tool) => tool.name === "fit_view");
    expect(fit.inputSchema.parse({ ids: ["a", "b"], highlight: true })).toEqual({
      ids: ["a", "b"],
      highlight: true,
    });
  });

  it("insert_math needs LaTeX and takes a spot, colour, size or a formula to replace", () => {
    const math = TOOLS.find((tool) => tool.name === "insert_math").inputSchema;
    expect(math.safeParse({}).success).toBe(false);
    expect(math.safeParse({ latex: "" }).success).toBe(false);
    expect(
      math.parse({ latex: "x^2", x: 1, y: 2, color: "#e03131", fontSize: 32, replace: "f1" }),
    ).toEqual({ latex: "x^2", x: 1, y: 2, color: "#e03131", fontSize: 32, replace: "f1" });
  });

  it("plot_graph needs at least one function and two-number ranges", () => {
    const graph = TOOLS.find((tool) => tool.name === "plot_graph").inputSchema;
    expect(graph.safeParse({ functions: [] }).success).toBe(false);
    expect(graph.safeParse({ functions: [{ expression: "x" }], xRange: [1] }).success).toBe(false);
    expect(
      graph.parse({ functions: [{ expression: "x", color: "#e03131" }], xRange: [0, 1] }),
    ).toEqual({ functions: [{ expression: "x", color: "#e03131" }], xRange: [0, 1] });
  });

  it("insert_code needs code and takes a language, spot, size or a block to replace", () => {
    const code = TOOLS.find((tool) => tool.name === "insert_code").inputSchema;
    expect(code.safeParse({ language: "cpp" }).success).toBe(false);
    expect(code.safeParse({ code: "" }).success).toBe(false);
    expect(code.safeParse({ code: "x", fontSize: 100 }).success).toBe(false);
    const full = { code: "int a;", language: "cpp", x: 1, y: 2, fontSize: 20, replace: "c1" };
    expect(code.parse(full)).toEqual(full);
  });

  it("add_elements and update_elements take what a user can draw by hand", () => {
    const add = TOOLS.find((tool) => tool.name === "add_elements").inputSchema.strict();
    const drawn = {
      elements: [
        { type: "draw", x: 0, y: 0, points: Array.from({ length: 500 }, (_, at) => [at, at % 7]) },
        { type: "arrow", from: "a", to: "b", elbowed: true, endArrowhead: "crowfoot_many" },
        {
          type: "rectangle",
          x: 0,
          y: 0,
          angle: 0.3,
          corners: "sharp",
          locked: true,
          link: "https://example.com/doc",
        },
      ],
    };
    expect(add.parse(drawn)).toEqual(drawn);
    const one = (extra) =>
      add.safeParse({ elements: [{ type: "rectangle", x: 0, y: 0, ...extra }] });
    expect(one({ link: "javascript:alert(1)" }).success).toBe(false);
    expect(one({ link: "file:///etc/passwd" }).success).toBe(false);
    expect(one({ corners: "soft" }).success).toBe(false);
    expect(one({ endArrowhead: "star" }).success).toBe(false);

    const update = TOOLS.find((tool) => tool.name === "update_elements").inputSchema.strict();
    const changed = {
      updates: [
        { id: "a", locked: true, group: "pair", corners: "round", layer: "front" },
        { id: "b", link: "none", group: "none", layer: "backward", angle: 1 },
        { id: "c", link: "mailto:someone@example.com" },
      ],
    };
    expect(update.parse(changed)).toEqual(changed);
    const cropTo = (crop) => update.safeParse({ updates: [{ id: "a", crop }] }).success;
    expect(cropTo({ x: 0, y: 0, width: 0.5, height: 1 })).toBe(true);
    expect(cropTo("none")).toBe(true);
    expect(cropTo({ x: 0, y: 0, width: 0, height: 1 })).toBe(false);
    expect(cropTo({ x: 0, y: 0, width: 1.5, height: 1 })).toBe(false);
    expect(cropTo({ x: 0, y: 0, width: 0.5 })).toBe(false);
    expect(update.safeParse({ updates: [{ id: "a", layer: "top" }] }).success).toBe(false);
    expect(update.safeParse({ updates: [{ id: "a", link: "ftp://x" }] }).success).toBe(false);
  });

  it("insert_table takes rows from a file: its path, conditions, and which page of how many rows", () => {
    const tool = TOOLS.find((candidate) => candidate.name === "insert_table");
    const table = tool.inputSchema.strict();
    const asked = {
      file: {
        path: "~/data/accounts.csv",
        where: [
          { column: "plan", how: "is", value: "Pro" },
          { column: "views", how: "atLeast", value: 100 },
          { column: "email", how: "filled" },
        ],
        rowsPerPage: 50,
        page: 3,
        headed: false,
      },
      columns: [{ name: "plan", type: "badge" }],
      title: "Accounts",
    };
    expect(table.parse(asked)).toEqual(asked);
    expect(table.safeParse({ file: { path: "a.csv" } }).success).toBe(true);
    expect(table.safeParse({ file: {} }).success).toBe(false);
    expect(table.safeParse({ file: { path: "a.csv", rowsPerPage: 101 } }).success).toBe(false);
    expect(table.safeParse({ file: { path: "a.csv", page: 0 } }).success).toBe(false);
    expect(
      table.safeParse({ file: { path: "a.csv", where: [{ column: "a", how: "like", value: 1 }] } })
        .success,
    ).toBe(false);

    // the bridge reads the file and picks the page: the app is sent a table, never the path
    const page = vi.fn(() => ({
      table: { title: "Accounts", columns: [{ name: "plan", type: "badge" }], rows: [["Pro"]] },
      file: { rows: 60, matched: 30, shown: "21\u201330", page: 3, pages: 3, columns: ["plan"] },
    }));
    expect(tool.prepare).toBe(prepareTable);
    expect(prepareTable({ ...asked, tabId: "t", index: true }, page)).toEqual({
      tabId: "t",
      index: true,
      title: "Accounts",
      columns: [{ name: "plan", type: "badge" }],
      rows: [["Pro"]],
      fileInfo: {
        rows: 60,
        matched: 30,
        shown: "21\u201330",
        page: 3,
        pages: 3,
        columns: ["plan"],
      },
    });
    expect(page).toHaveBeenCalledWith(asked.file, { columns: asked.columns, title: "Accounts" });
    // rows given directly: nothing is read
    const given = { columns: [{ name: "a" }], rows: [["x"]] };
    expect(prepareTable(given, page)).toEqual(given);
    expect(page).toHaveBeenCalledTimes(1);
    expect(() => prepareTable({ file: asked.file, rows: [["x"]] }, page)).toThrow(
      /`rows` or `file`, not both/,
    );
    expect(() => prepareTable({ file: asked.file, totalRows: 9 }, page)).toThrow(
      /leave totalRows out/,
    );
  });

  it("insert_table takes typed columns and what marks a table up", () => {
    const table = TOOLS.find((tool) => tool.name === "insert_table").inputSchema.strict();
    expect(table.safeParse({ columns: [], rows: [["x"]] }).success).toBe(false);
    expect(table.safeParse({ columns: [{ name: "a", type: "date" }], rows: [["x"]] }).success).toBe(
      false,
    );
    expect(
      table.safeParse({ columns: [{ name: "a", colors: { x: "puce" } }], rows: [["x"]] }).success,
    ).toBe(false);
    expect(table.safeParse({ columns: [{ name: "a" }], rows: [[{ text: "x" }]] }).success).toBe(
      false,
    );
    expect(
      table.safeParse({ kind: "schema", columns: [{ name: "a" }], rows: [["x"]] }).success,
    ).toBe(false);
    const full = {
      kind: "general",
      title: "Accounts",
      columns: [
        { name: "Account", type: "code", align: "left" },
        { name: "Signs in with", type: "badge", colors: { Google: "blue" }, calculate: "unique" },
        { name: "Member", type: "check", calculate: "checked" },
        { name: "Views", type: "number", calculate: "sum" },
      ],
      rows: [
        ["u-305", "Email + password", true, 12],
        ["u-104", "Google", false, null],
      ],
      highlight: [2],
      footer: ["Rule", "", "", "One email = one account"],
      index: true,
      totalRows: 41,
      firstRow: 3,
      note: "oldest first",
      fontSize: 16,
      x: 1,
      y: 2,
      replace: "t1",
      frameId: "slide-1",
    };
    expect(table.parse(full)).toEqual(full);
  });

  it("insert_image needs a path and takes a description, source, spot, width or slide", () => {
    const image = TOOLS.find((tool) => tool.name === "insert_image").inputSchema.strict();
    expect(image.safeParse({ description: "a page" }).success).toBe(false);
    expect(image.safeParse({ path: "/s/a.png", width: 4 }).success).toBe(false);
    // the bytes come from the file, never from the caller
    expect(image.safeParse({ path: "/s/a.png", data: "AAAA" }).success).toBe(false);
    const full = {
      path: "/s/a.png",
      description: "Login page",
      source: "https://example.com/login",
      x: 1,
      y: 2,
      width: 400,
      frameId: "slide-1",
    };
    expect(image.parse(full)).toEqual(full);
  });

  it("insert_image sends the app the file's bytes in place of its path", () => {
    const tool = TOOLS.find((candidate) => candidate.name === "insert_image");
    const read = vi.fn(() => ({ data: "AAAA", mimeType: "image/png" }));
    expect(tool.prepare({ path: "/s/a.png", description: "Login page", x: 5 }, read)).toEqual({
      description: "Login page",
      x: 5,
      data: "AAAA",
      mimeType: "image/png",
    });
    expect(read).toHaveBeenCalledWith("/s/a.png");
  });

  it("insert_video needs a path, and sends the app the full path of a file that is a video", () => {
    const tool = TOOLS.find((candidate) => candidate.name === "insert_video");
    const schema = tool.inputSchema.strict();
    expect(schema.safeParse({ description: "a run" }).success).toBe(false);
    // a video is linked, never sent, and always copied: there is no way to ask otherwise
    expect(schema.safeParse({ path: "/s/a.mov", data: "AAAA" }).success).toBe(false);
    expect(schema.safeParse({ path: "/s/a.mov", copy: false }).success).toBe(false);
    const full = {
      path: "out/a.mov",
      description: "Checkout after the fix",
      x: 1,
      y: 2,
      width: 640,
      frameId: "slide-1",
    };
    expect(schema.parse(full)).toEqual(full);

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mcpv-"));
    try {
      fs.mkdirSync(path.join(dir, "out"));
      const video = path.join(dir, "out", "a.mov");
      fs.writeFileSync(video, Buffer.from("\0\0\0\x14ftypqt  and the rest", "latin1"));
      const notes = path.join(dir, "notes.mov");
      fs.writeFileSync(notes, "words");
      fs.writeFileSync(path.join(dir, "a.txt"), "words");
      const resolve = (given) => resolveVideoFile(given, { cwd: dir, home: dir });
      // the agent's own folder, and its home
      expect(tool.prepare({ path: "out/a.mov", x: 5 }, resolve)).toEqual({ path: video, x: 5 });
      expect(resolve("~/out/a.mov")).toEqual({ path: video });
      expect(() => resolve("")).toThrow(/path is needed/);
      expect(() => resolve("out/none.mov")).toThrow(`No file at ${dir}/out/none.mov.`);
      expect(() => resolve("out")).toThrow(/is not a file/);
      expect(() => resolve("a.txt")).toThrow(/is not an MP4, MOV, M4V or WebM video\./);
      expect(() => resolve("notes.mov")).toThrow(/may still be recording/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("view_video_frames needs the video, and gives each picture after the second it shows", () => {
    const tool = TOOLS.find((candidate) => candidate.name === "view_video_frames");
    expect(tool.annotations).toEqual({ readOnlyHint: true });
    const schema = tool.inputSchema.strict();
    expect(schema.safeParse({ at: 3 }).success).toBe(false);
    expect(schema.safeParse({ id: "v1", count: 7 }).success).toBe(false);
    expect(schema.safeParse({ id: "v1", at: -1 }).success).toBe(false);
    const full = { tabId: "w1:tab-1", id: "v1", at: 12.4, count: 3, step: 0.5 };
    expect(schema.parse(full)).toEqual(full);

    const result = toToolResult(tool, {
      tabId: "w1:tab-1",
      id: "v1",
      userAt: 12.4,
      path: "/d/take.mov",
      length: 41.5,
      frames: [
        { seconds: 11.9, data: "AAAA" },
        { seconds: 12.4, data: "BBBB" },
      ],
    });
    expect(result.content).toEqual([
      {
        type: "text",
        text: JSON.stringify({
          tabId: "w1:tab-1",
          id: "v1",
          userAt: 12.4,
          path: "/d/take.mov",
          length: 41.5,
          frames: [11.9, 12.4],
        }),
      },
      { type: "text", text: "11.9 s" },
      { type: "image", data: "AAAA", mimeType: "image/jpeg" },
      { type: "text", text: "12.4 s" },
      { type: "image", data: "BBBB", mimeType: "image/jpeg" },
    ]);
  });

  it("update_elements takes a picture's description and source", () => {
    const update = TOOLS.find((tool) => tool.name === "update_elements").inputSchema;
    const updates = [{ id: "img", description: "Login page", source: "https://example.com" }];
    expect(update.parse({ updates })).toEqual({ updates });
  });

  it("close_tab needs to be told which tab", () => {
    const close = TOOLS.find((tool) => tool.name === "close_tab").inputSchema;
    expect(close.safeParse({}).success).toBe(false);
    expect(close.parse({ tabId: "w1:tab-2" })).toEqual({ tabId: "w1:tab-2" });
  });

  it("turns replies into text or image results, and failures into tool errors", () => {
    const view = TOOLS.find((tool) => tool.name === "view_drawing_image");
    expect(
      toToolResult(view, { tabId: "w1:tab-1", image: "AAA", mimeType: "image/png" }).content[0],
    ).toEqual({
      type: "image",
      data: "AAA",
      mimeType: "image/png",
    });
    // a note that the picture is too small to read travels with it
    const far = toToolResult(view, {
      tabId: "t",
      image: "A",
      mimeType: "image/png",
      note: "small",
    });
    expect(JSON.parse(far.content[1].text)).toEqual({ tabId: "t", note: "small" });
    // a drawn slide comes back with its picture
    const draw = TOOLS.find((tool) => tool.name === "draw_table");
    const drawn = toToolResult(draw, { slide: "slide-1", image: "C", mimeType: "image/png" });
    expect(drawn.content[0]).toEqual({ type: "image", data: "C", mimeType: "image/png" });
    expect(JSON.parse(drawn.content[1].text)).toEqual({ slide: "slide-1" });
    const exportTool = TOOLS.find((tool) => tool.name === "export_image");
    const exported = toToolResult(exportTool, { path: "/d/plan.png", image: "BBB" });
    expect(JSON.parse(exported.content[0].text)).toEqual({ path: "/d/plan.png" });
    expect(exported.content[1]).toEqual({ type: "image", data: "BBB", mimeType: "image/png" });
    expect(toToolResult(exportTool, { path: "/d/plan.svg" }).content).toHaveLength(1);
    const list = TOOLS.find((tool) => tool.name === "list_tabs");
    expect(JSON.parse(toToolResult(list, { tabs: [] }).content[0].text)).toEqual({ tabs: [] });
    expect(toToolError(new Error("nope"))).toEqual({
      isError: true,
      content: [{ type: "text", text: "nope" }],
    });
  });

  it("reads the preferences file of the folder the agent works in", () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "prefs-"));
    expect(readPreferences(folder)).toBeNull();
    fs.writeFileSync(path.join(folder, "excalidraw.preferences.md"), "\n One point per slide.\n");
    expect(readPreferences(folder)).toEqual({
      path: path.join(folder, "excalidraw.preferences.md"),
      text: "One point per slide.",
    });
    // Claude Desktop starts the server in "/"
    expect(readPreferences("/")).toBeNull();
    fs.rmSync(folder, { recursive: true });
  });

  it("gives the preferences with list_tabs, and with any reply until the agent has them", () => {
    let file = { path: "/p/excalidraw.preferences.md", text: "One point per slide." };
    const give = preferencesGiver(() => file);
    const read = { name: "read_drawing_json" };
    const list = { name: "list_tabs" };
    // an agent already at work never lists the tabs again: its next reply carries them
    expect(give(read, { elements: [] })).toEqual({ elements: [], preferences: file });
    expect(give(read, { elements: [] })).toEqual({ elements: [] });
    expect(give(list, { tabs: [] })).toEqual({ tabs: [], preferences: file });
    // edited, they are given again
    file = { ...file, text: "Two points." };
    expect(give(read, {}).preferences.text).toBe("Two points.");
    expect(give(read, {})).toEqual({});
    file = null;
    expect(give(list, { tabs: [] })).toEqual({ tabs: [] });
  });

  it("refuses an argument a tool doesn't take", () => {
    const arrange = TOOLS.find((tool) => tool.name === "arrange_slides").inputSchema.strict();
    expect(arrange.safeParse({ order: ["a"] }).success).toBe(true);
    const old = arrange.safeParse({ sections: [{ title: "Story", slides: ["a"] }] });
    expect(old.success).toBe(false);
    expect(JSON.stringify(old.error.issues)).toMatch(/sections/);
  });

  it("builds an MCP server that registers every tool", () => {
    const call = vi.fn();
    expect(() => createServer({ socketPath: "/tmp/none.sock", call })).not.toThrow();
  });
});

describe("the server, spoken to as an assistant speaks to it", () => {
  // a line to the server in place of stdio: what is put on it reaches the server, and what
  // the server says back is kept
  const connect = async (options) => {
    const said = [];
    const transport = {
      start: async () => {},
      close: async () => {},
      send: async (message) => {
        said.push(message);
      },
    };
    const server = createServer({ socketPath: "/tmp/app.sock", ...options });
    await server.connect(transport);
    let next = 0;
    const ask = async (method, params) => {
      next += 1;
      const id = next;
      transport.onmessage({ jsonrpc: "2.0", id, method, params });
      await vi.waitFor(() => expect(said.some((message) => message.id === id)).toBe(true));
      return said.find((message) => message.id === id);
    };
    const hello = async (name) => {
      await ask("initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name, version: "1" },
      });
      transport.onmessage({ jsonrpc: "2.0", method: "notifications/initialized" });
    };
    const use = (name, args) => ask("tools/call", { name, arguments: args });
    return { ask, hello, use };
  };
  const textOf = (reply) => reply.result.content.find((part) => part.type === "text").text;

  it("says how to use it, and offers every tool with what it takes", async () => {
    const { ask } = await connect({ call: vi.fn() });
    const hello = await ask("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "any", version: "1" },
    });
    expect(hello.result.serverInfo).toMatchObject({ name: "excalidraw-mac" });
    expect(hello.result.instructions).toMatch(/Call list_tabs first/);
    const listed = (await ask("tools/list", {})).result.tools;
    expect(listed.map((tool) => tool.name)).toEqual(TOOLS.map((tool) => tool.name));
    const byName = Object.fromEntries(listed.map((tool) => [tool.name, tool]));
    expect(byName.delete_elements.annotations).toMatchObject({ destructiveHint: true });
    expect(byName.list_tabs.description).toBe(
      TOOLS.find((tool) => tool.name === "list_tabs").description,
    );
    expect(byName.delete_elements.inputSchema.required).toEqual(["ids"]);
  });

  it("passes a call to the app with who is asking, and gives back what the app said", async () => {
    const call = vi.fn(async () => ({ tabs: [{ tabId: "w1:tab-1" }] }));
    const { hello, use } = await connect({ call, preferences: () => null });
    await hello("codex-mcp-client");
    const reply = await use("list_tabs", {});
    expect(call).toHaveBeenCalledWith(
      "/tmp/app.sock",
      "list_tabs",
      {},
      { client: "codex-mcp-client" },
    );
    expect(reply.result.isError).toBeUndefined();
    expect(JSON.parse(textOf(reply))).toEqual({ tabs: [{ tabId: "w1:tab-1" }] });
  });

  it("gives the user's notes with the tabs, and with another reply only when they are news", async () => {
    let notes = { path: "/work/excalidraw.preferences.md", text: "few words a slide" };
    const call = vi.fn(async () => ({ ok: true }));
    const { hello, use } = await connect({ call, preferences: () => notes });
    await hello("any");
    expect(JSON.parse(textOf(await use("list_tabs", {}))).preferences).toEqual(notes);
    expect(JSON.parse(textOf(await use("fit_view", {})))).toEqual({ ok: true });
    notes = { ...notes, text: "more room between boxes" };
    expect(JSON.parse(textOf(await use("fit_view", {}))).preferences).toEqual(notes);
  });

  it("sends a tool what its own preparing makes of the arguments, and a picture as a picture", async () => {
    const call = vi.fn(async () => ({ image: "AAAA", mimeType: "image/png", tabId: "t" }));
    const { hello, use } = await connect({ call, preferences: () => null });
    await hello("any");
    // rows given directly pass through the table tool's preparing untouched
    const table = { columns: [{ name: "a" }], rows: [["x"]] };
    await use("insert_table", table);
    expect(call.mock.calls[0].slice(1, 3)).toEqual(["insert_table", table]);
    const seen = await use("view_drawing_image", {});
    expect(seen.result.content).toEqual([
      { type: "image", data: "AAAA", mimeType: "image/png" },
      { type: "text", text: '{"tabId":"t"}' },
    ]);
  });

  it("answers with the reason, as an error, when the app refuses or a file can't be read", async () => {
    const call = vi.fn(async () => {
      throw new Error("Edits by AI assistants are turned off.");
    });
    const { hello, use } = await connect({ call, preferences: () => null });
    await hello("any");
    const refused = await use("fit_view", {});
    expect(refused.result.isError).toBe(true);
    expect(textOf(refused)).toBe("Edits by AI assistants are turned off.");
    // the file is read before the app is asked: the app never hears of this one
    call.mockClear();
    const missing = await use("insert_image", { path: "/nowhere/none.png", description: "x" });
    expect(missing.result.isError).toBe(true);
    expect(textOf(missing)).toMatch(/No file at \/nowhere\/none\.png/);
    expect(call).not.toHaveBeenCalled();
  });

  it("refuses an argument a tool doesn't take, without asking the app", async () => {
    const call = vi.fn();
    const { hello, use } = await connect({ call, preferences: () => null });
    await hello("any");
    const reply = await use("list_tabs", { tab: "w1:tab-1" });
    const refused = reply.error ?? (reply.result.isError && reply.result);
    expect(refused).toBeTruthy();
    expect(JSON.stringify(reply)).toMatch(/tab/);
    expect(call).not.toHaveBeenCalled();
  });
});

describe("readTableFile", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-file-"));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("gives the file's text and its name, from an absolute, a home or a relative path", () => {
    const file = path.join(dir, "accounts.csv");
    fs.writeFileSync(file, "a,b\n1,2\n");
    expect(readTableFile(file)).toEqual({ text: "a,b\n1,2\n", name: "accounts.csv" });
    expect(readTableFile("~/accounts.csv", { home: dir }).name).toBe("accounts.csv");
    expect(readTableFile("accounts.csv", { cwd: dir }).text).toBe("a,b\n1,2\n");
  });

  it("says what is wrong with a path that can't be used", () => {
    expect(() => readTableFile("")).toThrow(/path is needed/);
    expect(() => readTableFile(path.join(dir, "none.csv"))).toThrow(/No file at/);
    expect(() => readTableFile(dir)).toThrow(/is not a file/);
    const fsApi = {
      statSync: () => ({ isFile: () => true, size: MAX_TABLE_FILE_BYTES + 1 }),
      readFileSync: () => {
        throw new Error("should not be read");
      },
    };
    expect(() => readTableFile("/big.csv", { fsApi })).toThrow(/10 MB\. Cut it down first/);
  });
});

describe("a file's pages", () => {
  let dir;
  let file;
  let reads;
  let fsApi;
  let timers;
  const pager = (extra = {}) =>
    makeTablePager({
      fsApi,
      setTimer: (run, ms) => {
        timers.push({ run, ms });
        return timers.length;
      },
      clearTimer: () => {},
      ...extra,
    });
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "table-pages-"));
    file = path.join(dir, "accounts.csv");
    const lines = Array.from({ length: 60 }, (_, at) => `u-${at + 1},${at % 2 ? "Free" : "Pro"}`);
    fs.writeFileSync(file, ["id,plan", ...lines].join("\n"));
    reads = 0;
    timers = [];
    fsApi = {
      statSync: (...args) => fs.statSync(...args),
      readFileSync: (...args) => {
        reads += 1;
        return fs.readFileSync(...args);
      },
    };
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("reads the file once for all its pages, whatever is asked of it", () => {
    const { page } = pager();
    const first = page({ path: file });
    expect(first.table.rows).toHaveLength(25);
    expect(first.file).toMatchObject({ rows: 60, matched: 60, pages: 3, shown: "1\u201325" });
    expect(page({ path: file, page: 3 }).table.rows[0][0]).toBe("u-51");
    const pro = page({ path: file, where: [{ column: "plan", how: "is", value: "Pro" }] });
    expect(pro.file).toMatchObject({ matched: 30, pages: 2 });
    expect(page({ path: file }, { columns: ["plan"] }).table.columns).toEqual([{ name: "plan" }]);
    expect(reads).toBe(1);
  });

  it("reads it again when it has changed, and when another file was asked for in between", () => {
    const { page } = pager();
    page({ path: file });
    fs.appendFileSync(file, "\nu-61,Team");
    expect(page({ path: file }).file.rows).toBe(61);
    expect(reads).toBe(2);
    const other = path.join(dir, "other.csv");
    fs.writeFileSync(other, "a\n1\n2");
    expect(page({ path: other }).file.rows).toBe(2);
    expect(page({ path: file }).file.rows).toBe(61);
    expect(reads).toBe(4);
  });

  it("lets go of what it read a minute after it was last asked for", () => {
    const { page, holding } = pager();
    page({ path: file });
    expect(holding()).toBe(true);
    expect(timers.at(-1).ms).toBe(60000);
    timers.at(-1).run();
    expect(holding()).toBe(false);
    page({ path: file });
    expect(reads).toBe(2);
  });

  it("reads the first row as data when told so, without mixing the two readings up", () => {
    const { page } = pager();
    expect(page({ path: file }).file.rows).toBe(60);
    expect(page({ path: file, headed: false }).file.rows).toBe(61);
    expect(page({ path: file }).file.rows).toBe(60);
  });

  it("says what is wrong, and keeps nothing of a file it couldn't read", () => {
    const { page, holding } = pager();
    expect(() => page({ path: path.join(dir, "none.csv") })).toThrow(/No file at/);
    expect(() => page({})).toThrow(/path is needed/);
    fs.writeFileSync(file, "");
    expect(() => page({ path: file })).toThrow(/empty/);
    expect(holding()).toBe(false);
    // a mistake in what was asked leaves what was read in place
    fs.writeFileSync(file, "a,b\n1,2");
    page({ path: file });
    expect(() => page({ path: file, where: [{ column: "c", how: "filled" }] })).toThrow(
      /no column "c"/,
    );
    expect(holding()).toBe(true);
  });
});

describe("readImageFile", () => {
  const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
  let dir;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "img-"));
  });

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("tells images apart by their first bytes", () => {
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg");
    expect(sniffImageType(Buffer.from("GIF89a"))).toBe("image/gif");
    expect(sniffImageType(Buffer.from("RIFF\0\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImageType(Buffer.from("RIFF\0\0\0\0WAVEfmt "))).toBeNull();
    expect(sniffImageType(Buffer.from("<svg xmlns"))).toBeNull();
    expect(sniffImageType(Buffer.alloc(0))).toBeNull();
  });

  it("reads an image as base64, whatever the file is called", () => {
    const file = path.join(dir, "shot.txt");
    fs.writeFileSync(file, PNG);
    expect(readImageFile(file)).toEqual({ data: PNG.toString("base64"), mimeType: "image/png" });
    // from the home folder, and from the folder the agent works in
    expect(readImageFile("~/shot.txt", { home: dir }).mimeType).toBe("image/png");
    expect(readImageFile("shot.txt", { cwd: dir }).mimeType).toBe("image/png");
  });

  it("refuses what is missing, not a file, not an image, or too big", () => {
    expect(() => readImageFile(path.join(dir, "none.png"))).toThrow(/No file at/);
    expect(() => readImageFile(dir)).toThrow(/is not a file/);
    const secret = path.join(dir, "secret.png");
    fs.writeFileSync(secret, "password=hunter2");
    expect(() => readImageFile(secret)).toThrow(/not a PNG, JPEG, GIF or WebP/);
    const fsApi = {
      statSync: () => ({ isFile: () => true, size: MAX_IMAGE_FILE_BYTES + 1 }),
      readFileSync: vi.fn(),
    };
    expect(() => readImageFile("/s/huge.png", { fsApi })).toThrow(/16 MB/);
    expect(fsApi.readFileSync).not.toHaveBeenCalled();
    expect(() => readImageFile("")).toThrow(/path is needed/);
  });

  it("fits the largest file it reads into one request to the app", () => {
    const base64 = Math.ceil(MAX_IMAGE_FILE_BYTES / 3) * 4;
    expect(base64 + 4096).toBeLessThan(MAX_REQUEST_BYTES);
  });
});
