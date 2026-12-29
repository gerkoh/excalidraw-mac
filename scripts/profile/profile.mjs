/* eslint-disable -- work in progress: see scripts/profile/README.md */
// node profile.mjs <label> <repo> <model> <search|upfront> [ids,comma] [parallel]
// Runs each prompt with a fresh headless agent against the stand-in app and records what it did.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { PROMPTS } from "./prompts.mjs";

const require = createRequire(import.meta.url);
const [label, repo, model, mode, only = "", par = "6"] = process.argv.slice(2);
const { callApp } = require("/home/user/excalidraw-mac/mcp/socketClient.cjs");
const D = "/tmp/xm";
const here = path.dirname(new URL(import.meta.url).pathname);
const out = path.join(here, "results", label);
fs.mkdirSync(out, { recursive: true });

const fixtures = (folder, id) => {
  fs.mkdirSync(folder, { recursive: true });
  if (id === "csv") {
    const plans = ["Pro", "Free", "Team", "Pro"];
    const rows = ["id,owner,plan,seats,status"];
    for (let i = 1; i <= 60; i += 1)
      rows.push(
        `u-${100 + i},Owner ${i},${plans[i % 4]},${(i * 7) % 50},${i % 9 === 0 ? "suspended" : "active"}`,
      );
    fs.writeFileSync(path.join(folder, "accounts.csv"), `${rows.join("\n")}\n`);
  }
  if (id === "image") fs.copyFileSync(path.join(here, "s3.png"), path.join(folder, "login.png"));
  if (id === "vidadd") {
    const mp4 = Buffer.alloc(64);
    mp4.writeUInt32BE(24, 0);
    mp4.write("ftypisom", 4, "latin1");
    fs.writeFileSync(path.join(folder, "demo.mp4"), mp4);
  }
};

const runOne = (prompt, slot) =>
  new Promise((resolve) => {
    const sock = path.join(D, `app-${slot}.sock`);
    const folder = path.join(D, "agents", `${label}-${prompt.id}`);
    fs.rmSync(folder, { recursive: true, force: true });
    fixtures(folder, prompt.id);
    const config = path.join(D, "agents", `${label}-${prompt.id}.mcp.json`);
    fs.writeFileSync(
      config,
      JSON.stringify({
        mcpServers: {
          "excalidraw-mac": {
            command: "node",
            args: [path.join(repo, "mcp/server.cjs")],
            env: { EXCALIDRAW_MAC_SOCKET: sock },
          },
        },
      }),
    );
    callApp(sock, "__seed", { scenario: prompt.scene }).then(() => {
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
          env: { ...process.env, ENABLE_TOOL_SEARCH: mode === "upfront" ? "false" : "true" },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let stdout = "";
      child.stdout.on("data", (d) => (stdout += d));
      const timer = setTimeout(() => child.kill("SIGKILL"), 8 * 60 * 1000);
      child.on("close", async (status) => {
        clearTimeout(timer);
        const rec = {
          id: prompt.id,
          ask: prompt.ask,
          calls: [],
          errors: [],
          searches: [],
          says: "",
          status,
        };
        for (const line of stdout.split("\n")) {
          let m;
          try {
            m = JSON.parse(line);
          } catch {
            continue;
          }
          for (const part of m.message?.content ?? []) {
            if (m.type === "assistant" && part.type === "tool_use") {
              if (part.name.startsWith("mcp__excalidraw-mac__"))
                rec.calls.push({
                  tool: part.name.replace("mcp__excalidraw-mac__", ""),
                  input: part.input,
                });
              else if (part.name === "ToolSearch")
                rec.searches.push(part.input?.query ?? JSON.stringify(part.input));
              else rec.calls.push({ tool: part.name, input: part.input, other: true });
            }
            if (m.type === "user" && part.type === "tool_result" && part.is_error)
              rec.errors.push(JSON.stringify(part.content).slice(0, 400));
          }
          if (m.type === "result") {
            rec.says = m.result;
            rec.cost = m.total_cost_usd;
            rec.turns = m.num_turns;
            rec.ms = m.duration_ms;
            const u = m.usage ?? {};
            rec.tokIn =
              (u.input_tokens ?? 0) +
              (u.cache_creation_input_tokens ?? 0) +
              (u.cache_read_input_tokens ?? 0);
            rec.tokOut = u.output_tokens ?? 0;
          }
        }
        try {
          rec.state = await callApp(sock, "__state", {});
        } catch (e) {
          rec.state = { error: e.message };
        }
        fs.writeFileSync(path.join(out, `${prompt.id}.json`), JSON.stringify(rec, null, 1));
        resolve(rec);
      });
    });
  });

