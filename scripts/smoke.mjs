// Runs the packaged app and checks that it works and that its protections are on:
//
//   npm run build && npm run dmg && npm run smoke [-- path/to/excalidraw-mac.app]
//
// It tests a clone of the app in a temp folder, with a throwaway data folder and throwaway
// drawings, so your own app, settings and drawings are never touched. Features are driven over
// the socket an assistant uses; what the page may do is checked over Chromium's debugging port.
import { execFileSync, spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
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

// A PNG of the given size (a colour gradient), written without an image library.
const pngOf = (width, height) => {
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const frame = Buffer.alloc(8 + body.length);
    frame.writeUInt32BE(data.length, 0);
    body.copy(frame, 4);
    frame.writeUInt32BE(zlib.crc32(body), 4 + body.length);
    return frame;
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits a channel, RGB
  const rows = Buffer.alloc(height * (1 + width * 3));
  for (let y = 0; y < height; y += 1) {
    const row = y * (1 + width * 3);
    for (let x = 0; x < width; x += 1) {
      rows.set([(x * 255) / width, (y * 255) / height, 128], row + 1 + x * 3);
    }
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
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
const deck = path.join(drawings, "deck.excalidraw");
const secret = path.join(drawings, "never-opened.excalidraw");

const setUp = () => {
  execFileSync("cp", ["-cR", sourceApp, appPath]);
  for (const folder of [userData, drawings, saves]) fs.mkdirSync(folder);
  for (const file of [first, second, deck, secret]) fs.writeFileSync(file, drawing());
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
  // the page is told it has the keyboard, which a window that is never in front would not:
  // what follows the focus (a text box opening, a field taking what is typed) works as usual
  await send("Emulation.setFocusEmulationEnabled", { enabled: true });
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
  return { evaluate, send, errors, close: () => ws.close() };
};

const running = new Set();
const launch = async () => {
  fs.rmSync(path.join(userData, "DevToolsActivePort"), { force: true });
  // a window that is covered or in the background is slowed down, and then animations and
  // pictures the checks wait for never come
  const awake = [
    "--disable-renderer-backgrounding",
    "--disable-backgrounding-occluded-windows",
    "--disable-background-timer-throttling",
  ];
  // unseen and never in front, so a run doesn't take over the screen or the keyboard of
  // whoever is at the computer; SMOKE_SHOW=1 shows the window, to watch a run
  const quiet = process.env.SMOKE_SHOW ? [] : ["--test-in-background"];
  const child = spawn(
    binary,
    [`--user-data-dir=${userData}`, "--remote-debugging-port=0", ...awake, ...quiet],
    {
      env: cleanEnv(),
      stdio: ["ignore", "ignore", "pipe"],
    },
  );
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

// The MCP bridge the way an assistant starts it: the app's own binary in Node mode.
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

const checkFeatures = async (tabId, { evaluate, send }) => {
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
  await check(
    "outlines what an assistant changed where it is, with the Slides panel beside the canvas",
    async () => {
      let last = null;
      const shape = { id: "outlined", type: "rectangle", x: 2400, y: 300, width: 200, height: 100 };
      await ask("add_elements", { tabId, elements: [shape] });
      await evaluate("electronAPI.setSlidesShown(true)");
      try {
        // fit_view on one small shape leaves the zoom at 100%, and outlines it when asked to
        const seen = await until("the outline around the shape", async () => {
          await ask("fit_view", { tabId, ids: [shape.id], highlight: true });
          for (let tries = 0; tries < 12; tries += 1) {
            await delay(100);
            const { view } = await ask("read_drawing_json", { tabId, ids: [shape.id] });
            const at = await evaluate(`
            const box = document.querySelector(".edit-highlight-box")?.getBoundingClientRect();
            const canvas = [...document.querySelectorAll("canvas.interactive")]
              .find((node) => node.getBoundingClientRect().width > 0)
              .getBoundingClientRect();
            return box && { left: box.left, top: box.top, canvasLeft: canvas.left, canvasTop: canvas.top };
          `);
            if (!at || view.zoom !== 1) continue;
            // 6px of room between a shape and its outline
            const off = {
              x: Math.round(at.left - (at.canvasLeft + shape.x - view.x - 6)),
              y: Math.round(at.top - (at.canvasTop + shape.y - view.y - 6)),
              panel: Math.round(at.canvasLeft),
            };
            if (off.x === 0 && off.y === 0) return off;
            last = off;
          }
          return null;
        });
        assert(
          seen.panel > 100,
          `the Slides panel was not beside the canvas: ${JSON.stringify(seen)}`,
        );
      } catch (err) {
        throw new Error(`${err.message}; the outline was off by ${JSON.stringify(last)}`, {
          cause: err,
        });
      } finally {
        await evaluate("electronAPI.setSlidesShown(false)");
        await ask("delete_elements", { tabId, ids: [shape.id] });
      }
    },
  );
  let tablePicture;
  await check("draws a table of records as one picture that keeps its table", async () => {
    const placed = await ask("insert_table", {
      tabId,
      x: 0,
      y: 1500,
      columns: [
        { name: "Account", type: "code" },
        { name: "Signs in with", type: "badge" },
        { name: "Member", calculate: "checked" },
      ],
      rows: [
        ["u-305", "Email + password", true],
        ["u-104", "Google", false],
      ],
      highlight: [2],
      footer: ["Rule", "One email = one account", ""],
    });
    assert(placed.width > 300 && placed.height > 150, JSON.stringify(placed));
    const { elements } = await ask("read_drawing_json", { tabId, ids: [placed.id] });
    const { table } = elements[0];
    assert(table?.columns[2].type === "check" && table.rows.length === 2, JSON.stringify(table));
    const wider = await ask("insert_table", {
      tabId,
      ...table,
      rows: [...table.rows, ["u-219", "Email + password", false]],
      replace: placed.id,
    });
    assert(wider.id === placed.id && wider.height > placed.height, JSON.stringify(wider));
    tablePicture = placed.id;
  });
  await check(
    "a double-click on a table opens it in a grid, and a change there is applied",
    async () => {
      await ask("fit_view", { tabId, ids: [tablePicture] });
      // the view glides to the table: wait until the table is in it and it has stopped
      let last;
      const read = () => ask("read_drawing_json", { tabId, ids: [tablePicture] });
      const { view, elements } = await until("the table in view", async () => {
        const now = await read();
        const shown = now.view.inView === "all" || now.view.inView?.includes?.(tablePicture);
        const settled = last && JSON.stringify(now.view) === JSON.stringify(last.view);
        last = now;
        await delay(150);
        return shown && settled && now;
      });
      const canvas = await evaluate(`
      const shown = [...document.querySelectorAll("canvas.interactive")].find(
        (node) => node.getBoundingClientRect().width > 0,
      );
      const { left, top } = shown.getBoundingClientRect();
      return { left, top };
    `);
      const [picture] = elements;
      const at = {
        x: Math.round(canvas.left + (picture.x + picture.width / 2 - view.x) * view.zoom),
        y: Math.round(canvas.top + (picture.y + picture.height / 2 - view.y) * view.zoom),
      };
      for (const clickCount of [1, 2]) {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount });
        }
      }
      await until("the table dialog", async () => {
        const seen = await evaluate(`
        const under = document.elementFromPoint(${at.x}, ${at.y});
        return {
          open: Boolean(document.querySelector(".table-dialog [aria-label=\\"Row 1, Account\\"]")),
          under: under && under.tagName + "." + under.className,
          typing: Boolean(document.querySelector(".excalidraw-wysiwyg")),
        };
      `);
        assert(seen.open, `clicked ${JSON.stringify({ at, view, picture, canvas, seen })}`);
        return true;
      });
      // the picture of the table is shown when asked for
      await evaluate(`
        document.querySelector(".table-dialog .sheet-preview-toggle").click();
        return true;
      `);
      await until("the preview, in the drawing's fonts", () =>
        evaluate(`
        const preview = document.querySelector(".table-dialog .formula-dialog-preview img");
        return Boolean(preview && decodeURIComponent(preview.src).includes("@font-face"));
      `),
      );
      // the divider under the grid, dragged up 80px, makes the preview that much taller
      const heights = () =>
        evaluate(`
        const height = (selector) =>
          Math.round(document.querySelector(selector).getBoundingClientRect().height);
        const grip = document.querySelector(".sheet-divider").getBoundingClientRect();
        return {
          preview: height(".table-dialog .formula-dialog-preview"),
          grip: { x: Math.round(grip.left + grip.width / 2), y: Math.round(grip.top + grip.height / 2) },
          close: Boolean(document.querySelector(".table-dialog [aria-label=Close]")),
        };
      `);
      const before = await heights();
      assert(before.close, "the editor has no close button");
      const drag = (type, y) =>
        send("Input.dispatchMouseEvent", {
          type,
          x: before.grip.x,
          y,
          button: "left",
          clickCount: 1,
        });
      await drag("mousePressed", before.grip.y);
      await drag("mouseMoved", before.grip.y - 40);
      await drag("mouseMoved", before.grip.y - 80);
      await drag("mouseReleased", before.grip.y - 80);
      await until("the preview to grow", async () => {
        const now = await heights();
        assert(Math.abs(now.preview - before.preview - 80) <= 3, JSON.stringify({ before, now }));
        return true;
      });
      // a row dragged by its number, and a column by its grip, land where they are let go
      const middle = (label) =>
        evaluate(`
        const box = document
          .querySelector(".table-dialog [aria-label=\\"${label}\\"]")
          .getBoundingClientRect();
        return { x: Math.round(box.left + box.width / 2), y: Math.round(box.top + box.height / 2) };
      `);
      const mouse = (type, at) =>
        send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
      const dragOnto = async (handle, target) => {
        const from = await middle(handle);
        const to = await middle(target);
        await mouse("mousePressed", from);
        await mouse("mouseMoved", { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
        await mouse("mouseMoved", to);
        await mouse("mouseReleased", to);
      };
      const valueOf = (label) =>
        evaluate(
          `return document.querySelector(".table-dialog [aria-label=\\"${label}\\"]").value`,
        );
      // by one of its fields, pulled down: the press puts the cursor in the field first
      await dragOnto("Row 1, Account", "Row 3, Account");
      await until("the first row to be the last", async () => {
        const first = await valueOf("Row 1, Account");
        const last = await valueOf("Row 3, Account");
        assert(first === "u-104" && last === "u-305", JSON.stringify({ first, last }));
        return true;
      });
      await dragOnto("Move column 1", "Column 2 name");
      await until("the first column to be the second", async () => {
        const second = await valueOf("Column 2 name");
        assert(second === "Account", second);
        return true;
      });
      // back by its name, which isn't being typed in
      await dragOnto("Column 2 name", "Column 1 name");
      await until("the column to be back", async () => {
        const first = await valueOf("Column 1 name");
        assert(first === "Account", first);
        return true;
      });
      await evaluate(`
      const field = document.querySelector(".table-dialog [aria-label=\\"Row 1, Account\\"]");
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(field, "u-edited");
      field.dispatchEvent(new Event("input", { bubbles: true }));
      document.querySelector(".table-dialog button.primary").click();
    `);
      const edited = await until("the edit in the drawing", async () => {
        const [now] = (await read()).elements;
        return now.table.rows[0][0] === "u-edited" && now;
      });
      assert(edited.table.rows.length === 3, JSON.stringify(edited.table.rows));
      assert(edited.id === tablePicture, "the table was added again instead of changed");
    },
  );
  await check("inserts an image file through the bridge, shrunk and described", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-image-"));
    const file = path.join(folder, "wide.png");
    // larger than a picture may be kept (config.json `imageMaxSide`, 3840 unless set)
    fs.writeFileSync(file, pngOf(4800, 3000));
    const { imageMaxSide = 3840 } = JSON.parse(textOf(path.join(resources, "config.json")));
    const kept = Math.min(1, imageMaxSide / 4800);
    const call = (id, name, args) => ({
      id,
      method: "tools/call",
      params: { name, arguments: args },
    });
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
        // the refusal is answered at once, so the insert is the reply to wait for
        call(2, "insert_image", { tabId, path: path.join(folder, "none.png") }),
        call(3, "insert_image", {
          tabId,
          path: file,
          description: "Smoke gradient",
          x: 0,
          y: 900,
        }),
      ],
      3,
    );
    fs.rmSync(folder, { recursive: true });
    // the tab it drew in says who did it, by the name this client gave when it connected
    const editor = await evaluate(`
      const marker = document.querySelector(".drawing-tab-assistant");
      return marker ? marker.title : "no marker";
    `);
    assert(editor === "smoke edited this drawing", `the tab's marker says: ${editor}`);
    const reply = replies.get(3).result;
    assert(reply && !reply.isError, JSON.stringify(replies.get(3)));
    const placed = JSON.parse(reply.content[0].text);
    assert(
      placed.pixels.width === Math.round(4800 * kept) &&
        placed.pixels.height === Math.round(3000 * kept),
      JSON.stringify(placed),
    );
    assert(placed.width === 720 && placed.height === 450, JSON.stringify(placed));
    assert(replies.get(2).result.isError, "a missing file was not refused");
    // the file is gone, and the drawing has the picture: it is read back, and saved
    const { elements } = await ask("read_drawing_json", { tabId, ids: [placed.id] });
    assert(elements[0].description === "Smoke gradient", JSON.stringify(elements[0]));
    const { filePath } = (await ask("list_tabs")).tabs.find((tab) => tab.tabId === tabId);
    // the file was saved a moment ago, and the next autosave is at least 30 s after that one
    const saved = await until(
      "the autosave",
      () => {
        const scene = JSON.parse(textOf(filePath));
        const element = scene.elements.find((candidate) => candidate.id === placed.id);
        assert(element, `${filePath} doesn't have the image yet`);
        assert(scene.files[element.fileId], `${filePath} has the image without its data`);
        // the table drawn above is saved by the same autosave: its picture carries both of
        // the drawing's fonts, cut down to the characters it shows
        const table = scene.elements.find((candidate) => candidate.id === tablePicture);
        const picture = Buffer.from(
          scene.files[table.fileId].dataURL.split(",")[1],
          "base64",
        ).toString();
        const fonts = picture.match(/@font-face/g)?.length ?? 0;
        assert(fonts === 2, `the table picture embeds ${fonts} fonts`);
        assert(picture.length < 200000, `the table picture is ${picture.length} bytes`);
        return scene.files[element.fileId];
      },
      45000,
    );
    assert(/^[0-9a-f]{40}$/.test(saved.id), `its file id is ${saved.id}`);
    assert(saved.dataURL.startsWith("data:image/png;base64,"), saved.dataURL.slice(0, 40));
    return `${Math.round(saved.dataURL.length / 1024)} KB kept`;
  });
  await check(
    "links a video file through the bridge: copied, played, sought, and missed when gone",
    async () => {
      const folder = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-video-"));
      const file = path.join(folder, "run 1.mp4");
      fs.copyFileSync(path.join(repoRoot, "docs/demo.mp4"), file);
      const notVideo = path.join(folder, "notes.mov");
      fs.writeFileSync(notVideo, "words, not a video");
      const call = (id, name, args) => ({
        id,
        method: "tools/call",
        params: { name, arguments: args },
      });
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
          call(2, "insert_video", { tabId, path: notVideo }),
          call(3, "insert_video", {
            tabId,
            path: file,
            description: "Smoke recording",
            x: 0,
            y: 2400,
            width: 480,
          }),
        ],
        3,
      );
      fs.rmSync(folder, { recursive: true });
      assert(replies.get(2).result.isError, "a file that isn't a video was not refused");
      const reply = replies.get(3).result;
      assert(reply && !reply.isError, JSON.stringify(replies.get(3)));
      const placed = JSON.parse(reply.content[0].text);
      // the agent's file is gone; the drawing links to the copy in the drawings folder, in a
      // folder named after the drawing
      const { filePath } = (await ask("list_tabs")).tabs.find((tab) => tab.tabId === tabId);
      const copy = path.join(
        saves,
        "excalidraw-videos",
        path.basename(filePath, ".excalidraw"),
        "run 1.mp4",
      );
      assert(placed.path === copy && placed.copied === true, JSON.stringify(placed));
      assert(fs.statSync(copy).size === fs.statSync(path.join(repoRoot, "docs/demo.mp4")).size);
      assert(placed.pixels?.width > 0 && placed.seconds > 0, JSON.stringify(placed));
      assert(placed.width === 480, JSON.stringify(placed));

      await ask("fit_view", { tabId, ids: [placed.id] });
      // one click on the play button drawn over the video plays it, in the window as it is
      const button = await until("the video's play button", () =>
        evaluate(`
        const video = document.querySelector("video.video-embed");
        const round = document.querySelector(".video-embed__play");
        if (!video || video.readyState < 1 || !round) return null;
        if (getComputedStyle(round).borderRadius !== "50%") throw new Error("the play button is not round");
        // fit_view glides: wait until the video has stopped moving, on screen
        const where = () => video.getBoundingClientRect();
        const first = where();
        await new Promise((resolve) => setTimeout(resolve, 150));
        const box = where();
        const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
        if (first.x !== box.x || first.y !== box.y || first.width !== box.width) return null;
        return document.elementFromPoint(at.x, at.y) ? at : null;
      `),
      );
      for (const type of ["mousePressed", "mouseReleased"]) {
        await send("Input.dispatchMouseEvent", { type, ...button, button: "left", clickCount: 1 });
      }
      await until("one click to play the video", () =>
        evaluate(`
        const video = document.querySelector("video.video-embed");
        return !video.paused && video.currentTime > 0 && !document.querySelector(".video-embed__play");
      `),
      );
      await evaluate(`document.querySelector("video.video-embed").pause(); return 1;`);
      const played = await until("the video to play", () =>
        evaluate(`
        const video = document.querySelector("video.video-embed");
        if (!video || video.readyState < 1) return null;
        // a place late in the file, which only a range request reaches
        const target = video.duration * 0.8;
        if (Math.abs(video.currentTime - target) > 0.5) {
          await new Promise((resolve) => {
            video.addEventListener("seeked", resolve, { once: true });
            video.currentTime = target;
          });
        }
        video.muted = true;
        await video.play();
        await new Promise((resolve) => setTimeout(resolve, 400));
        const moved = video.currentTime > target;
        video.pause();
        return moved && {
          src: video.src,
          width: video.videoWidth,
          autoplay: video.loop,
        };
      `),
      );
      assert(played.src.startsWith("excalidraw-video://local/"), played.src);
      assert(played.width === placed.pixels.width, JSON.stringify(played));
      // config.json has no videoAutoplay here: a video waits to be played
      assert(played.autoplay === false, "the video was set to play by itself");
      // where the user stopped is in a read, and a still of that moment can be had: taken by
      // main in a window of its own, which is not one of the app's
      const [watched] = (await ask("read_drawing_json", { tabId, ids: [placed.id] })).elements;
      assert(
        watched.video.path === copy && watched.video.at > 0 && watched.video.playing === false,
        JSON.stringify(watched),
      );
      const stills = await ask("view_video_frames", { tabId, id: placed.id, count: 2, step: 5 });
      assert(stills.userAt === watched.video.at, `userAt ${stills.userAt}`);
      assert(stills.frames.length === 2, `${stills.frames.length} frames`);
      assert(
        stills.frames.every((frame) => frame.data.startsWith("/9j/") && frame.data.length > 5000),
        "a frame is not a JPEG picture",
      );
      assert(stills.frames[0].data !== stills.frames[1].data, "two moments gave the same picture");
      assert((await ask("list_tabs")).tabs.length > 0, "the app lost its tabs");
      const after = await evaluate(
        `return document.querySelector("video.video-embed").currentTime;`,
      );
      assert(Math.abs(after - watched.video.at) < 0.2, "looking at stills moved the user's player");

      // only the link is saved, with where the video is beside... nothing: it is outside the
      // drawing's folder here, so its full path is all there is
      await until(
        "the autosave",
        () => {
          const scene = JSON.parse(textOf(filePath));
          const element = scene.elements.find((candidate) => candidate.id === placed.id);
          assert(element, `${filePath} doesn't have the video yet`);
          assert(
            element.type === "embeddable" && element.link.startsWith("file:///"),
            element.link,
          );
          assert(element.customData.video.description === "Smoke recording");
          assert(
            !Object.values(scene.files).some((kept) => kept.mimeType.startsWith("video")),
            "the video's bytes are in the drawing",
          );
          return true;
        },
        45000,
      );

      // the file is deleted: the box says so once the user is back, and a read says so too
      fs.rmSync(copy);
      const problem = await until("the missing video's note", () =>
        evaluate(`
        window.dispatchEvent(new Event("focus"));
        return document.querySelector("[data-video-problem]")?.dataset.videoProblem ?? null;
      `),
      );
      assert(problem === "missing", problem);
      const { elements } = await ask("read_drawing_json", { tabId, ids: [placed.id] });
      assert(
        elements[0].video.path === copy && elements[0].video.missing === true,
        JSON.stringify(elements[0]),
      );
      await ask("delete_elements", { tabId, ids: [placed.id] });
      return `${placed.pixels.width}×${placed.pixels.height}, ${placed.seconds} s`;
    },
  );
  await check("draws a page of a file's rows, through the bridge", async () => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), "smoke-rows-"));
    const file = path.join(folder, "accounts.csv");
    const lines = Array.from({ length: 60 }, (_, at) => `u-${at + 1},${at % 2 ? "Free" : "Pro"}`);
    fs.writeFileSync(file, ["id,plan", ...lines].join("\n"));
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
        {
          id: 2,
          method: "tools/call",
          params: {
            name: "insert_table",
            arguments: {
              tabId,
              file: {
                path: file,
                where: [{ column: "plan", how: "is", value: "pro" }],
                rowsPerPage: 10,
                page: 2,
              },
              index: true,
              x: 900,
              y: 900,
            },
          },
        },
      ],
      2,
    );
    fs.rmSync(folder, { recursive: true });
    const reply = replies.get(2).result;
    assert(reply && !reply.isError, JSON.stringify(replies.get(2)));
    const placed = JSON.parse(reply.content[0].text);
    assert(
      placed.rows === 10 && placed.file.matched === 30 && placed.file.pages === 3,
      JSON.stringify(placed.file),
    );
    const { elements } = await ask("read_drawing_json", { tabId, ids: [placed.id] });
    const { table } = elements[0];
    assert(table.firstRow === 11 && table.totalRows === 30, JSON.stringify(table).slice(0, 200));
    assert(table.rows[0][0] === "u-21", `the page starts at ${table.rows[0][0]}`);
    return `rows ${placed.file.shown} of ${placed.file.matched}`;
  });
  await check(
    "draws by hand: a stroke, an elbow arrow, a lock, the layers and a crop",
    async () => {
      await ask("add_elements", {
        tabId,
        placement: "exact",
        elements: [
          { id: "hand-a", type: "rectangle", x: 0, y: 1500, width: 120, height: 60, label: "A" },
          { id: "hand-b", type: "rectangle", x: 300, y: 1650, width: 120, height: 60, label: "B" },
          { id: "hand-ab", type: "arrow", from: "hand-a", to: "hand-b", elbowed: true },
          {
            id: "hand-ring",
            type: "draw",
            x: 0,
            y: 1500,
            points: [
              [0, 0],
              [40, -12],
              [90, 0],
              [40, 14],
              [0, 0],
            ],
          },
          {
            id: "hand-back",
            type: "rectangle",
            x: -20,
            y: 1480,
            width: 480,
            height: 260,
            locked: true,
          },
        ],
      });
      await ask("update_elements", { tabId, updates: [{ id: "hand-back", layer: "back" }] });
      const ids = ["hand-a", "hand-ab", "hand-ring", "hand-back"];
      const { elements } = await ask("read_drawing_json", { tabId, ids });
      const by = Object.fromEntries(elements.map((element) => [element.id, element]));
      assert(by["hand-ab"].elbowed, JSON.stringify(by["hand-ab"]));
      assert(by["hand-ring"].type === "draw", JSON.stringify(by["hand-ring"]));
      assert(by["hand-back"].locked, JSON.stringify(by["hand-back"]));
      // Excalidraw's own order: the backdrop is under the box it was added after
      const all = (await ask("read_drawing_json", { tabId, scope: "all" })).elements ?? [];
      const at = (id) => all.findIndex((element) => element.id === id);
      if (all.length)
        assert(
          at("hand-back") < at("hand-a"),
          `backdrop at ${at("hand-back")}, box at ${at("hand-a")}`,
        );
      // a picture cut down to its top third, and shown whole again
      const whole = (await ask("read_drawing_json", { tabId, ids: [tablePicture] })).elements[0];
      const part = { x: 0, y: 0, width: 1, height: 0.25 };
      await ask("update_elements", { tabId, updates: [{ id: tablePicture, crop: part }] });
      const cut = (await ask("read_drawing_json", { tabId, ids: [tablePicture] })).elements[0];
      assert(JSON.stringify(cut.crop) === JSON.stringify(part), JSON.stringify(cut.crop));
      assert(Math.abs(cut.height - whole.height / 4) < 1, `${cut.height} of ${whole.height}`);
      await ask("update_elements", { tabId, updates: [{ id: tablePicture, crop: "none" }] });
      const back = (await ask("read_drawing_json", { tabId, ids: [tablePicture] })).elements[0];
      assert(!back.crop && Math.abs(back.height - whole.height) < 1, JSON.stringify(back));
      return "all kept, and a picture cropped";
    },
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
  await check("MCP bridge answers an assistant", async () => {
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

// A deck built and changed the way an assistant does it for the requests in mcp/mcp-how-to-use.md,
// each in the fewest calls that entry gives, checked through the app's own outline. This is
// the place to try a change to a tool end to end, instead of a script written for the occasion.
const checkDeck = async ({ evaluate, send }) => {
  const { tabId } = await ask("open_file", { filePath: deck });
  const outline = () => ask("read_drawing_json", { tabId, scope: "outline" });
  const read = async (ids) => (await ask("read_drawing_json", { tabId, ids })).elements;
  const titles = async () => (await outline()).slides.map((slide) => slide.title);
  // `who` takes the steps in turn
  const chain = (n, who) => ({
    direction: "LR",
    nodes: Array.from({ length: n }, (_, i) => ({
      id: `n${i}`,
      label: `Step ${i}`,
      ...(who && { actor: who[i % who.length] }),
    })),
    edges: Array.from({ length: n - 1 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}` })),
  });
  const table = { columns: ["A", "B"], rows: [["one", "two"]], image: false };
  const within = (inner, outer) =>
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height;
  let story;

  await check("deck: slides drawn into their place, sections and hidden slides", async () => {
    const one = await ask("draw_diagram", {
      tabId,
      title: "One",
      ...chain(2, ["Ann", "Bo"]),
      image: false,
    });
    const two = await ask("draw_table", { tabId, title: "Two", ...table });
    await ask("update_slides", {
      tabId,
      sections: [{ title: "Story", slides: [one.slide, two.slide] }],
    });
    const between = await ask("draw_table", {
      tabId,
      title: "Between",
      after: one.slide,
      ...table,
    });
    assert(between.after === one.slide && between.section === "Story", JSON.stringify(between));
    const hidden = await ask("draw_table", {
      tabId,
      title: "Hidden",
      section: "Reference",
      skip: true,
      ...table,
    });
    const last = await ask("draw_table", {
      tabId,
      title: "Last of story",
      section: "Story",
      ...table,
    });
    assert(last.after === two.slide, `a named section puts it after ${last.after}`);
    const order = (await titles()).join(", ");
    assert(order === "One, Between, Two, Last of story, Hidden", order);
    const [frame] = await read([hidden.slide]);
    assert(frame.skipped === true && frame.section === "Reference", JSON.stringify(frame));
    assert((await outline()).overlaps.length === 0, "slides overlap");
    story = { one: one.slide, two: two.slide, hidden: hidden.slide };
  });

  await check("deck: a slide that grows moves its neighbours in the same step", async () => {
    const fill = async (id) => (await read([`${story.one}:${id}`]))[0].backgroundColor;
    const bo = await fill("n1");
    const grown = await ask("draw_diagram", {
      tabId,
      replace: story.one,
      ...chain(12, ["Bo", "Ann"]),
      image: false,
    });
    assert(grown.arranged === true, JSON.stringify(grown));
    // Bo now comes first, and keeps the colour Bo had
    assert(bo && (await fill("n0")) === bo, `Bo was ${bo} and is now ${await fill("n0")}`);
    const longer = await ask("update_elements", {
      tabId,
      updates: [{ id: `${story.one}:n0`, label: "A step with a name\nthat runs\nto four\nlines" }],
    });
    const state = await outline();
    assert(state.overlaps.length === 0 && state.overflow.length === 0, JSON.stringify(state));
    return longer.arranged ? "reworded, arranged" : "reworded";
  });

  await check("deck: code on a slide, and a line resized", async () => {
    const a = await ask("insert_code", {
      tabId,
      code: "a: 1",
      language: "yaml",
      frameId: story.two,
    });
    const b = await ask("insert_code", {
      tabId,
      code: "b: 2",
      language: "yaml",
      frameId: story.two,
    });
    const elements = await read([story.two]);
    const find = (id) => elements.find((element) => element.id === id);
    const frame = find(story.two);
    assert(within(find(a.id), frame) && within(find(b.id), frame), "a code block left the slide");
    assert(find(b.id).y >= find(a.id).y + find(a.id).height, "the blocks overlap");
    await ask("add_elements", {
      tabId,
      elements: [
        {
          id: "rule",
          type: "line",
          x: frame.x + 30,
          y: frame.y + frame.height - 12,
          points: [
            [0, 0],
            [100, 0],
          ],
          frameId: story.two,
        },
      ],
    });
    await ask("update_elements", { tabId, updates: [{ id: "rule", width: 160 }] });
    await until("the longer line, saved", () => {
      const saved = JSON.parse(textOf(deck)).elements.find((element) => element.id === "rule");
      return saved?.points.at(-1)[0] === 160;
    });
  });

  await check("deck: a text box the user is typing in is not changed under them", async () => {
    const [frame] = await read([story.two]);
    const box = {
      id: "open",
      type: "rectangle",
      x: frame.x,
      y: frame.y - 500,
      width: 400,
      height: 200,
    };
    await ask("add_elements", {
      tabId,
      elements: [{ ...box, backgroundColor: "#ffc9c9", label: "typed by hand" }],
    });
    await ask("fit_view", { tabId, ids: ["open"] });
    // the view glides there; then double-click the box, as the user does to edit its label
    await delay(1500);
    const at = await evaluate(`
      const canvas = [...document.querySelectorAll("canvas.interactive")].find(
        (node) => !node.closest("[aria-hidden=true]"),
      );
      const area = canvas.getBoundingClientRect();
      return { x: Math.round(area.left + area.width / 2), y: Math.round(area.top + area.height / 2) };
    `);
    const editors = () =>
      evaluate('return document.querySelectorAll("textarea.excalidraw-wysiwyg").length;');
    const key = (type) =>
      send("Input.dispatchKeyEvent", {
        type,
        key: "Escape",
        code: "Escape",
        windowsVirtualKeyCode: 27,
      });
    const change = { tabId, updates: [{ id: "open", label: "changed by Claude" }] };
    const closeBox = async () => {
      await key("keyDown");
      await key("keyUp");
      await until("the text box to close", async () => (await editors()) === 0);
    };
    // a double-click made while the view is still gliding lands beside the box and starts a
    // new text there: put that right and click again
    const refused = await until("a double-click on the box", async () => {
      for (const clickCount of [1, 2]) {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount });
        }
      }
      await until("a text box to open", editors, 3000);
      const said = await ask("update_elements", change).then(
        () => null,
        (err) => err.message,
      );
      if (said) return said;
      await closeBox();
      const stray = ((await outline()).unframed.ids ?? []).filter((id) => id !== "open");
      if (stray.length) await ask("delete_elements", { tabId, ids: stray });
      await ask("update_elements", { tabId, updates: [{ id: "open", label: "typed by hand" }] });
      await delay(500);
      return null;
    });
    assert(/typing in the label of "open"/.test(refused), refused);
    assert((await editors()) === 1, "the user's text box was closed");
    await closeBox();
    // once they are done, the change goes through and stays
    await ask("update_elements", change);
    const label = (await read(["open"])).find((element) => element.id === "open").label;
    assert(label === "changed by Claude", `the label is ${label}`);
    await ask("delete_elements", { tabId, ids: ["open"] });
  });

  await check("deck: while presenting, a click on a linked box goes to its slide", async () => {
    await ask("update_elements", {
      tabId,
      updates: [{ id: `${story.one}:n0`, linkTo: story.two }],
    });
    const [linked] = await read([`${story.one}:n0`]);
    assert(linked.linkTo === story.two, JSON.stringify(linked));
    await evaluate("electronAPI.setSlidesShown(true)");
    await until("the Present button", () =>
      evaluate(`
        const button = [...document.querySelectorAll(".slides-footer button")].find(
          (node) => !node.closest("[aria-hidden=true]") && node.textContent.trim() === "Present",
        );
        button?.click();
        return Boolean(button);
      `),
    );
    const count = () =>
      evaluate('return document.querySelector(".stage-count")?.textContent ?? null;');
    const key = (type, name, code) =>
      send("Input.dispatchKeyEvent", { type, key: name, code: name, windowsVirtualKeyCode: code });
    await until("the show", count);
    await key("keyDown", "Home", 36);
    await key("keyUp", "Home", 36);
    await until("the first slide", async () => (await count()).startsWith("1 /"));
    // sweep the pointer over the left of the slide, where the first box is, until it is over
    // it (the slide glides in first), then click there
    const { width, height } = await evaluate("return { width: innerWidth, height: innerHeight };");
    const overLink = () =>
      evaluate('return document.querySelector(".stage").hasAttribute("data-link");');
    const at = await until(
      "the pointer over the linked box",
      async () => {
        for (let x = 0.03; x < 0.4; x += 0.03) {
          for (let y = 0.35; y < 0.65; y += 0.05) {
            const point = { x: Math.round(width * x), y: Math.round(height * y) };
            await send("Input.dispatchMouseEvent", { type: "mouseMoved", ...point });
            if (await overLink()) return point;
          }
        }
        return null;
      },
      40000,
    );
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, ...at, button: "left", clickCount: 1 });
    }
    const landed = await until("the linked slide", async () => {
      const now = await count();
      return now.startsWith("1 /") || now.startsWith("2 /") ? null : now;
    });
    // and R goes back to where the link was clicked
    await key("keyDown", "r", 82);
    await key("keyUp", "r", 82);
    await until("the slide the link was on", async () => (await count()).startsWith("1 /"));
    await key("keyDown", "Escape", 27);
    await key("keyUp", "Escape", 27);
    await until("the show to end", async () => (await count()) === null);
    await evaluate("electronAPI.setSlidesShown(false)");
    return `slide ${landed}`;
  });

  await check(
    "deck: in the drawing, a click on an element's link shows the linked slide",
    async () => {
      const from = `${story.one}:n0`;
      const seen = async () =>
        (await ask("read_drawing_json", { tabId, scope: "view" })).elements.map(
          (element) => element.id,
        );
      await ask("fit_view", { tabId, ids: [from] });
      await delay(1500);
      assert(!(await seen()).includes(story.two), "the linked slide is already in view");
      const middle = await evaluate(`
      const canvas = [...document.querySelectorAll("canvas.interactive")].find(
        (node) => !node.closest("[aria-hidden=true]"),
      );
      const area = canvas.getBoundingClientRect();
      return { x: Math.round(area.left + area.width / 2), y: Math.round(area.top + area.height / 2) };
    `);
      const click = async (point) => {
        for (const type of ["mousePressed", "mouseReleased"]) {
          await send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
        }
      };
      // selecting the box shows its link; a click on that goes to the slide it points at
      // the box is at the middle of the view, give or take what the view was fitted around
      const link = await until("the box's link", async () => {
        for (const dx of [0, -70, 70, -140, 140]) {
          await click({ x: middle.x + dx, y: middle.y });
          const at = await evaluate(`
            const link = document.querySelector(".excalidraw-hyperlinkContainer-link");
            if (!link) return null;
            const box = link.getBoundingClientRect();
            return { x: Math.round(box.left + 10), y: Math.round(box.top + box.height / 2) };
          `);
          if (at) return at;
        }
        return null;
      });
      await click(link);
      await until("the linked slide in view", async () => (await seen()).includes(story.two));
      assert(
        (await evaluate("return location.href;")).endsWith("index.html"),
        "the page went elsewhere",
      );
    },
  );

  await check("deck: one call tidies what is loose", async () => {
    const [frame] = await read([story.hidden]);
    await ask("add_elements", {
      tabId,
      elements: [{ id: "caption", type: "text", x: frame.x + 20, y: frame.y + 20, text: "Loose" }],
    });
    assert((await outline()).unframed.ids?.includes("caption"), "the outline missed it");
    const tidied = await ask("arrange_slides", { tabId });
    assert(tidied.framed?.includes("caption"), JSON.stringify(tidied));
    // its reply says what is still wrong, and a find says which slide a hit is on
    assert(tidied.overlaps.length === 0 && tidied.overflow.length === 0, JSON.stringify(tidied));
    const hit = await ask("read_drawing_json", { tabId, find: "loose" });
    assert(hit.slides?.[0]?.id === story.hidden, JSON.stringify(hit.slides));
    assert(!(await outline()).unframed.ids, "still loose");
  });

  await check(
    "deck: the Slides panel shows it, links slides, and a move there moves the canvas",
    async () => {
      const next = await ask("draw_diagram", {
        tabId,
        title: "One, continued",
        continues: story.one,
        after: story.one,
        ...chain(3),
        image: false,
      });
      await ask("fit_view", { tabId, ids: [story.one, next.slide] });
      await evaluate("electronAPI.setSlidesShown(true)");
      const shown = await until("the panel and the link lines", () =>
        evaluate(`
        const visible = (node) => !node.closest("[aria-hidden=true]");
        const panel = [...document.querySelectorAll(".slides-panel")].find(visible);
        // the drawing of the lines is itself hidden from screen readers, so ask its parent
        const links = [...document.querySelectorAll(".carry-links")]
          .filter((svg) => visible(svg.parentElement))
          .flatMap((svg) => [...svg.querySelectorAll("path")]);
        const slides = panel ? [...panel.querySelectorAll(".slide")] : [];
        return links.length > 0 && slides.length === 6
          ? slides.filter((slide) => slide.dataset.skipped).length + " skipped, " + links.length + " links"
          : null;
      `),
      );
      assert(shown.startsWith("1 skipped"), shown);
      // moved in the panel into the next section (⌥↓), a slide moves to that section's row too
      const rowOf = async (title) =>
        (await outline()).slides.find((slide) => slide.title === title);
      const was = await rowOf("Last of story");
      const inPanel = (act) =>
        evaluate(`
          const panel = [...document.querySelectorAll(".slides-panel")].find(
            (node) => !node.closest("[aria-hidden=true]"),
          );
          const slide = [...panel.querySelectorAll(".slide")].find(
            (node) => node.querySelector(".slide-name").textContent === "Last of story",
          );
          ${act}
        `);
      await inPanel(`
        const at = { bubbles: true, button: 0, clientX: 20, clientY: slide.getBoundingClientRect().top + 5 };
        slide.dispatchEvent(new PointerEvent("pointerdown", at));
        slide.dispatchEvent(new PointerEvent("pointerup", at));
      `);
      await until("the slide to be the current one", () =>
        inPanel('return slide.getAttribute("aria-selected") === "true";'),
      );
      await inPanel(
        'slide.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true }));',
      );
      const moved = await until("the slide in its new section", async () => {
        const now = await rowOf("Last of story");
        return now.section === "Reference" ? now : null;
      });
      const hidden = await rowOf("Hidden");
      // the Tidy button puts a caption left loose on a slide into its frame
      await ask("add_elements", {
        tabId,
        elements: [
          { id: "stray", type: "text", x: hidden.x + 20, y: hidden.y + 20, text: "Stray" },
        ],
      });
      await evaluate(`
        const panel = [...document.querySelectorAll(".slides-panel")].find(
          (node) => !node.closest("[aria-hidden=true]"),
        );
        [...panel.querySelectorAll("button")].find((button) => button.textContent === "Tidy").click();
      `);
      await until("the caption on its slide", async () => !(await outline()).unframed.ids);
      await evaluate("electronAPI.setSlidesShown(false)");
      assert(
        moved.y === hidden.y && moved.y !== was.y,
        `still at y ${moved.y}, its section's row is ${hidden.y}`,
      );
      assert((await outline()).overlaps.length === 0, "slides overlap");
      return shown;
    },
  );

  await check("deck: part of a slide made its own slide, then sections in order", async () => {
    const [was] = await read([story.two]);
    const low = was.y + was.height + 900;
    await ask("add_elements", {
      tabId,
      elements: ["x", "y"].map((id, i) => ({
        id: `cmd-${id}`,
        type: "rectangle",
        x: was.x + 40 + i * 260,
        y: low,
        width: 220,
        height: 120,
        label: `Command ${id}`,
        frameId: story.two,
      })),
    });
    const [grown] = await read([story.two]);
    assert(grown.height > was.height + 900, `the slide is ${grown.height} high`);
    // framed on their own, they leave the slide they were on as tall as what it still holds
    // (the line at its foot, with a frame's usual space under it)
    await ask("add_elements", {
      tabId,
      elements: [
        { id: "commands", type: "frame", label: "Commands", children: ["cmd-x", "cmd-y"] },
      ],
    });
    const [left] = await read([story.two]);
    assert(left.height <= was.height + 28, `left ${left.height} high, was ${was.height}`);
    // sections given together come out in the order given, each behind its title slide
    const names = ["Commands to know, and when to reach for each", "Hands-on: start a project"];
    const sectioned = await ask("update_slides", {
      tabId,
      sections: [
        { title: names[0], slides: ["commands"], titleSlide: true },
        { title: names[1], slides: [story.one], titleSlide: true },
      ],
    });
    const ids = sectioned.slides.map((slide) => (slide.titleSlide ? slide.title : slide.id));
    const at = ids.indexOf(names[0]);
    assert(
      at >= 0 &&
        ids.slice(at, at + 4).join() === [names[0], "commands", names[1], story.one].join(),
      ids.join(", "),
    );
    // one arrange is enough: a long name fits its title slide, so a second moves nothing
    const places = async () =>
      (await outline()).slides.map(({ id, x, y, width }) => [id, x, y, width].join()).join(" ");
    const arranged = await ask("arrange_slides", { tabId });
    assert(arranged.overlaps.length === 0, JSON.stringify(arranged.overlaps));
    const once = await places();
    await ask("arrange_slides", { tabId });
    const twice = await places();
    assert(once === twice, `a second arrange moved slides:\n${once}\n${twice}`);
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
  await checkDeck(page);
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
