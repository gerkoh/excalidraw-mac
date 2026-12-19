// Runs the packaged app and checks that it works and that its protections are on:
//
//   npm run build && npm run dmg && npm run smoke [-- path/to/excalidraw-mac.app]
//
// It tests a clone of the app in a temp folder, with a throwaway data folder and throwaway
// drawings, so your own app, settings and drawings are never touched. Features are driven over
// the socket Claude uses; what the page may do is checked over Chromium's debugging port.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getCurrentFuseWire, FuseState, FuseV1Options } from "@electron/fuses";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceApp = path.resolve(
  process.argv[2] ?? path.join(repoRoot, `dist/mac-${process.arch}/excalidraw-mac.app`),
);

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const until = async (what, probe, timeoutMs = 20000) => {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const value = await probe();
      if (value) return value;
    } catch (err) {
      lastError = err;
    }
    await delay(50);
  }
  throw new Error(`timed out waiting for ${what}${lastError ? `: ${lastError.message}` : ""}`);
};

const assert = (condition, message) => {
  if (!condition) throw new Error(message);
};

let failures = 0;
const check = async (name, run) => {
  try {
    const detail = await run();
    console.log(`ok    ${name}${detail ? ` (${detail})` : ""}`);
  } catch (err) {
    failures += 1;
    console.log(`FAIL  ${name}: ${err.message}`);
  }
};

// --- The app under test ---

// short names: a Unix socket path must fit in 104 bytes, and the temp folder is long on macOS
const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xs-")));
const appPath = path.join(work, "excalidraw-mac.app");
const resources = path.join(appPath, "Contents/Resources");
const binary = path.join(appPath, "Contents/MacOS/excalidraw-mac");
const userData = path.join(work, "ud");
const drawings = path.join(work, "drawings");
const saves = path.join(work, "saves");
const socketPath = path.join(userData, "mcp.sock");

const drawing = (elements = []) =>
  JSON.stringify({
    type: "excalidraw",
    version: 2,
    source: "smoke",
    elements,
    appState: {},
    files: {},
  });

const first = path.join(drawings, "first.excalidraw");
const second = path.join(drawings, "second.excalidraw");
const secret = path.join(drawings, "never-opened.excalidraw");

const setUp = () => {
  execFileSync("cp", ["-cR", sourceApp, appPath]);
  for (const folder of [userData, drawings, saves]) fs.mkdirSync(folder);
  for (const file of [first, second, secret]) fs.writeFileSync(file, drawing());
  // the installed app's config.json is meant to be edited, so the clone's is too
  fs.writeFileSync(
    path.join(resources, "config.json"),
    JSON.stringify({ autoSaveDebounceMs: 200, defaultOpenDir: saves }),
  );
  fs.writeFileSync(
    path.join(userData, "excalidraw-mac.json"),
    JSON.stringify({ openTabs: { tabs: [{ filePath: first }], activeIndex: 0 } }),
  );
};

const cleanEnv = () => {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  return env;
};

const ask = (method, params = {}) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    socket.setEncoding("utf8");
    socket.setTimeout(20000, () => socket.destroy(new Error(`${method}: no answer`)));
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: 1, method, params })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      socket.destroy();
      const reply = JSON.parse(buffer.slice(0, newline));
      if (reply.error) reject(new Error(reply.error.message));
      else resolve(reply.result);
    });
    socket.on("error", reject);
  });

// A DevTools session with the app's page: evaluate code in it, and collect its errors.
const connectPage = async () => {
  const portFile = path.join(userData, "DevToolsActivePort");
  const port = await until("the debugging port", () =>
    fs.existsSync(portFile) ? fs.readFileSync(portFile, "utf8").split("\n")[0] : null,
  );
  const target = await until("the app's page", async () => {
    const targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    return targets.find((entry) => entry.type === "page");
  });
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("could not attach to the page"));
  });
  let nextId = 1;
  const pending = new Map();
  const errors = [];
  ws.onmessage = ({ data }) => {
    const { id, result, error, method, params } = JSON.parse(data);
    if (id) {
      const { resolve, reject } = pending.get(id);
      pending.delete(id);
      if (error) reject(new Error(error.message));
      else resolve(result);
    } else if (method === "Runtime.exceptionThrown") {
      const { exceptionDetails: details } = params;
      errors.push(details.exception?.description ?? details.text);
    } else if (method === "Runtime.consoleAPICalled" && params.type === "error") {
      errors.push(params.args.map((arg) => arg.value ?? arg.description).join(" "));
    } else if (method === "Log.entryAdded" && params.entry.level === "error") {
      errors.push(`${params.entry.text} ${params.entry.url ?? ""}`);
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });
  // both replay what was logged before we attached
  await send("Runtime.enable");
  await send("Log.enable");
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
  return { evaluate, errors, close: () => ws.close() };
};

