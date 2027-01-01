// What real sessions cost: every request in the user's Claude Code sessions that used the
// excalidraw-mac tools, with its calls, turns, tokens and the detours it took. The same
// sessions give the same report, so two runs can be compared. Nothing here asks a model.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const APP = /^mcp__excalidraw-mac__(.+)$/;
const READS = new Set([
  "list_tabs",
  "read_drawing_json",
  "view_drawing_image",
  "view_video_frames",
  "fit_view",
  "export_image",
]);
const DRAWS = new Set(["draw_diagram", "draw_table", "insert_table", "plot_graph"]);

// The detours, each a rule on the calls of one request. `calls` are in the order made.
export const FLAGS = {
  error: "a call was refused or failed",
  reread: "the drawing was read again after a change, though the change's reply is the check",
  picture: "a picture was taken after a change",
  redraw: "something was drawn, then drawn again with `replace`",
  repeat: "the same call was made twice, or the deck was arranged twice",
  "by-hand": "a width or height was set by hand",
  "order-by-hand": "the deck's order was spelled out to arrange_slides after update_slides",
  lookup: "list_tabs came right before a read, which answers the same",
};

export const flagsOf = (calls) => {
  const flags = new Set();
  const seen = [];
  let changed = false;
  for (const call of calls) {
    const { tool, input = {} } = call;
    const last = seen.at(-1);
    if (call.error) flags.add("error");
    if (changed && tool === "read_drawing_json" && !input.find) flags.add("reread");
    if (changed && tool === "view_drawing_image") flags.add("picture");
    if (DRAWS.has(tool) && input.replace && seen.some((one) => one.tool === tool))
      flags.add("redraw");
    if (last && last.tool === tool && JSON.stringify(last.input) === JSON.stringify(input))
      flags.add("repeat");
    if (tool === "arrange_slides" && seen.some((one) => one.tool === tool)) flags.add("repeat");
    if (
      tool === "update_elements" &&
      (input.updates ?? []).some((update) => "width" in update || "height" in update)
    )
      flags.add("by-hand");
    if (tool === "arrange_slides" && input.order && seen.some((o) => o.tool === "update_slides"))
      flags.add("order-by-hand");
    if (tool === "read_drawing_json" && last?.tool === "list_tabs") flags.add("lookup");
    if (!READS.has(tool)) changed = true;
    seen.push(call);
  }
  return Object.keys(FLAGS).filter((flag) => flags.has(flag));
};

const textOf = (content) =>
  typeof content === "string"
    ? content
    : (content ?? [])
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");

// What the user typed, or null for a line the harness wrote (a tool's reply, a command's output).
const askOf = (row) => {
  if (row.type !== "user" || row.isMeta || row.isSidechain || row.toolUseResult !== undefined)
    return null;
  const content = row.message?.content;
  if (Array.isArray(content) && content.some((block) => block.type === "tool_result")) return null;
  const text = textOf(content).trim();
  return text && !text.startsWith("<") ? text : null;
};

// The requests of one session that used the app, from its transcript rows in order.
export const requestsOf = (rows) => {
  const requests = [];
  let open = null;
  const byId = new Map();
  for (const row of rows) {
    if (row.isSidechain || (row.type !== "user" && row.type !== "assistant")) continue;
    const ask = askOf(row);
    if (ask) {
      open = { ask, at: row.timestamp, until: row.timestamp, cwd: row.cwd, calls: [], turns: {} };
      requests.push(open);
      continue;
    }
    if (!open) continue;
    open.until = row.timestamp ?? open.until;
    const blocks = Array.isArray(row.message?.content) ? row.message.content : [];
    if (row.type === "assistant") {
      const usage = row.message.usage ?? {};
      for (const block of blocks) {
        const tool = block.type === "tool_use" && block.name.match(APP)?.[1];
        if (!tool || byId.has(block.id)) continue;
        const call = { tool, input: block.input ?? {}, at: row.timestamp, chars: 0 };
        byId.set(block.id, call);
        open.calls.push(call);
        // a turn is one reply of the model, however many calls it holds
        open.turns[row.message.id ?? row.uuid] = {
          read:
            (usage.input_tokens ?? 0) +
            (usage.cache_read_input_tokens ?? 0) +
            (usage.cache_creation_input_tokens ?? 0),
          written: usage.output_tokens ?? 0,
        };
      }
    } else {
      for (const block of blocks) {
        const call = block.type === "tool_result" && byId.get(block.tool_use_id);
        if (!call || call.done) continue;
        const content = Array.isArray(block.content) ? block.content : [];
        call.done = row.timestamp;
        call.chars = textOf(block.content).length;
        call.pictures = content.filter((one) => one.type === "image").length;
        call.error = block.is_error === true;
        call.reply = textOf(block.content);
      }
    }
  }
  const seconds = (from, to) => (from && to ? (Date.parse(to) - Date.parse(from)) / 1000 : 0);
  return requests
    .map((request, index) => ({ ...request, index }))
    .filter((request) => request.calls.length)
    .map(({ turns, ...request }) => ({
      ...request,
      turns: Object.keys(turns).length,
      tokensRead: Object.values(turns).reduce((sum, turn) => sum + turn.read, 0),
      tokensWritten: Object.values(turns).reduce((sum, turn) => sum + turn.written, 0),
      seconds: Math.round(seconds(request.at, request.until)),
      toolSeconds:
        Math.round(request.calls.reduce((sum, call) => sum + seconds(call.at, call.done), 0) * 10) /
        10,
      chars: request.calls.reduce((sum, call) => sum + call.chars, 0),
      chain: request.calls.map((call) => call.tool).join(" → "),
      flags: flagsOf(request.calls),
    }));
};

