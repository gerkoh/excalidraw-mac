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
const { createMcpSocketServer, MCP_METHODS } = require("../electron/mcpBridge");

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