const running = new Set();
const launch = async () => {
  fs.rmSync(path.join(userData, "DevToolsActivePort"), { force: true });
  const child = spawn(binary, [`--user-data-dir=${userData}`, "--remote-debugging-port=0"], {
    env: cleanEnv(),
    stdio: ["ignore", "ignore", "pipe"],
  });
  running.add(child);
  let stderr = "";
  child.stderr.on("data", (chunk) => (stderr += chunk));
  const exited = new Promise((resolve) =>
    child.on("exit", () => {
      running.delete(child);
      resolve();
    }),
  );
  try {
    const { tabs } = await until("the app to answer", () => {
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`it exited (${child.exitCode ?? child.signalCode})`);
      }
      return ask("list_tabs");
    });
    return { child, exited, tabs, stderr: () => stderr };
  } catch (err) {
    throw new Error(`${err.message}\n${stderr.slice(-2000)}`, { cause: err });
  }
};

const quit = async ({ child, exited }) => {
  child.kill("SIGTERM");
  await Promise.race([
    exited,
    delay(15000).then(() => Promise.reject(new Error("the app did not quit"))),
  ]);
};

// The MCP bridge the way Claude starts it: the app's own binary in Node mode.
const askBridge = (messages, lastId) =>
  new Promise((resolve, reject) => {
    const child = spawn(binary, [path.join(resources, "mcp/excalidraw-mac-mcp.cjs")], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", EXCALIDRAW_MAC_SOCKET: socketPath },
      stdio: ["pipe", "pipe", "pipe"],
    });
    running.add(child);
    let out = "";
    let err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 20000);
    child.stderr.on("data", (chunk) => (err += chunk));
    child.stdout.on("data", (chunk) => {
      out += chunk;
      const replies = out
        .split("\n")
        .slice(0, -1)
        .filter(Boolean)
        .map((line) => JSON.parse(line));
      if (replies.some((reply) => reply.id === lastId)) {
        resolve(new Map(replies.map((reply) => [reply.id, reply])));
        child.kill();
      }
    });
    child.on("exit", () => {
      clearTimeout(timer);
      running.delete(child);
      reject(new Error(`the bridge exited before answering: ${err.slice(-500)}`));
    });
    for (const message of messages) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
    }
  });

// --- Checks ---

const checkBundle = async () => {
  const plist = JSON.parse(
    execFileSync("plutil", [
      "-convert",
      "json",
      "-o",
      "-",
      path.join(appPath, "Contents/Info.plist"),
    ]),
  );
  await check("bundle: id, name and version", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(repoRoot, "package.json")));
    assert(plist.CFBundleIdentifier === "com.geraldkoh.excalidrawmac", plist.CFBundleIdentifier);
    assert(plist.CFBundleName === "excalidraw-mac", plist.CFBundleName);
    assert(plist.CFBundleShortVersionString === version, plist.CFBundleShortVersionString);
  });
  await check("bundle: opens .excalidraw files, images and excalidraw-mac:// links", () => {
    const types = plist.CFBundleDocumentTypes.flatMap((type) => type.LSItemContentTypes);
    for (const type of ["com.geraldkoh.excalidraw", "public.png", "public.svg-image"]) {
      assert(types.includes(type), `${type} is missing`);
    }
    assert(
      plist.UTExportedTypeDeclarations[0].UTTypeIdentifier === "com.geraldkoh.excalidraw",
      "the .excalidraw type isn't declared",
    );
    const schemes = plist.CFBundleURLTypes.flatMap((type) => type.CFBundleURLSchemes);
    assert(schemes.includes("excalidraw-mac"), "the link scheme is missing");
  });
  await check("bundle: has its own icon", () => {
    const icon = fs.readFileSync(path.join(resources, plist.CFBundleIconFile));
    assert(icon.subarray(0, 4).toString() === "icns", "the icon isn't an .icns file");
  });
  await check("hardening: fuses", async () => {
    const wire = await getCurrentFuseWire(appPath);
    const expected = {
      RunAsNode: true, // the MCP bridge runs on the app's own binary
      EnableNodeOptionsEnvironmentVariable: false,
      EnableNodeCliInspectArguments: false,
      EnableEmbeddedAsarIntegrityValidation: true,
      OnlyLoadAppFromAsar: true,
      GrantFileProtocolExtraPrivileges: false,
    };
    const wrong = Object.entries(expected)
      .filter(([name, on]) => (wire[FuseV1Options[name]] === FuseState.ENABLE) !== on)
      .map(([name]) => name);
    assert(wrong.length === 0, `wrong setting for ${wrong.join(", ")}`);
  });
};