const parse = (file) =>
  fs
    .readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => line.includes('"user"') || line.includes('"assistant"'))
    .flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });

// Agents this repo starts to test itself (npm run try, npm run profile) work in a temporary
// folder. They are not the user's sessions.
const isTest = (cwd = "") =>
  cwd.includes("/xtry/") ||
  [os.tmpdir(), "/private/tmp", "/private/var", "/tmp"].some((dir) => cwd.startsWith(dir));

export const collect = ({ root, since, tests = false }) => {
  const files = fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .flatMap((entry) =>
      fs
        .readdirSync(path.join(root, entry.name))
        .filter((name) => name.endsWith(".jsonl"))
        .map((name) => path.join(root, entry.name, name)),
    )
    .filter((file) => fs.statSync(file).mtimeMs >= since)
    .sort();
  return files
    .flatMap((file) => {
      // cheap check before a transcript of many megabytes is parsed
      if (!fs.readFileSync(file, "utf8").includes("mcp__excalidraw-mac__")) return [];
      const session = path.basename(file, ".jsonl");
      return requestsOf(parse(file)).map((request) => ({
        ...request,
        id: `${session.slice(0, 8)}:${request.index}`,
        file,
        project: path.basename(request.cwd ?? ""),
      }));
    })
    .filter((request) => Date.parse(request.at) >= since && (tests || !isTest(request.cwd)))
    .sort((a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id));
};

const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("\n", " ");
const brief = (text, length) => (text.length > length ? `${text.slice(0, length - 1)}…` : text);

export const report = (requests, { since }) => {
  const lines = [];
  const calls = requests.flatMap((request) => request.calls);
  const total = (key) => requests.reduce((sum, request) => sum + request[key], 0);
  lines.push(`# Sessions since ${new Date(since).toISOString().slice(0, 16)}Z`, "");
  if (requests.length === 0) return [...lines, "No request used the app.", ""].join("\n");
  lines.push(
    `${requests.length} requests, ${calls.length} calls ` +
      `(${(calls.length / requests.length).toFixed(1)} a request), ${total("turns")} turns, ` +
      `${total("tokensRead")} tokens read, ${total("chars")} characters of replies.`,
    "",
    "## Detours",
    "",
    "| Flag | Requests | What it means |",
    "| --- | --- | --- |",
  );
  for (const [flag, meaning] of Object.entries(FLAGS)) {
    const hit = requests.filter((request) => request.flags.includes(flag));
    if (hit.length) lines.push(`| ${flag} | ${hit.map((one) => one.id).join(", ")} | ${meaning} |`);
  }
  lines.push(
    "",
    "## Tools",
    "",
    "| Tool | Calls | Errors | Reply, chars on average |",
    "| --- | --- | --- | --- |",
  );
  const tools = Map.groupBy(calls, (call) => call.tool);
  for (const [tool, made] of [...tools].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  )) {
    const chars = made.reduce((sum, call) => sum + call.chars, 0);
    lines.push(
      `| ${tool} | ${made.length} | ${made.filter((call) => call.error).length} | ` +
        `${Math.round(chars / made.length)} |`,
    );
  }
  lines.push(
    "",
    "## Requests",
    "",
    "| Id | When | Project | Calls | Turns | Seconds | Flags | Chain | Asked |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  );
  for (const request of requests) {
    lines.push(
      `| ${request.id} | ${request.at.slice(0, 16)} | ${cell(request.project)} | ` +
        `${request.calls.length} | ${request.turns} | ${request.seconds} | ` +
        `${request.flags.join(", ")} | ${request.chain} | ${cell(brief(request.ask, 90))} |`,
    );
  }
  return [...lines, ""].join("\n");
};

// One request in full: what was asked, and each call with what it sent and what came back.
export const show = (request) =>
  [
    `# ${request.id}  ${request.at}  ${request.project}`,
    `file: ${request.file}`,
    `flags: ${request.flags.join(", ") || "none"}`,
    "",
    request.ask,
    "",
    ...request.calls.flatMap((call, i) => [
      `${i + 1}. ${call.tool} ${JSON.stringify(call.input)}`,
      `   ${call.error ? "ERROR " : ""}${call.chars} chars` +
        `${call.pictures ? `, ${call.pictures} picture(s)` : ""}: ${brief(call.reply ?? "(no reply recorded)", 700)}`,
    ]),
    "",
  ].join("\n");
