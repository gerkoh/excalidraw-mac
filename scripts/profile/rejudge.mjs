/* eslint-disable -- work in progress: see scripts/profile/README.md */
import fs from "node:fs";
import { PROMPTS } from "./prompts.mjs";
const src = fs.readFileSync("profile.mjs", "utf8");
const a = src.indexOf("const judge = (p, r) => {");
const b = src.indexOf("\nconst ids = only");
const judge = new Function(`${src.slice(a, b)}; return judge;`)();
for (const label of process.argv.slice(2)) {
  let clean = 0,
    n = 0,
    calls = 0,
    turns = 0,
    tok = 0,
    none = 0,
    mcp = 0,
    out = 0;
  for (const p of PROMPTS) {
    const f = `results/${label}/${p.id}.json`;
    if (!fs.existsSync(f)) continue;
    const r = JSON.parse(fs.readFileSync(f, "utf8"));
    n += 1;
    calls += r.calls.length;
    turns += r.turns ?? 0;
    tok += r.tokIn ?? 0;
    out += r.tokOut ?? 0;
    const m = r.calls.filter((c) => !c.other).length;
    mcp += m;
    if (m === 0) none += 1;
    if (judge(p, r).length === 0) clean += 1;
  }
  console.log(
    `${label.padEnd(13)} n=${n} clean=${clean} drawCalls=${mcp} allCalls=${calls} turns=${turns} tokIn=${(tok / 1e6).toFixed(2)}M tokOut=${out} neverReachedApp=${none}`,
  );
}
