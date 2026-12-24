import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { buildConnectionInfo, shellQuote } = require("./mcpConnect");

const socketPath = "/Users/me/Library/Application Support/excalidraw-mac/mcp.sock";

describe("buildConnectionInfo", () => {
  it("runs the bundled bridge on the app's own binary when packaged", () => {
    const info = buildConnectionInfo({
      isPackaged: true,
      execPath: "/Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac",
      resourcesPath: "/Applications/excalidraw-mac.app/Contents/Resources",
      appDir: "/ignored",
      socketPath,
    });
    expect(info.command).toBe("/Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac");
    expect(info.args).toEqual([
      "/Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs",
    ]);
    expect(info.env).toEqual({ EXCALIDRAW_MAC_SOCKET: socketPath, ELECTRON_RUN_AS_NODE: "1" });
    expect(info.claudeCodeCommand).toBe(
      "claude mcp add excalidraw-mac " +
        "-e 'EXCALIDRAW_MAC_SOCKET=/Users/me/Library/Application Support/excalidraw-mac/mcp.sock' " +
        "-e ELECTRON_RUN_AS_NODE=1 -- " +
        "/Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac " +
        "/Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs",
    );
    // Codex takes the same, with its own flag for the environment
    expect(info.codexCommand).toBe(
      "codex mcp add excalidraw-mac " +
        "--env 'EXCALIDRAW_MAC_SOCKET=/Users/me/Library/Application Support/excalidraw-mac/mcp.sock' " +
        "--env ELECTRON_RUN_AS_NODE=1 -- " +
        "/Applications/excalidraw-mac.app/Contents/MacOS/excalidraw-mac " +
        "/Applications/excalidraw-mac.app/Contents/Resources/mcp/excalidraw-mac-mcp.cjs",
    );
    expect(JSON.parse(info.jsonConfig).mcpServers["excalidraw-mac"]).toEqual({
      command: info.command,
      args: info.args,
      env: info.env,
    });
  });

  it("runs the source bridge on Node from a checkout", () => {
    const info = buildConnectionInfo({
      isPackaged: false,
      execPath: "/x/Electron",
      resourcesPath: "/x",
      appDir: "/code/excalidraw-mac",
      socketPath: "/tmp/ud/mcp.sock",
    });
    expect(info.command).toBe("node");
    expect(info.args).toEqual(["/code/excalidraw-mac/mcp/server.cjs"]);
    expect(info.env).toEqual({
      EXCALIDRAW_MAC_SOCKET: "/tmp/ud/mcp.sock",
      EXCALIDRAW_MAC_LAUNCH: JSON.stringify(["/x/Electron", "/code/excalidraw-mac"]),
    });
  });
});

describe("shellQuote", () => {
  it("quotes only when needed, including single quotes", () => {
    expect(shellQuote("/plain/path")).toBe("/plain/path");
    expect(shellQuote("a b")).toBe("'a b'");
    expect(shellQuote("it's")).toBe("'it'\\''s'");
  });
});
