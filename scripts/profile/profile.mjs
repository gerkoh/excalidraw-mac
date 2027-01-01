// Counts what a request costs an agent: each request in prompts.mjs is put to a fresh headless
// Claude Code agent that has only the excalidraw-mac tools, and its calls, turns and tokens are
// recorded. The agents talk to a stand-in app (mockapp.vitest.js), so no built app is needed
// and nothing touches the user's app or screen.
//
//   npm run profile -- <label> [--repo <checkout>] [--model sonnet] [--tools search|upfront]
//                              [--only id,id] [--parallel 6]
//   npm run profile -- score <label>…        recorded runs, scored with the rules as they are now
//   npm run profile -- size [<checkout>] [--each]   size of the tool definitions and instructions
//   npm run profile -- list                  the requests and their ids
//   npm run profile -- sessions [--days 7 | --since 2027-01-01] [--project <folder>] [--show <id>]
//                               [--mark] [--tests]
//                                            what the user's own sessions cost (sessions.mjs)
//
// --repo is the checkout whose mcp/server.cjs the agents start (default: this one), so a git
// worktree of main is the baseline for a rewording here. The stand-in app is always this
// checkout's. Each request is a real agent run and costs what one costs.
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";
import { judge, scoreLabel } from "./judge.mjs";
import { PROMPTS } from "./prompts.mjs";
import { findChromium, startRenderer } from "./render.mjs";
import { collect, report, show } from "./sessions.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "../..");
const resultsDir = path.join(here, "results");
const { callApp } = createRequire(import.meta.url)(path.join(repoRoot, "mcp/socketClient.cjs"));

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

class UsageError extends Error {}

// `--name value` pairs and bare `--name` flags apart from the plain arguments
const parseArgs = (argv, known) => {
  const options = {};
  const plain = [];
  for (let i = 0; i < argv.length; i += 1) {
    const name = argv[i].startsWith("--") ? argv[i].slice(2) : null;
    if (name === null) plain.push(argv[i]);
    else if (!(name in known)) throw new UsageError(`Unknown option --${name}`);
    else if (known[name] === "flag") options[name] = true;
    else if (argv[i + 1] === undefined) throw new UsageError(`--${name} needs a value`);
    else options[name] = argv[(i += 1)];
  }
  return { options, plain };
};

const serverOf = (repo) => {
  const server = path.join(path.resolve(repo), "mcp/server.cjs");
  if (!fs.existsSync(server)) throw new UsageError(`No mcp/server.cjs in ${path.resolve(repo)}`);
  return server;
};

// ---- the files a request talks about, in the folder its agent starts in

