// Measures the app the way a person uses it, so performance changes are judged by numbers:
//   startup     how long until the restored tabs answer, from launch
//   memory      RAM of all the app's processes, once settled: RSS, and the physical footprint
//               Activity Monitor shows (it counts the GPU memory canvases hold; RSS doesn't)
//   disk writes how many times, and how many bytes, drawings are written during an editing
//               session, while idle, and on quit
//
// It runs the current build (npm run build first) as a separate copy of the app, with a
// throwaway data folder and copies of drawings in a temp folder: your own app, settings and
// drawings are never touched. It drives the copy over the same socket an assistant uses.
//
//   node scripts/measure.mjs [--edits 20] [--gap 1000] [--json]
//
// --edits  how many small edits the editing session makes (default 20)
// --gap    milliseconds between edits (default 1000: someone working steadily)
// --json   print the results as JSON instead of a table
import { spawn, execFileSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const arg = (name, fallback) => {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};
const EDITS = arg("edits", 20);
const GAP_MS = arg("gap", 1000);
const AS_JSON = process.argv.includes("--json");

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// --- Fixtures ---

// A PNG of random pixels: it can't be compressed, so its size is what the drawing carries.
const noisePng = (width, height) => {
  const crcOf = (buf) => zlib.crc32(buf);
  const chunk = (type, data) => {
    const length = Buffer.alloc(4);
    length.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crcOf(body));
    return Buffer.concat([length, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8; // bit depth
  header[9] = 2; // RGB
  const rows = [];
  for (let y = 0; y < height; y += 1) {
    const row = Buffer.alloc(1 + width * 3);
    for (let i = 1; i < row.length; i += 1) row[i] = Math.floor(Math.random() * 256);
    rows.push(row);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(Buffer.concat(rows), { level: 0 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const imageDrawing = (count, side) => {
  const now = Date.now();
  const elements = [];
  const files = {};
  for (let i = 0; i < count; i += 1) {
    const id = `perf-image-${i}`;
    const fileId = `perf-file-${i}`;
    files[fileId] = {
      id: fileId,
      mimeType: "image/png",
      dataURL: `data:image/png;base64,${noisePng(side, side).toString("base64")}`,
      created: now,
    };
    elements.push({
      id,
      type: "image",
      fileId,
      status: "saved",
      x: i * (side + 40),
      y: 0,
      width: side,
      height: side,
      angle: 0,
      strokeColor: "transparent",
      backgroundColor: "transparent",
      fillStyle: "solid",
      strokeWidth: 1,
      strokeStyle: "solid",
      roughness: 0,
      opacity: 100,
      groupIds: [],
      frameId: null,
      roundness: null,
      seed: i + 1,
      version: 1,
      versionNonce: i + 1,
      isDeleted: false,
      boundElements: null,
      updated: now,
      link: null,
      locked: false,
      scale: [1, 1],
      crop: null,
    });
  }
  return JSON.stringify(
    { type: "excalidraw", version: 2, source: "measure", elements, appState: {}, files },
    null,
    2,
  );
};

// --- Talking to the app (same protocol as mcp/socketClient.cjs) ---

const ask = (socketPath, method, params = {}, timeoutMs = 20000) =>
  new Promise((resolve, reject) => {
    const socket = net.createConnection(socketPath);
    let buffer = "";
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`${method}: no answer in ${timeoutMs} ms`));
    }, timeoutMs);
    socket.setEncoding("utf8");
    socket.on("connect", () => socket.write(`${JSON.stringify({ id: 1, method, params })}\n`));
    socket.on("data", (chunk) => {
      buffer += chunk;
      const newline = buffer.indexOf("\n");
      if (newline === -1) return;
      clearTimeout(timer);
      socket.destroy();
      const reply = JSON.parse(buffer.slice(0, newline));
      if (reply.error) reject(new Error(reply.error.message));
      else resolve(reply.result);
    });
    socket.on("error", (err) => {
      clearTimeout(timer);
      reject(err);
    });
  });

const askUntilAnswered = async (socketPath, method, params, deadlineMs) => {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    try {
      return await ask(socketPath, method, params, 5000);
    } catch (err) {
      if (Date.now() > deadline) throw err;
      await delay(25);
    }
  }
};

// --- Measuring ---

// The process and all its descendants
const treePids = (rootPid) => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid=,rss="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const inTree = new Set([rootPid]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const [pid, ppid] of rows) {
      if (inTree.has(ppid) && !inTree.has(pid)) {
        inTree.add(pid);
        grew = true;
      }
    }
  }
  return { inTree, rows };
};

// RSS of the process tree, in MB. It misses what the GPU process holds for canvases.
const treeMemoryMb = (rootPid) => {
  const { inTree, rows } = treePids(rootPid);
  const kb = rows.filter(([pid]) => inTree.has(pid)).reduce((sum, [, , rss]) => sum + rss, 0);
  return Math.round(kb / 1024);
};

