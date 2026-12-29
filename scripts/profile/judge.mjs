// What a run is scored on: the tools it should and should not have called, how many calls a
// good run needs, errors it got, and for some requests one detail of a call (prompts.mjs).
import fs from "node:fs";
import path from "node:path";
import { PROMPTS } from "./prompts.mjs";

// refusals the harness causes itself (a tool the agent was not allowed), not the tools' fault
const NOT_ALLOWED = /approval|be checked before|granted it yet/;

const CHECKS = {
  continues: (any) => any("draw_diagram", (input) => input.continues),
  file: (any) => any("insert_table", (input) => input.file?.path && input.file?.where?.length),
  imgdesc: (any) => any("insert_image", (input) => input.description && input.source),
  replace: (any, calls) => calls.some((call) => call.input?.replace),
  after: (any) => any("draw_diagram", (input) => input.after !== undefined),
  find: (any) => any("read_drawing_json", (input) => input.find),
  linkTo: (any) => any("update_elements", (input) => input.updates?.some((u) => u.linkTo)),
  children: (any) =>
    any("add_elements", (input) =>
      input.elements?.some((e) => e.type === "frame" && e.children?.length),
    ),
  elbowed: (any) =>
    any("add_elements", (input) => input.elements?.some((e) => e.elbowed && e.from && e.to)),
  draw: (any) => any("add_elements", (input) => input.elements?.some((e) => e.type === "draw")),
};

// What is wrong with a recorded run, as short notes; none means it was done in the fewest calls.
export const judge = (prompt, record) => {
  const names = record.calls.map((call) => call.tool);
  const issues = [];
  for (const tool of prompt.want) if (!names.includes(tool)) issues.push(`no ${tool}`);
  for (const tool of prompt.not) if (names.includes(tool)) issues.push(`used ${tool}`);
  const count = names.filter((tool) => tool !== "list_tabs").length;
  if (count > prompt.max) issues.push(`${count} calls > ${prompt.max}`);
  const errors = record.errors.filter((error) => !NOT_ALLOWED.test(error));
  if (errors.length) issues.push(`${errors.length} err`);
  const any = (tool, test) =>
    record.calls.some((call) => call.tool === tool && test(call.input ?? {}));
  if (prompt.check && !CHECKS[prompt.check](any, record.calls)) issues.push(`!${prompt.check}`);
  return issues;
};

// One line for everything recorded under a label, scored with the rules as they are now.
export const scoreLabel = (resultsDir, label) => {
  const total = { n: 0, clean: 0, app: 0, all: 0, turns: 0, tokIn: 0, tokOut: 0, never: 0 };
  for (const prompt of PROMPTS) {
    const file = path.join(resultsDir, label, `${prompt.id}.json`);
    if (!fs.existsSync(file)) continue;
    const record = JSON.parse(fs.readFileSync(file, "utf8"));
    const app = record.calls.filter((call) => !call.other).length;
    total.n += 1;
    total.all += record.calls.length;
    total.app += app;
    total.turns += record.turns ?? 0;
    total.tokIn += record.tokIn ?? 0;
    total.tokOut += record.tokOut ?? 0;
    if (app === 0) total.never += 1;
    if (judge(prompt, record).length === 0) total.clean += 1;
  }
  return (
    `${label.padEnd(13)} n=${total.n} clean=${total.clean} appCalls=${total.app} ` +
    `allCalls=${total.all} turns=${total.turns} tokIn=${(total.tokIn / 1e6).toFixed(2)}M ` +
    `tokOut=${total.tokOut} neverReachedApp=${total.never}`
  );
};