// A PNG of flat rectangles, each [x, y, width, height, [r, g, b]], on white.
const png = (width, height, rects) => {
  const row = 1 + width * 3;
  const raw = Buffer.alloc(row * height, 255);
  for (let y = 0; y < height; y += 1) raw[y * row] = 0;
  for (const [left, top, w, h, colour] of rects)
    for (let y = top; y < top + h; y += 1)
      for (let x = left; x < left + w; x += 1) raw.set(colour, y * row + 1 + x * 3);
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type, "latin1"), data]);
    const size = Buffer.alloc(4);
    size.writeUInt32BE(data.length);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([size, body, crc]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits a channel, RGB
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", zlib.deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};

const FIXTURES = {
  csv(folder) {
    const plans = ["Pro", "Free", "Team", "Pro"];
    const rows = ["id,owner,plan,seats,status"];
    for (let i = 1; i <= 60; i += 1) {
      const status = i % 9 === 0 ? "suspended" : "active";
      rows.push(`u-${100 + i},Owner ${i},${plans[i % 4]},${(i * 7) % 50},${status}`);
    }
    fs.writeFileSync(path.join(folder, "accounts.csv"), `${rows.join("\n")}\n`);
  },
  // a login page, roughly: a top bar, a card, two fields and a button
  image(folder) {
    const grey = [222, 226, 230];
    const picture = png(480, 300, [
      [0, 0, 480, 300, [241, 243, 245]],
      [0, 0, 480, 36, [33, 37, 41]],
      [140, 60, 200, 210, [255, 255, 255]],
      [160, 90, 160, 14, grey],
      [160, 120, 160, 28, grey],
      [160, 165, 160, 28, grey],
      [160, 215, 160, 32, [25, 113, 194]],
    ]);
    fs.writeFileSync(path.join(folder, "login.png"), picture);
  },
  // enough of an MP4 to be taken for one: the stand-in never plays it
  vidadd(folder) {
    const mp4 = Buffer.alloc(64);
    mp4.writeUInt32BE(24, 0);
    mp4.write("ftypisom", 4, "latin1");
    fs.writeFileSync(path.join(folder, "demo.mp4"), mp4);
  },
};

// ---- the stand-in app and the renderer, in a folder of their own

// short: a Unix socket path must fit in 104 bytes, and macOS's own temp folder is a long one
const shortTmp = () => (os.tmpdir().length > 60 ? "/tmp" : os.tmpdir());

const startStandIn = async ({ count }) => {
  const claude = spawnSync("claude", ["--version"], { encoding: "utf8" });
  if (claude.error || claude.status !== 0)
    throw new UsageError("The `claude` CLI is not on the PATH: install Claude Code first.");
  const chromium = findChromium();
  if (!chromium)
    throw new UsageError(
      "Playwright's Chromium is not installed: run `npx playwright install chromium` " +
        "(or set PROFILE_CHROMIUM to a Chromium or Chrome binary).",
    );

  const dir = fs.mkdtempSync(path.join(shortTmp(), "xprof-"));
  const started = [];
  let stopped = false;
  const stop = async () => {
    if (stopped) return;
    stopped = true;
    fs.writeFileSync(path.join(dir, "STOP"), "");
    for (const each of started) await each();
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };

  try {
    const renderer = await startRenderer({
      chromium,
      dir,
      socketPath: path.join(dir, "render.sock"),
    });
    started.push(() => renderer.stop());

    const log = fs.openSync(path.join(dir, "standin.log"), "w");
    const vitest = spawn(
      process.execPath,
      [
        path.join(repoRoot, "node_modules/vitest/vitest.mjs"),
        "run",
        "--config",
        path.join(here, "vitest.config.mjs"),
      ],
      {
        cwd: repoRoot,
        env: { ...process.env, PROFILE_DIR: dir, PROFILE_COUNT: String(count) },
        stdio: ["ignore", log, log],
      },
    );
    let exited = false;
    vitest.on("exit", () => (exited = true));
    started.push(async () => {
      // it ends by itself once it sees STOP; the signal is for one that is stuck
      for (let i = 0; i < 30 && !exited; i += 1) await delay(100);
      if (!exited) vitest.kill();
    });

    const deadline = Date.now() + 90000;
    while (!fs.existsSync(path.join(dir, "READY"))) {
      if (exited || Date.now() > deadline) {
        const tail = fs.readFileSync(path.join(dir, "standin.log"), "utf8").slice(-2000);
        throw new Error(`The stand-in app did not start:\n${tail}`);
      }
      await delay(200);
    }
  } catch (err) {
    await stop();
    throw err;
  }
  return { dir, stop, socket: (slot) => path.join(dir, `app-${slot}.sock`) };
};

// ---- one request, put to a fresh agent

const TOOL_PREFIX = "mcp__excalidraw-mac__";

// What the agent did, from the stream of messages `claude -p` printed.
const readTranscript = (stdout) => {
  const record = { calls: [], errors: [], searches: [], says: "" };
  for (const line of stdout.split("\n")) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    for (const part of message.message?.content ?? []) {
      if (message.type === "assistant" && part.type === "tool_use") {
        if (part.name.startsWith(TOOL_PREFIX))
          record.calls.push({ tool: part.name.slice(TOOL_PREFIX.length), input: part.input });
        else if (part.name === "ToolSearch")
          record.searches.push(part.input?.query ?? JSON.stringify(part.input));
        else record.calls.push({ tool: part.name, input: part.input, other: true });
      }
      if (message.type === "user" && part.type === "tool_result" && part.is_error)
        record.errors.push(JSON.stringify(part.content).slice(0, 400));
    }
    if (message.type === "result") {
      const usage = message.usage ?? {};
      record.says = message.result;
      record.cost = message.total_cost_usd;
      record.turns = message.num_turns;
      record.ms = message.duration_ms;
      record.tokIn =
        (usage.input_tokens ?? 0) +
        (usage.cache_creation_input_tokens ?? 0) +
        (usage.cache_read_input_tokens ?? 0);
      record.tokOut = usage.output_tokens ?? 0;
    }
  }
  return record;
};

