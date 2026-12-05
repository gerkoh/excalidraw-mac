const net = require("net");
const os = require("os");
const path = require("path");

// Where the running app listens: its data folder, unless EXCALIDRAW_MAC_SOCKET says otherwise
// (used to point at a copy of the app started with a throwaway --user-data-dir).
const defaultSocketPath = (env = process.env, home = os.homedir()) =>
  env.EXCALIDRAW_MAC_SOCKET ||
  path.join(home, "Library", "Application Support", "excalidraw-mac", "mcp.sock");

const NOT_RUNNING =
  "excalidraw-mac is not running, or Claude edits are turned off " +
  "(File → Allow Claude to Edit Drawings). Open the app, then try again.";

// One request per connection, so a restarted app is picked up without restarting the bridge.
const callApp = (socketPath, method, params, { timeoutMs = 20000 } = {}) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      fn(value);
    };
    const timer = setTimeout(
      () => finish(reject, new Error("excalidraw-mac did not answer in time.")),
      timeoutMs,
    );

    socket.setEncoding("utf8");
    socket.on("connect", () => {
      socket.write(`${JSON.stringify({ id: 1, method, params })}\n`);
    });
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      let reply;
      try {
        reply = JSON.parse(buffer.slice(0, newline));
      } catch {
        finish(reject, new Error("excalidraw-mac sent a reply that could not be read."));
        return;
      }
      if (reply.error) finish(reject, new Error(reply.error.message));
      else finish(resolve, reply.result);
    });
    socket.on("error", (err) => {
      const message = ["ENOENT", "ECONNREFUSED"].includes(err.code) ? NOT_RUNNING : err.message;
      finish(reject, new Error(message));
    });
    socket.on("close", () =>
      finish(reject, new Error("excalidraw-mac closed the connection before answering.")),
    );
  });

module.exports = { callApp, defaultSocketPath, NOT_RUNNING };
