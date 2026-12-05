import fs from "fs";
import net from "net";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { callApp, defaultSocketPath, NOT_RUNNING } = require("./socketClient.cjs");
const { TOOLS, toToolResult, toToolError } = require("./tools.cjs");
const { createServer } = require("./server.cjs");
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
        if (method === "read_drawing") throw new Error("No tab with id");
        return { method, params };
      },
    });
    await server.start();
    expect(await callApp(socketPath, "list_tabs", {})).toEqual({ method: "list_tabs", params: {} });
    await expect(callApp(socketPath, "read_drawing", {})).rejects.toThrow("No tab with id");
  });

  it("says the app is not running when nothing listens", async () => {
    await expect(callApp(socketPath, "list_tabs", {})).rejects.toThrow(NOT_RUNNING);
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

  it("turns replies into text or image results, and failures into tool errors", () => {
    const view = TOOLS.find((tool) => tool.name === "view_drawing");
    expect(
      toToolResult(view, { tabId: "w1:tab-1", image: "AAA", mimeType: "image/png" }).content[0],
    ).toEqual({
      type: "image",
      data: "AAA",
      mimeType: "image/png",
    });
    const list = TOOLS.find((tool) => tool.name === "list_tabs");
    expect(JSON.parse(toToolResult(list, { tabs: [] }).content[0].text)).toEqual({ tabs: [] });
    expect(toToolError(new Error("nope"))).toEqual({
      isError: true,
      content: [{ type: "text", text: "nope" }],
    });
  });

  it("builds an MCP server that registers every tool", () => {
    const call = vi.fn();
    expect(() => createServer({ socketPath: "/tmp/none.sock", call })).not.toThrow();
  });
});
