const path = require("path");

// What an AI assistant needs to start the MCP bridge for this copy of the app: the program, its
// arguments and its environment, as the JSON entry most assistants take in their settings and as
// the one-line command for the two that have one (Claude Code, Codex).
// Packaged, the bridge runs on the app's own binary in Node mode (no separate Node install);
// from a source checkout, on the project's Node.
const BUNDLED_BRIDGE = path.join("mcp", "excalidraw-mac-mcp.cjs");

const shellQuote = (value) =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replace(/'/g, `'\\''`)}'`;

const buildConnectionInfo = ({ isPackaged, execPath, resourcesPath, appDir, socketPath }) => {
  const env = { EXCALIDRAW_MAC_SOCKET: socketPath };
  let command;
  let args;
  if (isPackaged) {
    command = execPath;
    args = [path.join(resourcesPath, BUNDLED_BRIDGE)];
    env.ELECTRON_RUN_AS_NODE = "1";
  } else {
    command = "node";
    args = [path.join(appDir, "mcp", "server.cjs")];
    // From a checkout, execPath is the Electron binary running this app: the bridge starts
    // the app with it when an assistant calls a tool while the app is closed. (An installed app is
    // opened by its bundle id, so it needs no launch command.)
    env.EXCALIDRAW_MAC_LAUNCH = JSON.stringify([execPath, appDir]);
  }

  const envFlags = (flag) =>
    Object.entries(env)
      .map(([key, value]) => `${flag} ${shellQuote(`${key}=${value}`)}`)
      .join(" ");
  const program = [command, ...args].map(shellQuote).join(" ");
  const claudeCodeCommand = `claude mcp add excalidraw-mac ${envFlags("-e")} -- ${program}`;
  const codexCommand = `codex mcp add excalidraw-mac ${envFlags("--env")} -- ${program}`;

  // The "mcpServers" entry: the shape Claude Desktop, Cursor and most other assistants read
  // from their settings file.
  const jsonConfig = JSON.stringify(
    { mcpServers: { "excalidraw-mac": { command, args, env } } },
    null,
    2,
  );

  return { command, args, env, claudeCodeCommand, codexCommand, jsonConfig };
};

module.exports = { buildConnectionInfo, shellQuote };