const textOf = (file) => fs.readFileSync(file, "utf8");

const checkFeatures = async (tabId, { evaluate }) => {
  await check("draws, and autosaves to the open file", async () => {
    await ask("add_elements", {
      tabId,
      elements: [{ type: "rectangle", x: 0, y: 0, width: 200, height: 80, label: "smoke label" }],
    });
    await until("the autosave", () => textOf(first).includes("smoke label"));
  });
  await check("lays out a diagram", () =>
    ask("draw_diagram", {
      tabId,
      nodes: [{ id: "a" }, { id: "b" }],
      edges: [{ from: "a", to: "b" }],
    }).then(() => undefined),
  );
  await check("inserts a formula, with a font file loaded on demand", () =>
    ask("insert_math", { tabId, latex: "\\mathbb{R} \\to \\mathfrak{g} \\int_0^1 x^2 dx" }).then(
      () => undefined,
    ),
  );
  await check("plots a graph", () =>
    ask("plot_graph", { tabId, functions: [{ expression: "x^2 - 1" }] }).then(() => undefined),
  );
  await check("inserts highlighted code", () =>
    ask("insert_code", { tabId, code: "const a = 1;", language: "javascript" }).then(
      () => undefined,
    ),
  );
  for (const format of ["png", "svg"]) {
    await check(`exports ${format.toUpperCase()}`, async () => {
      const { path: file, bytes } = await ask("export_image", { tabId, format });
      assert(fs.statSync(file).size === bytes && bytes > 1000, `${file} has ${bytes} bytes`);
      if (format === "svg") {
        const [, font] = /url\(data:font\/woff2;base64,([^)]+)\)/.exec(textOf(file)) ?? [];
        assert(font, "no font is embedded");
        assert(font.length < 10000, "the whole font is embedded, not just the characters used");
      }
      return `${bytes} bytes`;
    });
  }
  await check("saves an Untitled drawing, then autosaves it", async () => {
    const tab = await ask("new_tab");
    await ask("add_elements", {
      tabId: tab.tabId,
      elements: [{ type: "text", x: 0, y: 0, text: "one" }],
    });
    const saved = await ask("save_as", { tabId: tab.tabId, fileName: "untitled smoke" });
    assert(path.dirname(saved.path) === saves, `it was saved to ${saved.path}`);
    await ask("add_elements", {
      tabId: tab.tabId,
      elements: [{ type: "text", x: 0, y: 99, text: "two" }],
    });
    await until("the autosave", () => /"two"/.test(textOf(saved.path)));
  });
  await check("opens a second file, then autosaves it", async () => {
    const tab = await ask("open_file", { filePath: second });
    await ask("add_elements", {
      tabId: tab.tabId,
      elements: [{ type: "text", x: 0, y: 0, text: "three" }],
    });
    await until("the autosave", () => /"three"/.test(textOf(second)));
  });
  await check("shows the slides panel, with a picture of each frame", async () => {
    const tab = await ask("open_file", { filePath: second });
    await ask("add_elements", {
      tabId: tab.tabId,
      elements: [
        { type: "rectangle", id: "on-slide", x: 2000, y: 0, width: 200, height: 80 },
        { type: "frame", label: "Smoke slide", children: ["on-slide"] },
      ],
    });
    await evaluate("electronAPI.setSlidesShown(true)");
    const name = await until("the slide's picture", () =>
      evaluate(`
        const panel = [...document.querySelectorAll(".slides-panel")].find(
          (node) => !node.closest("[aria-hidden=true]"),
        );
        return panel?.querySelector(".slide-picture canvas") && panel.querySelector(".slide-name").textContent;
      `),
    );
    await evaluate("electronAPI.setSlidesShown(false)");
    assert(name === "Smoke slide", name);
  });
  await check("MCP bridge answers Claude", async () => {
    const replies = await askBridge(
      [
        {
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            capabilities: {},
            clientInfo: { name: "smoke", version: "1" },
          },
        },
        { method: "notifications/initialized" },
        { id: 2, method: "tools/list" },
        { id: 3, method: "tools/call", params: { name: "list_tabs", arguments: {} } },
      ],
      3,
    );
    const reply = replies.get(3);
    assert(reply.result && !reply.result.isError, JSON.stringify(reply));
    return `${replies.get(2).result.tools.length} tools`;
  });
};