const judge = (p, r) => {
  const names = r.calls.map((c) => c.tool);
  const mine = names.filter((n) => n !== "Read" || true);
  const issues = [];
  for (const w of p.want) if (!names.includes(w)) issues.push(`no ${w}`);
  for (const n of p.not) if (names.includes(n)) issues.push(`used ${n}`);
  const n = mine.filter((t) => t !== "list_tabs").length;
  if (n > p.max) issues.push(`${n} calls > ${p.max}`);
  const errs = r.errors.filter((e) => !/approval|be checked before|granted it yet/.test(e));
  if (errs.length) issues.push(`${errs.length} err`);
  const any = (tool, test) => r.calls.some((c) => c.tool === tool && test(c.input ?? {}));
  const checks = {
    continues: () => any("draw_diagram", (i) => i.continues),
    file: () => any("insert_table", (i) => i.file?.path && i.file?.where?.length),
    imgdesc: () => any("insert_image", (i) => i.description && i.source),
    replace: () => r.calls.some((c) => c.input?.replace),
    after: () => any("draw_diagram", (i) => i.after !== undefined),
    find: () => any("read_drawing_json", (i) => i.find),
    linkTo: () => any("update_elements", (i) => i.updates?.some((u) => u.linkTo)),
    children: () =>
      any("add_elements", (i) => i.elements?.some((e) => e.type === "frame" && e.children?.length)),
    elbowed: () => any("add_elements", (i) => i.elements?.some((e) => e.elbowed && e.from && e.to)),
    draw: () => any("add_elements", (i) => i.elements?.some((e) => e.type === "draw")),
  };
  if (p.check && !checks[p.check]()) issues.push(`!${p.check}`);
  return issues;
};

const ids = only ? only.split(",") : null;
const todo = PROMPTS.filter((p) => !ids || ids.includes(p.id));
const results = [];
let next = 0;
const worker = async (slot) => {
  while (next < todo.length) {
    const p = todo[next];
    next += 1;
    const r = await runOne(p, slot);
    const issues = judge(p, r);
    results.push({ p, r, issues });
    console.log(
      `${p.id.padEnd(8)} ${issues.length ? "✗" : "✓"} srch=${r.searches.length} turns=${r.turns} in=${r.tokIn} out=${r.tokOut} $${(r.cost ?? 0).toFixed(2)} | ${r.calls.map((c) => c.tool).join(" → ")}${issues.length ? `  [${issues.join("; ")}]` : ""}`,
    );
  }
};
await Promise.all(Array.from({ length: Number(par) }, (_, i) => worker(i)));
const sum = (f) => results.reduce((a, x) => a + (f(x) ?? 0), 0);
console.log(
  `\n${label}: ${results.filter((x) => !x.issues.length).length}/${results.length} clean | calls ${sum((x) => x.r.calls.length)} | searches ${sum((x) => x.r.searches.length)} | turns ${sum((x) => x.r.turns)} | tokIn ${sum((x) => x.r.tokIn)} | tokOut ${sum((x) => x.r.tokOut)} | $${sum((x) => x.r.cost).toFixed(2)}`,
);
