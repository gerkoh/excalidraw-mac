/* eslint-disable -- work in progress: see scripts/profile/README.md */
// node size.cjs <repo>: characters (and ~tokens) of each tool definition and the instructions
const repo = process.argv[2];
const z = require("/home/user/excalidraw-mac/node_modules/zod/v4");
const { TOOLS } = require(repo + "/mcp/tools.cjs");
let tot = 0;
const per = {};
for (const t of TOOLS) {
  const n = t.description.length + JSON.stringify(z.toJSONSchema(t.inputSchema.strict())).length;
  per[t.name] = n;
  tot += n;
}
const src = require("fs").readFileSync(repo + "/mcp/server.cjs", "utf8");
const m = src.match(/instructions:\s*([\s\S]*?),\n    \},/);
const instr = eval(m[1]).length;
if (process.argv[3]) console.log(JSON.stringify(per));
console.log(
  `tools ${tot} chars ~${Math.round(tot / 4)} tok | instructions ${instr} chars ~${Math.round(instr / 4)} tok`,
);
