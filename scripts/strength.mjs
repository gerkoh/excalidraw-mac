// Reads Stryker's report (npm run test:strength) and says how strong the tests are:
//   caught    the share of small breaks ("mutants") some test notices
//   gaps      the breaks no test notices, by line: what a new test should aim at
//   tests     which tests are the only one to catch something (essential), which catch only
//             what others also catch (redundant), and which catch nothing
//
// A test is judged only on the files that were mutated: one that catches nothing here may
// be testing something else. Deterministic for a commit and a set of mutants.
//
//   node scripts/strength.mjs [report.json] [--gaps 20] [--tests] [--json]
import fs from "node:fs";

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const at = args.indexOf(`--${name}`);
  return at === -1 ? fallback : (args[at + 1] ?? true);
};
const reportPath =
  args.find((arg) => !arg.startsWith("--") && arg.endsWith(".json")) ??
  "reports/strength/mutation.json";
const report = JSON.parse(fs.readFileSync(reportPath, "utf8"));

// every test in the report, by its id
const tests = new Map();
for (const [file, { tests: list }] of Object.entries(report.testFiles ?? {})) {
  for (const test of list) tests.set(test.id, { ...test, file });
}

export const analyse = (files) => {
  const out = { files: [], tests: new Map(), mutants: 0 };
  const kills = new Map(); // test id -> Set of mutant keys
  const reaches = new Map(); // test id -> how many mutants it runs
  const killers = new Map(); // mutant key -> [test ids]
  for (const [file, { mutants, source }] of Object.entries(files)) {
    const lines = source?.split("\n") ?? [];
    const count = (status) => mutants.filter((mutant) => mutant.status === status).length;
    const gaps = [];
    for (const mutant of mutants) {
      const key = `${file}#${mutant.id}`;
      for (const id of mutant.coveredBy ?? []) reaches.set(id, (reaches.get(id) ?? 0) + 1);
      if (mutant.status === "Killed") {
        killers.set(key, mutant.killedBy ?? []);
        for (const id of mutant.killedBy ?? []) {
          if (!kills.has(id)) kills.set(id, new Set());
          kills.get(id).add(key);
        }
      } else if (mutant.status === "Survived" || mutant.status === "NoCoverage") {
        const { line } = mutant.location.start;
        gaps.push({
          line,
          what: mutant.mutatorName,
          to: (mutant.replacement ?? "").replace(/\s+/g, " ").slice(0, 50),
          code: (lines[line - 1] ?? "").trim().slice(0, 70),
          reached: mutant.status === "Survived",
        });
      }
    }
    const killed = count("Killed");
    const timeout = count("Timeout");
    // a break that hangs the code is noticed, but by no assertion: counted apart
    const judged = killed + timeout + count("Survived") + count("NoCoverage");
    out.files.push({
      file,
      mutants: judged,
      killed,
      timeout,
      survived: count("Survived"),
      unreached: count("NoCoverage"),
      caught: judged ? Math.round((killed / judged) * 1000) / 10 : 100,
      gaps: gaps.sort((a, b) => a.line - b.line),
    });
    out.mutants += judged;
  }
  // what must stay: a test that is the only one to catch something
  const essential = new Set();
  for (const ids of killers.values()) if (ids.length === 1) essential.add(ids[0]);
  // then the fewest further tests that catch what is left (greedy set cover)
  const covered = new Set();
  for (const id of essential) for (const key of kills.get(id)) covered.add(key);
  const kept = new Set(essential);
  for (;;) {
    let best = null;
    let most = 0;
    for (const [id, set] of kills) {
      if (kept.has(id)) continue;
      let fresh = 0;
      for (const key of set) if (!covered.has(key)) fresh += 1;
      if (fresh > most) [best, most] = [id, fresh];
    }
    if (!best) break;
    kept.add(best);
    for (const key of kills.get(best)) covered.add(key);
  }
  for (const id of new Set([...reaches.keys(), ...kills.keys()])) {
    const test = tests.get(id) ?? { name: id, file: "?" };
    const caught = kills.get(id)?.size ?? 0;
    out.tests.set(id, {
      ...test,
      reaches: reaches.get(id) ?? 0,
      catches: caught,
      verdict: essential.has(id)
        ? "essential"
        : kept.has(id)
          ? "kept"
          : caught > 0
            ? "redundant"
            : "catches nothing",
    });
  }
  return out;
};

const main = () => {
  const result = analyse(report.files);
  if (flag("json")) {
    console.log(JSON.stringify({ ...result, tests: [...result.tests.values()] }, null, 2));
    return;
  }
  for (const file of result.files) {
    console.log(
      `${file.file}\n  ${file.caught}% of ${file.mutants} breaks caught by an assertion ` +
        `(${file.killed}); ${file.timeout} only hang; ${file.survived} reached and missed; ` +
        `${file.unreached} never run`,
    );
  }
  const byFile = Map.groupBy([...result.tests.values()], (test) => test.file);
  console.log("\ntests, judged on the files above:");
  for (const [file, list] of byFile) {
    const tally = (verdict) => list.filter((test) => test.verdict === verdict).length;
    console.log(
      `  ${file}: ${list.length} reach them; ${tally("essential")} essential, ` +
        `${tally("kept")} more needed, ${tally("redundant")} redundant, ` +
        `${tally("catches nothing")} catch nothing`,
    );
  }
  if (flag("tests")) {
    for (const test of [...result.tests.values()].sort((a, b) => a.catches - b.catches)) {
      if (test.verdict === "essential" || test.verdict === "kept") continue;
      console.log(
        `    ${test.verdict.padEnd(16)} ${String(test.catches).padStart(4)}  ${test.file.split("/").pop()} > ${test.name.slice(0, 90)}`,
      );
    }
  }
  const show = Number(flag("gaps", 0));
  if (show) {
    for (const file of result.files) {
      console.log(`\ngaps in ${file.file} (${file.gaps.length}), first ${show}:`);
      for (const gap of file.gaps.slice(0, show)) {
        console.log(
          `  line ${String(gap.line).padStart(4)}  ${gap.what.padEnd(22)} -> ${gap.to.padEnd(28)} | ${gap.code}`,
        );
      }
    }
  }
};

if (import.meta.url === `file://${process.argv[1]}`) main();