const agents = new Set();

const runOne = async ({ prompt, socket, dir, server, model, tools }) => {
  const folder = path.join(dir, "agents", prompt.id);
  fs.rmSync(folder, { recursive: true, force: true });
  fs.mkdirSync(folder, { recursive: true });
  FIXTURES[prompt.id]?.(folder);
  const config = path.join(dir, "agents", `${prompt.id}.mcp.json`);
  fs.writeFileSync(
    config,
    JSON.stringify({
      mcpServers: {
        "excalidraw-mac": {
          command: process.execPath,
          args: [server],
          env: { EXCALIDRAW_MAC_SOCKET: socket },
        },
      },
    }),
  );
  await callApp(socket, "__seed", { scenario: prompt.scene }, { launch: null });

  const child = spawn(
    "claude",
    [
      "-p",
      prompt.ask,
      "--model",
      model,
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
    {
      cwd: folder,
      env: { ...process.env, ENABLE_TOOL_SEARCH: tools === "upfront" ? "false" : "true" },
      stdio: ["ignore", "pipe", "ignore"],
    },
  );
  agents.add(child);
  let stdout = "";
  child.stdout.on("data", (chunk) => (stdout += chunk));
  const timer = setTimeout(() => child.kill("SIGKILL"), 8 * 60 * 1000);
  const status = await new Promise((resolve) => {
    child.on("error", () => resolve(null));
    child.on("close", resolve);
  });
  clearTimeout(timer);
  agents.delete(child);

  const record = { id: prompt.id, ask: prompt.ask, ...readTranscript(stdout), status };
  try {
    record.state = await callApp(socket, "__state", {}, { launch: null });
  } catch (err) {
    record.state = { error: err.message };
  }
  return record;
};

// ---- the commands

const commands = {
  async run(argv) {
    const { options, plain } = parseArgs(argv, {
      repo: "value",
      model: "value",
      tools: "value",
      only: "value",
      parallel: "value",
    });
    const [label] = plain;
    if (!label || plain.length > 1 || !/^[\w.-]+$/.test(label))
      throw new UsageError("Give the run one label (letters, digits, - _ .), e.g. `after`");
    const { repo = repoRoot, model = "sonnet", tools = "search" } = options;
    if (!["search", "upfront"].includes(tools))
      throw new UsageError("--tools is `search` (loaded when needed) or `upfront`");
    const server = serverOf(repo);
    const ids = options.only?.split(",");
    const unknown = (ids ?? []).filter((id) => !PROMPTS.some((prompt) => prompt.id === id));
    if (unknown.length)
      throw new UsageError(`No request called ${unknown.join(", ")}: see \`profile -- list\``);
    const todo = PROMPTS.filter((prompt) => !ids || ids.includes(prompt.id));
    const parallel = Math.max(1, Math.min(todo.length, Number(options.parallel ?? 6) || 1));

    const out = path.join(resultsDir, label);
    fs.mkdirSync(out, { recursive: true });
    const standIn = await startStandIn({ count: parallel });
    const interrupted = () => {
      for (const child of agents) child.kill("SIGKILL");
      standIn.stop().finally(() => process.exit(130));
    };
    process.on("SIGINT", interrupted);
    process.on("SIGTERM", interrupted);

    const results = [];
    try {
      let next = 0;
      const worker = async (slot) => {
        while (next < todo.length) {
          const prompt = todo[next];
          next += 1;
          const record = await runOne({
            prompt,
            socket: standIn.socket(slot),
            dir: standIn.dir,
            server,
            model,
            tools,
          });
          fs.writeFileSync(path.join(out, `${prompt.id}.json`), JSON.stringify(record, null, 1));
          const issues = judge(prompt, record);
          results.push({ record, issues });
          console.log(
            `${prompt.id.padEnd(8)} ${issues.length ? "✗" : "✓"} srch=${record.searches.length} ` +
              `turns=${record.turns} in=${record.tokIn} out=${record.tokOut} ` +
              `$${(record.cost ?? 0).toFixed(2)} | ${record.calls.map((c) => c.tool).join(" → ")}` +
              (issues.length ? `  [${issues.join("; ")}]` : ""),
          );
        }
      };
      await Promise.all(Array.from({ length: parallel }, (_, slot) => worker(slot)));
    } finally {
      await standIn.stop();
    }

    const sum = (pick) => results.reduce((total, each) => total + (pick(each.record) ?? 0), 0);
    console.log(
      `\n${label} (${model}, tools ${tools}, ${path.relative(process.cwd(), server) || server}): ` +
        `${results.filter((each) => !each.issues.length).length}/${results.length} clean | ` +
        `calls ${sum((r) => r.calls.length)} | searches ${sum((r) => r.searches.length)} | ` +
        `turns ${sum((r) => r.turns)} | tokIn ${sum((r) => r.tokIn)} | ` +
        `tokOut ${sum((r) => r.tokOut)} | $${sum((r) => r.cost).toFixed(2)}`,
    );
    console.log(`Recorded in ${path.relative(process.cwd(), out)}`);
  },

  async score(argv) {
    const { plain } = parseArgs(argv, {});
    const labels = plain.length
      ? plain
      : fs.existsSync(resultsDir)
        ? fs.readdirSync(resultsDir).filter((name) => !name.startsWith("."))
        : [];
    if (!labels.length) throw new UsageError("Nothing recorded yet: npm run profile -- <label>");
    for (const label of labels) {
      if (!fs.existsSync(path.join(resultsDir, label)))
        throw new UsageError(
          `No run called ${label} in ${path.relative(process.cwd(), resultsDir)}`,
        );
      console.log(scoreLabel(resultsDir, label));
    }
  },

  // What an agent is sent when it connects: asked of the server itself, so it is counted as given.
  async size(argv) {
    const { options, plain } = parseArgs(argv, { each: "flag" });
    const server = serverOf(plain[0] ?? repoRoot);
    const child = spawn(process.execPath, [server], {
      env: { ...process.env, EXCALIDRAW_MAC_SOCKET: path.join(shortTmp(), "xprof-none.sock") },
      stdio: ["pipe", "pipe", "inherit"],
    });
    const replies = new Map();
    let buffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      buffer += chunk;
      let end;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const message = JSON.parse(buffer.slice(0, end));
        buffer = buffer.slice(end + 1);
        replies.get(message.id)?.(message);
      }
    });
    const ask = (id, method, params) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`${method}: no answer`)), 20000);
        child.on("exit", () => reject(new Error(`${server} stopped before answering`)));
        replies.set(id, (message) => {
          clearTimeout(timer);
          if (message.error) reject(new Error(message.error.message));
          else resolve(message.result);
        });
        child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      });
    try {
      const { instructions = "" } = await ask(1, "initialize", {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "profile", version: "1" },
      });
      child.stdin.write(
        `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`,
      );
      const { tools } = await ask(2, "tools/list", {});
      const sizes = tools.map((tool) => [
        tool.name,
        (tool.description ?? "").length + JSON.stringify(tool.inputSchema).length,
      ]);
      const total = sizes.reduce((all, [, size]) => all + size, 0);
      if (options.each)
        for (const [name, size] of sizes.sort((a, b) => b[1] - a[1]))
          console.log(`${String(size).padStart(6)}  ${name}`);
      console.log(
        `${tools.length} tools ${total} chars ~${Math.round(total / 4)} tok | ` +
          `instructions ${instructions.length} chars ~${Math.round(instructions.length / 4)} tok`,
      );
    } finally {
      child.removeAllListeners("exit");
      child.kill();
    }
  },

  async list() {
    for (const prompt of PROMPTS)
      console.log(`${prompt.id.padEnd(8)} ${prompt.scene.padEnd(6)} ${prompt.ask}`);
  },

  // The user's own Claude Code sessions, from the last mark (or `--days`, `--since`) to now.
  // The report is printed and kept; `--mark` says these have been dealt with, so the next run
  // starts after them.
  async sessions(argv) {
    const { options } = parseArgs(argv, {
      mark: "flag",
      tests: "flag",
      days: "",
      since: "",
      show: "",
      project: "",
    });
    // a mark covers every project, so it is not set from a report of one
    if (options.mark && options.project)
      throw new UsageError("--mark is for a report of every project: leave out --project");
    const kept = path.join(resultsDir, ".sessions");
    const markFile = path.join(kept, "mark.json");
    const marked = fs.existsSync(markFile) ? JSON.parse(fs.readFileSync(markFile, "utf8")) : null;
    const since = options.since
      ? Date.parse(options.since)
      : options.days || !marked
        ? Date.now() - Number(options.days ?? 7) * 86_400_000
        : Date.parse(marked.until);
    if (!Number.isFinite(since)) throw new UsageError("--since takes a date, --days a number");
    const root = path.join(
      process.env.CLAUDE_CONFIG_DIR ?? path.join(os.homedir(), ".claude"),
      "projects",
    );
    const found = collect({ root, since, tests: options.tests === true });
    // the folder a session was started in: its name, or any part of its path
    const requests = options.project
      ? found.filter((request) => (request.cwd ?? "").includes(options.project))
      : found;
    if (options.show) {
      const one = requests.find((request) => request.id === options.show);
      if (!one)
        throw new UsageError(`No request ${options.show} since then: check the id, or --days`);
      console.log(show(one));
      return;
    }
    const text = report(requests, { since });
    fs.mkdirSync(kept, { recursive: true });
    const until = requests.at(-1)?.until ?? new Date(since).toISOString();
    const name = until.slice(0, 16).replace(":", "");
    fs.writeFileSync(path.join(kept, `${name}.md`), text);
    fs.writeFileSync(path.join(kept, `${name}.json`), JSON.stringify(requests, null, 2));
    console.log(text);
    console.log(`Kept in ${path.relative(process.cwd(), path.join(kept, `${name}.md`))}`);
    if (options.mark) {
      // a millisecond past the last request, so it is not reported again
      const next = new Date(Date.parse(until) + 1).toISOString();
      fs.writeFileSync(markFile, JSON.stringify({ until: next }));
      console.log(`Marked: the next run starts after ${next}`);
    } else if (marked && !options.since && !options.days) {
      console.log(`Since the mark of ${marked.until}. --mark when these are dealt with.`);
    }
  },
};

const [first, ...rest] = process.argv.slice(2);
try {
  if (!first || first === "--help") {
    throw new UsageError(
      "npm run profile -- <label> [--repo <checkout>] [--model sonnet] [--tools search|upfront] " +
        "[--only id,id] [--parallel 6]\n" +
        "npm run profile -- score [<label>…]\n" +
        "npm run profile -- size [<checkout>] [--each]\n" +
        "npm run profile -- list\n" +
        "npm run profile -- sessions [--days 7 | --since <date>] [--project <folder>] [--show <id>] [--mark] [--tests]",
    );
  }
  if (["score", "size", "list", "sessions"].includes(first)) await commands[first](rest);
  else await commands.run([first, ...rest]);
} catch (err) {
  console.error(err.message);
  process.exitCode = err instanceof UsageError ? 2 : 1;
}
