// Runs a copy of the app that nobody sees, to try a change by hand without taking over the
// screen or the keyboard of whoever is at the computer:
//
//   npm run try -- start [path/to/excalidraw-mac.app]   a copy with a throwaway data folder
//   npm run try -- call list_tabs '{}'                  one of an assistant's tools, over its socket
//   npm run try -- eval 'return document.title'         code in the page
//   npm run try -- shot /tmp/x.png [css selector]       a picture of the page, or of one part
//   npm run try -- click 400 300 [2]                    a click (or double-click) in the page
//   npm run try -- drag 400 300 400 500 [800]           a press, a drag in steps, a wait (ms), a release
//   npm run try -- key Escape                           a key press in the page
//   npm run try -- size 900 480                         the copy's window made this large
//   npm run try -- ask "compare a and b in a table"     a fresh agent, asked as the user would
//   npm run try -- ask "now add c" --continue           the same agent, asked again
//   npm run try -- stop                                 quits it and deletes its data
//
// The copy is started with --test-in-background (electron/backgroundRun.js): its window is
// transparent and never comes forward. Pictures come from the page itself, not the screen.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// short: a Unix socket path must fit in 104 bytes
const home = path.join(os.tmpdir(), "xtry");
const stateFile = path.join(home, "state.json");
const [command, ...args] = process.argv.slice(2);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const until = async (what, probe, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch {
      // not there yet
    }
    await delay(100);
  }
  throw new Error(`timed out waiting for ${what}`);
};

const readState = () => {
  if (!fs.existsSync(stateFile)) throw new Error("No copy is running: npm run try -- start");
  return JSON.parse(fs.readFileSync(stateFile, "utf8"));
};

// One request to the app over the socket an assistant's tools use.
const call = (socketPath, method, params = {}) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(20000, () => socket.destroy(new Error(`${method}: no answer`)));
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: 1, method, params })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const end = buffer.indexOf("\n");
      if (end === -1) return;
      socket.destroy();
      const reply = JSON.parse(buffer.slice(0, end));
      if (reply.error) reject(new Error(reply.error.message));
      else resolve(reply.result);
    });
    socket.on("error", reject);
  });

// A DevTools session with the page.
const connect = async ({ userData }) => {
  const port = fs.readFileSync(path.join(userData, "DevToolsActivePort"), "utf8").split("\n")[0];
  const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
  const ws = new WebSocket(targets.find((entry) => entry.type === "page").webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("could not attach to the page"));
  });
  let nextId = 1;
  const pending = new Map();
  ws.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    if (!id) return;
    const { resolve, reject } = pending.get(id);
    pending.delete(id);
    if (error) reject(new Error(error.message));
    else resolve(result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  // a window that is never in front has no keyboard focus of its own
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
  const evaluate = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression: `(async () => { ${expression} })()`,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) {
      throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    }
    return result.value;
  };
  return { send, evaluate, close: () => ws.close() };
};