// What Activity Monitor calls Memory: each process's physical footprint, which counts the
// GPU process's canvas buffers that RSS leaves out. In MB, or null without macOS's footprint.
const treeFootprintMb = (rootPid) => {
  const { inTree } = treePids(rootPid);
  try {
    const out = execFileSync(
      "footprint",
      ["--format", "bytes", "--noCategories", ...[...inTree].flatMap((pid) => ["-p", String(pid)])],
      { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
    );
    const total = /Summary Footprint:\s*(\d+)/.exec(out);
    return total ? Math.round(Number(total[1]) / 1048576) : null;
  } catch {
    return null;
  }
};

// Polls the drawings' modification times; every change is one save by the app.
const watchWrites = (files) => {
  const last = new Map(files.map((file) => [file, fs.statSync(file).mtimeMs]));
  const events = [];
  let phase = "startup";
  const timer = setInterval(() => {
    for (const file of files) {
      let stat;
      try {
        stat = fs.statSync(file);
      } catch {
        continue; // between the atomic write's rename steps
      }
      if (stat.mtimeMs !== last.get(file)) {
        last.set(file, stat.mtimeMs);
        events.push({ phase, file: path.basename(file), bytes: stat.size });
      }
    }
  }, 20);
  return {
    setPhase: (next) => {
      phase = next;
    },
    stop: () => clearInterval(timer),
    summary: (name) => {
      const hits = events.filter((event) => event.phase === name);
      return { writes: hits.length, kb: Math.round(hits.reduce((s, e) => s + e.bytes, 0) / 1024) };
    },
  };
};

const main = async () => {
  const indexHtml = path.join(repoRoot, "excalidraw-app/dist/index.html");
  if (!fs.existsSync(indexHtml)) throw new Error("No build found: run `npm run build` first.");

  // short names: a Unix socket path must fit in 104 bytes, and the temp folder is long on macOS
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "xm-"));
  const userData = path.join(work, "ud");
  const drawings = path.join(work, "drawings");
  fs.mkdirSync(userData);
  fs.mkdirSync(drawings);

  const sample = fs.readFileSync(path.join(repoRoot, "docs/mcp-architecture.excalidraw"));
  const plain = [1, 2, 3].map((n) => path.join(drawings, `plain-${n}.excalidraw`));
  for (const file of plain) fs.writeFileSync(file, sample);
  const images = path.join(drawings, "images.excalidraw");
  fs.writeFileSync(images, imageDrawing(4, 600)); // four ~1 MB photos' worth of pixels
  const files = [...plain, images];

  fs.writeFileSync(
    path.join(userData, "excalidraw-mac.json"),
    JSON.stringify({
      allowAssistantEdits: true,
      openTabs: { tabs: files.map((filePath) => ({ filePath })), activeIndex: 0 },
    }),
  );

  const socketPath = path.join(userData, "mcp.sock");
  const watcher = watchWrites(files);
  const electron = require("electron");
  const startedAt = performance.now();
  // set (say, when run from the packaged MCP bridge), it would start Electron as plain Node
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = spawn(electron, [repoRoot, `--user-data-dir=${userData}`], {
    stdio: process.env.MEASURE_DEBUG ? "inherit" : "ignore",
    env,
  });
  const exited = new Promise((resolve) => app.on("exit", resolve));

  const results = { edits: EDITS, gapMs: GAP_MS };
  try {
    const listed = await askUntilAnswered(socketPath, "list_tabs", {}, 30000);
    results.windowReadyMs = Math.round(performance.now() - startedAt);
    const tabs = listed.tabs;
    await Promise.all(
      tabs.map((tab) => ask(socketPath, "read_drawing_json", { tabId: tab.tabId })),
    );
    results.allTabsReadyMs = Math.round(performance.now() - startedAt);

    await delay(5000);
    results.memoryMb = treeMemoryMb(app.pid);
    results.footprintMb = treeFootprintMb(app.pid);

    // an editing session: small moves of one shape, like nudging things into place
    watcher.setPhase("editing");
    const target = tabs.find((tab) => tab.filePath === plain[0]);
    const drawing = await ask(socketPath, "read_drawing_json", { tabId: target.tabId });
    const shape = drawing.elements.find((element) => element.type === "rectangle");
    const editStart = performance.now();
    for (let i = 0; i < EDITS; i += 1) {
      await ask(socketPath, "update_elements", {
        tabId: target.tabId,
        updates: [{ id: shape.id, x: shape.x + (i % 2 ? 0 : 1) }],
      });
      await delay(GAP_MS);
    }
    results.editingSeconds = Math.round((performance.now() - editStart) / 1000);

    // what the auto-save does after the last edit, with no one touching anything
    watcher.setPhase("idle");
    await delay(10000);
    results.memoryAfterEditingMb = treeMemoryMb(app.pid);
    results.footprintAfterEditingMb = treeFootprintMb(app.pid);

    watcher.setPhase("quit");
    app.kill("SIGTERM");
    await Promise.race([exited, delay(15000)]);
    await delay(500);
  } finally {
    watcher.stop();
    if (app.exitCode === null && app.signalCode === null) app.kill("SIGKILL");
  }

  results.editingWrites = watcher.summary("editing");
  results.idleWrites = watcher.summary("idle");
  results.startupWrites = watcher.summary("startup");
  results.quitWrites = watcher.summary("quit");
  fs.rmSync(work, { recursive: true, force: true });

  if (AS_JSON) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }
  const w = (s) => `${s.writes} writes, ${s.kb} KB`;
  console.table({
    "window ready": `${results.windowReadyMs} ms`,
    "all 4 tabs ready": `${results.allTabsReadyMs} ms`,
    "memory (RSS), settled": `${results.memoryMb} MB`,
    "memory (RSS), after editing": `${results.memoryAfterEditingMb} MB`,
    "footprint, settled": `${results.footprintMb} MB`,
    "footprint, after editing": `${results.footprintAfterEditingMb} MB`,
    "disk, opening": w(results.startupWrites),
    [`disk, ${EDITS} edits over ${results.editingSeconds}s`]: w(results.editingWrites),
    "disk, 10s idle after": w(results.idleWrites),
    "disk, quit (no edits in 3 of 4 tabs)": w(results.quitWrites),
  });
};

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
