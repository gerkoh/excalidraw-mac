const { spawn } = require("child_process");
const net = require("net");
const os = require("os");
const path = require("path");

// Where the running app listens: its data folder, unless EXCALIDRAW_MAC_SOCKET says otherwise
// (used to point at a copy of the app started with a throwaway --user-data-dir).
const defaultSocketPath = (env = process.env, home = os.homedir()) =>
  env.EXCALIDRAW_MAC_SOCKET ||
  path.join(home, "Library", "Application Support", "excalidraw-mac", "mcp.sock");

const NOT_RUNNING =
  "excalidraw-mac is not running, or edits by AI assistants are turned off " +
  "(File → Allow AI Assistants to Edit Drawings). Open the app, then try again.";

const NOT_STARTED =
  "excalidraw-mac was started but is not accepting AI assistants yet. If it is open, check " +
  "File → Allow AI Assistants to Edit Drawings, then try again.";

const APP_BUNDLE_ID = "com.geraldkoh.excalidrawmac";

// How to start the app when nothing is listening. EXCALIDRAW_MAC_LAUNCH, when set, is a JSON
// array [command, ...args] (a source checkout sets it to its Electron binary and folder);
// otherwise the installed app is opened by its bundle id, wherever it is installed.
const launchCommand = (env = process.env) => {
  if (env.EXCALIDRAW_MAC_LAUNCH) {
    const parsed = JSON.parse(env.EXCALIDRAW_MAC_LAUNCH);
    if (
      !Array.isArray(parsed) ||
      parsed.length === 0 ||
      !parsed.every((p) => typeof p === "string")
    ) {
      throw new Error("EXCALIDRAW_MAC_LAUNCH must be a JSON array of strings.");
    }
    return parsed;
  }
  return ["/usr/bin/open", "-b", APP_BUNDLE_ID];
};

// The environment the app starts with. The packaged bridge runs on the app's own binary with
// ELECTRON_RUN_AS_NODE=1; passed on, it would start the app as a bare Node script (which
// exits at once) instead of as the app.
const appEnv = (env) => {
  const copy = { ...env };
  delete copy.ELECTRON_RUN_AS_NODE;
  return copy;
};

// Starts the app detached, so it outlives the bridge (and an assistant) that launched it.
const launchApp = (env = process.env, spawnProcess = spawn) => {
  const [command, ...args] = launchCommand(env);
  const child = spawnProcess(command, args, {
    detached: true,
    stdio: "ignore",
    env: appEnv(env),
  });
  child.on("error", () => {});
  child.unref();
};

const isNotListening = (err) => err?.code === "NOT_RUNNING";

// One request per connection, so a restarted app is picked up without restarting the bridge.
// `client` is the name the assistant gave when it connected ("claude-code", "codex-mcp-client"):
// the app says who made an edit by it.
const sendOnce = (socketPath, method, params, { timeoutMs = 20000, client } = {}) =>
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
      socket.write(`${JSON.stringify({ id: 1, method, params, ...(client && { client }) })}\n`);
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
      if (["ENOENT", "ECONNREFUSED"].includes(err.code)) {
        finish(reject, Object.assign(new Error(NOT_RUNNING), { code: "NOT_RUNNING" }));
      } else {
        finish(reject, new Error(err.message));
      }
    });
    socket.on("close", () =>
      finish(reject, new Error("excalidraw-mac closed the connection before answering.")),
    );
  });

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Sends the request, starting the app first if nothing is listening: after one launch it
// retries until the app's socket answers or startWaitMs runs out.
const callApp = async (
  socketPath,
  method,
  params,
  { timeoutMs, client, launch = launchApp, startWaitMs = 20000, pollMs = 250 } = {},
) => {
  try {
    return await sendOnce(socketPath, method, params, { timeoutMs, client });
  } catch (err) {
    if (!isNotListening(err) || !launch) throw err;
  }
  launch();
  const deadline = Date.now() + startWaitMs;
  while (Date.now() < deadline) {
    await delay(pollMs);
    try {
      return await sendOnce(socketPath, method, params, { timeoutMs, client });
    } catch (err) {
      if (!isNotListening(err)) throw err;
    }
  }
  throw new Error(NOT_STARTED);
};

module.exports = {
  APP_BUNDLE_ID,
  NOT_RUNNING,
  NOT_STARTED,
  callApp,
  defaultSocketPath,
  launchApp,
  launchCommand,
};