const commands = {
  async start(appPath = path.join(repoRoot, `dist/mac-${process.arch}/excalidraw-mac.app`)) {
    if (fs.existsSync(stateFile)) await commands.stop();
    const userData = path.join(home, "ud");
    fs.mkdirSync(userData, { recursive: true });
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    const child = spawn(
      path.join(path.resolve(appPath), "Contents/MacOS/excalidraw-mac"),
      [
        `--user-data-dir=${userData}`,
        "--remote-debugging-port=0",
        "--test-in-background",
        // a window nobody sees is otherwise slowed down
        "--disable-renderer-backgrounding",
        "--disable-backgrounding-occluded-windows",
        "--disable-background-timer-throttling",
      ],
      { env, detached: true, stdio: "ignore" },
    );
    child.unref();
    const state = { pid: child.pid, userData, socket: path.join(userData, "mcp.sock") };
    fs.writeFileSync(stateFile, JSON.stringify(state));
    const { tabs } = await until("the app to answer", () => call(state.socket, "list_tabs"));
    console.log(JSON.stringify({ ...state, tabs }, null, 2));
  },

  async stop() {
    const { pid } = readState();
    try {
      process.kill(pid, "SIGTERM");
      await until("the app to quit", () => {
        try {
          process.kill(pid, 0);
          return false;
        } catch {
          return true;
        }
      });
    } catch {
      // already gone
    }
    fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  },

  // As the MCP server would: a tool that takes a file's path (insert_image, insert_table) is
  // sent the file's contents, read here.
  async call(method, json = "{}") {
    const { TOOLS } = createRequire(import.meta.url)("../mcp/tools.cjs");
    const tool = TOOLS.find((each) => each.name === method);
    const given = JSON.parse(json);
    const params = tool?.prepare ? await tool.prepare(given) : given;
    console.log(JSON.stringify(await call(readState().socket, method, params), null, 2));
  },

  async eval(expression) {
    const page = await connect(readState());
    console.log(JSON.stringify(await page.evaluate(expression), null, 2));
    page.close();
  },

  async shot(file, selector) {
    if (!file) throw new Error("shot needs a file to write");
    const page = await connect(readState());
    const clip = selector
      ? await page.evaluate(`
          const node = document.querySelector(${JSON.stringify(selector)});
          if (!node) throw new Error("Nothing matches ${selector.replaceAll('"', "'")}");
          const { x, y, width, height } = node.getBoundingClientRect();
          return { x, y, width, height, scale: 1 };
        `)
      : undefined;
    const { data } = await page.send("Page.captureScreenshot", { format: "png", clip });
    fs.writeFileSync(file, Buffer.from(data, "base64"));
    page.close();
    console.log(file);
  },

  async click(x, y, count = "1") {
    const page = await connect(readState());
    const at = { x: Number(x), y: Number(y), button: "left" };
    for (let clickCount = 1; clickCount <= Number(count); clickCount += 1) {
      for (const type of ["mousePressed", "mouseReleased"]) {
        await page.send("Input.dispatchMouseEvent", { type, ...at, clickCount });
      }
    }
    page.close();
  },

  // The copy's own window made this large, for what a small or a short window does to a
  // layout. Nobody sees the window, so nothing on the screen changes.
  async size(width, height) {
    const page = await connect(readState());
    await page.send("Runtime.evaluate", {
      expression: `window.resizeTo(${Number(width)}, ${Number(height)})`,
    });
    await delay(300);
    page.close();
  },

  // The mouse pressed at one place, moved to another in a few steps and let go there, after a
  // wait if one is given (for what happens while it is held: a list that scrolls on).
  async drag(x1, y1, x2, y2, hold = "0") {
    const page = await connect(readState());
    const [fromX, fromY, toX, toY] = [x1, y1, x2, y2].map(Number);
    const mouse = (type, x, y) =>
      page.send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 });
    await mouse("mousePressed", fromX, fromY);
    const steps = 6;
    for (let step = 1; step <= steps; step += 1) {
      await mouse(
        "mouseMoved",
        fromX + ((toX - fromX) * step) / steps,
        fromY + ((toY - fromY) * step) / steps,
      );
      await delay(30);
    }
    await delay(Number(hold));
    await mouse("mouseReleased", toX, toY);
    page.close();
  },

  // A new Claude Code session that has only this copy's tools, started in an empty folder (no
  // project instructions, no preferences file), is given the prompt and nothing else. Prints
  // the tools it called, in order, and what it said: whether an agent finds the right tool
  // from the user's own words is what a tool's description is for, and calling the tool
  // yourself doesn't show it. The server is the one in this checkout (mcp/server.cjs), so a
  // description can be changed and asked about again without building.
  async ask(prompt, more) {
    if (!prompt) throw new Error('ask needs a prompt: npm run try -- ask "..."');
    const { socket } = readState();
    const folder = path.join(home, "agent");
    fs.mkdirSync(folder, { recursive: true });
    const config = path.join(folder, "mcp.json");
    fs.writeFileSync(
      config,
      JSON.stringify({
        mcpServers: {
          "excalidraw-mac": {
            command: "node",
            args: [path.join(repoRoot, "mcp/server.cjs")],
            env: { EXCALIDRAW_MAC_SOCKET: socket },
          },
        },
      }),
    );
    const { stdout, status, error } = spawnSync(
      "claude",
      [
        "-p",
        prompt,
        ...(more === "--continue" ? ["--continue"] : []),
        "--mcp-config",
        config,
        "--strict-mcp-config",
        "--allowedTools",
        "mcp__excalidraw-mac",
        "Read",
        "--output-format",
        "stream-json",
        "--verbose",
      ],
      { cwd: folder, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
    );
    if (error) throw new Error(`Could not start claude: ${error.message}`);
    for (const line of stdout.split("\n")) {
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      for (const part of message.message?.content ?? []) {
        if (message.type === "assistant" && part.type === "tool_use") {
          const name = part.name.replace("mcp__excalidraw-mac__", "");
          console.log(`TOOL   ${name} ${JSON.stringify(part.input).slice(0, 600)}`);
        }
        if (message.type === "user" && part.type === "tool_result" && part.is_error) {
          console.log(`ERROR  ${JSON.stringify(part.content).slice(0, 300)}`);
        }
      }
      if (message.type === "result") console.log(`SAYS   ${message.result}`);
    }
    if (status !== 0) throw new Error(`claude exited with ${status}`);
  },

  // `key Escape`, or with modifiers: `key Meta+z`, `key Meta+Shift+z`
  async key(chord) {
    const page = await connect(readState());
    const codes = { Escape: 27, Enter: 13, Tab: 9, Backspace: 8 };
    const bits = { Alt: 1, Control: 2, Meta: 4, Shift: 8 };
    const parts = chord.split("+");
    const name = parts.pop();
    const modifiers = parts.reduce((all, each) => all | (bits[each] ?? 0), 0);
    const letter = name.length === 1;
    const key = {
      key: name,
      code: letter ? `Key${name.toUpperCase()}` : name,
      windowsVirtualKeyCode: codes[name] ?? (letter ? name.toUpperCase().charCodeAt(0) : 0),
      ...(modifiers && { modifiers }),
    };
    await page.send("Input.dispatchKeyEvent", { type: "keyDown", ...key });
    await page.send("Input.dispatchKeyEvent", { type: "keyUp", ...key });
    page.close();
  },
};

if (!commands[command]) {
  console.error(`Use one of: ${Object.keys(commands).join(", ")}`);
  process.exit(2);
}
try {
  await commands[command](...args);
} catch (err) {
  console.error(err.message);
  process.exit(1);
}