const checkPage = async ({ evaluate, errors }) => {
  await check("bundled fonts load", async () => {
    const loaded = await evaluate(`
      const fonts = ["Excalifont", "Nunito", "Comic Shanns", "Virgil", "Cascadia"];
      const faces = await Promise.all(fonts.map((name) => document.fonts.load("20px '" + name + "'")));
      return fonts.filter((_, i) => faces[i].length > 0).length;
    `);
    assert(loaded === 5, `${loaded} of 5`);
  });
  // before the probes below, which cause errors on purpose
  await check("no errors on the page", () => {
    // Excalidraw's font worker can't start in a Vite bundle; it then does the work on the page
    const unexpected = errors.filter((error) => !error.includes("Failed to use workers"));
    const shown = unexpected.slice(0, 3).map((error) => error.slice(0, 300));
    assert(
      unexpected.length === 0,
      `${unexpected.length}, such as\n      ${shown.join("\n      ")}`,
    );
  });

  await check("hardening: the page isn't served from file://", async () => {
    const protocol = await evaluate("return location.protocol");
    assert(protocol !== "file:", protocol);
  });
  await check("hardening: files the user didn't open can't be read or written", async () => {
    const [read, written] = await evaluate(`
      const file = ${JSON.stringify(secret)};
      return [await electronAPI.readFile(file), await electronAPI.writeFile(file, "stolen")];
    `);
    assert(read === null, "it was read");
    assert(written === false && !textOf(secret).includes("stolen"), "it was written");
  });
  await check("hardening: a reported path doesn't grant access to it", async () => {
    const read = await evaluate(`
      const file = ${JSON.stringify(secret)};
      electronAPI.setDocumentState({
        activeTabId: "x", tabs: [{ id: "x", filePath: file, dirty: false, hasContent: true }],
      });
      return electronAPI.readFile(file);
    `);
    assert(read === null, "it was read");
  });
  await check("hardening: injected scripts and eval are blocked", async () => {
    const ran = await evaluate(`
      const script = document.createElement("script");
      script.textContent = "window.__inline = true";
      document.head.append(script);
      document.body.insertAdjacentHTML("beforeend", "<img src='data:,' onerror='window.__handler = true'>");
      await new Promise((resolve) => setTimeout(resolve, 300));
      return [window.__inline, window.__handler].filter(Boolean).length;
    `);
    assert(ran === 0, `${ran} of 2 ran`);
  });
  await check("hardening: the page can't contact other servers", async () => {
    const reached = await evaluate(`
      return fetch("https://example.com", { mode: "no-cors" }).then(() => true, () => false);
    `);
    assert(!reached, "example.com was reached");
  });
  await check("hardening: camera, microphone and location are denied", async () => {
    const allowed = await evaluate(`
      const names = ["camera", "microphone", "geolocation", "notifications"];
      const states = await Promise.all(names.map((name) => navigator.permissions.query({ name })));
      return names.filter((_, i) => states[i].state === "granted");
    `);
    assert(allowed.length === 0, `${allowed.join(", ")} allowed`);
  });
  await check("copy to the clipboard is allowed", async () => {
    const { state } = await evaluate(`
      const status = await navigator.permissions.query({ name: "clipboard-write" });
      return { state: status.state };
    `);
    assert(state === "granted", state);
  });
};

const main = async () => {
  console.log(`Testing ${sourceApp}\n`);
  setUp();
  await checkBundle();

  const started = performance.now();
  const app = await launch();
  console.log(`ok    starts (${Math.round(performance.now() - started)} ms)`);
  const page = await connectPage();
  await check("restores the last open file", () => {
    assert(app.tabs.length === 1 && app.tabs[0].filePath === first, JSON.stringify(app.tabs));
  });
  await checkFeatures(app.tabs[0].tabId, page);
  await checkPage(page);
  page.close();

  await check("quits, and reopens every tab", async () => {
    // the probe above reported a made-up tab; a reload reports the real ones again
    await quit(app);
    const again = await launch();
    const files = again.tabs.map((tab) => tab.filePath);
    await quit(again);
    assert(files.length > 0, "no tabs came back");
    assert(!files.includes(secret), "a file the user never opened came back");
  });
};

try {
  await main();
} catch (err) {
  failures += 1;
  console.log(`FAIL  ${err.message}`);
} finally {
  for (const child of running) child.kill("SIGKILL");
  // starting the clone registered it with macOS as an app that opens drawings
  execFileSync(
    "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
    ["-u", appPath],
    { stdio: "ignore" },
  );
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
console.log(failures === 0 ? "\nAll checks passed." : `\n${failures} failed.`);
process.exit(failures === 0 ? 0 : 1);
