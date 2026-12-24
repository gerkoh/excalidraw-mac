// Reads Stryker's reports (npm run test:strength, or the Strength workflow) and says how
// strong the tests are:
//   caught    the share of small breaks ("mutants") that an assertion notices
//   gaps      the breaks no test notices, by line: what a new test should aim at
//   tests     which tests are the only one to catch something (essential), which catch only
//             what others also catch (redundant), and which catch nothing
//
// A test is judged only on the files that were mutated: one that looks redundant here may be
// testing something else, so trust a verdict only for a file's own tests. The same commit
// and the same mutants give the same answer every time.
//
//   node scripts/strength.mjs [report.json ...] [--gaps 20] [--tests] [--markdown] [--json]
// With no report named, every report in reports/strength/ is read.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPORTS = "reports/strength";

// One report, or several (each is one run, usually of one source file). With several, a test
// is judged on everything it catches in any of them: "redundant" then means that nowhere does
// it catch a break the kept tests miss.
export const analyse = (given) => {
  const reports = Array.isArray(given) ? given : [given];
  const out = { files: [], tests: [] };
  // a test is known by its file and name: its id is only its number within one run
  const named = new Map(); // "file\nname" -> { file, name }
  const kills = new Map(); // test -> Set of mutants it catches
  const reaches = new Map(); // test -> how many mutants it runs
  const killers = new Map(); // mutant -> the tests that catch it
  for (const report of reports) {
    const tests = new Map();
    for (const [file, { tests: list }] of Object.entries(report.testFiles ?? {})) {
      for (const test of list) {
        const key = `${file}\n${test.name}`;
        tests.set(test.id, key);
        named.set(key, { file, name: test.name });
      }
    }
    const who = (id) => {
      if (!tests.has(id)) named.set(id, { file: "?", name: id });
      return tests.get(id) ?? id;
    };
    for (const [file, { mutants, source }] of Object.entries(report.files ?? {})) {
      const lines = source?.split("\n") ?? [];
      const count = (status) => mutants.filter((mutant) => mutant.status === status).length;
      const gaps = [];
      for (const mutant of mutants) {
        const key = `${file}#${mutant.id}`;
        for (const id of mutant.coveredBy ?? [])
          reaches.set(who(id), (reaches.get(who(id)) ?? 0) + 1);
        if (mutant.status === "Killed") {
          const by = (mutant.killedBy ?? []).map(who);
          killers.set(key, by);
          for (const test of by) {
            if (!kills.has(test)) kills.set(test, new Set());
            kills.get(test).add(key);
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
      // a break that only hangs the code is noticed, but by no assertion: counted apart
      const timeout = count("Timeout");
      const survived = count("Survived");
      const unreached = count("NoCoverage");
      const judged = killed + timeout + survived + unreached;
      out.files.push({
        file,
        mutants: judged,
        killed,
        timeout,
        survived,
        unreached,
        caught: judged ? Math.round((killed / judged) * 1000) / 10 : null,
        gaps: gaps.sort((x, y) => x.line - y.line),
      });
    }
  }
  out.files.sort((x, y) => x.file.localeCompare(y.file));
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
  for (const key of new Set([...reaches.keys(), ...kills.keys()])) {
    const test = named.get(key);
    const caught = kills.get(key)?.size ?? 0;
    let verdict = "catches nothing";
    if (essential.has(key)) verdict = "essential";
    else if (kept.has(key)) verdict = "needed";
    else if (caught > 0) verdict = "redundant";
    out.tests.push({
      name: test.name,
      file: test.file,
      reaches: reaches.get(key) ?? 0,
      catches: caught,
      verdict,
    });
  }
  return out;
};

// the tests written for a source file: the test file beside it
const ownTests = (result, file) => {
  const stem = file.replace(/\.(js|jsx|mjs|cjs)$/, "");
  return result.tests.filter((test) => test.file.replace(/\.test\.(js|jsx)$/, "") === stem);
};
const tally = (list) => {
  const of = (verdict) => list.filter((test) => test.verdict === verdict).length;
  return `${list.length} tests: ${of("essential")} essential, ${of("needed")} more needed, ${of("redundant")} redundant, ${of("catches nothing")} catch nothing`;
};
const scoreLine = (file) =>
  file.caught === null
    ? "nothing to break"
    : `${file.caught}% of ${file.mutants} breaks caught by an assertion; ${file.survived} reached and missed; ${file.unreached} never run; ${file.timeout} only hang`;

export const asText = (result, { gaps = 0, tests = false } = {}) => {
  const out = [];
  for (const file of result.files) {
    out.push(file.file, `  ${scoreLine(file)}`);
    const own = ownTests(result, file.file);
    if (own.length) out.push(`  its own ${tally(own)}`);
    if (tests) {
      for (const test of own.filter(
        (each) => each.verdict === "redundant" || each.verdict === "catches nothing",
      )) {
        out.push(
          `    ${test.verdict.padEnd(16)} ${String(test.catches).padStart(4)}  ${test.name.slice(0, 100)}`,
        );
      }
    }
    if (gaps) {
      out.push(`  gaps (${file.gaps.length}), first ${Math.min(gaps, file.gaps.length)}:`);
      for (const gap of file.gaps.slice(0, gaps)) {
        out.push(
          `    line ${String(gap.line).padStart(4)}  ${gap.what.padEnd(22)} -> ${gap.to.padEnd(28)} | ${gap.code}`,
        );
      }
    }
  }
  return out.join("\n");
};

const cell = (text) => String(text).replaceAll("|", "\\|").replaceAll("`", "'");
export const asMarkdown = (result, { gaps = 0 } = {}) => {
  const out = ["| File | Caught | Missed | Never run | Its own tests |", "|---|---|---|---|---|"];
  for (const file of result.files) {
    const own = ownTests(result, file.file);
    const redundant = own.filter((test) => test.verdict === "redundant").length;
    out.push(
      `| \`${file.file}\` | ${file.caught === null ? "–" : `${file.caught}% of ${file.mutants}`} | ${file.survived} | ${file.unreached} | ${own.length ? `${own.length}, ${redundant} redundant` : "none beside it"} |`,
    );
  }
  if (gaps) {
    for (const file of result.files.filter((each) => each.gaps.length)) {
      out.push(
        "",
        `<details><summary>${file.gaps.length} gaps in <code>${file.file}</code> (first ${Math.min(gaps, file.gaps.length)})</summary>`,
        "",
        "| Line | Break | Code |",
        "|---|---|---|",
      );
      for (const gap of file.gaps.slice(0, gaps)) {
        out.push(
          `| ${gap.line} | ${cell(gap.what)} → \`${cell(gap.to)}\` | \`${cell(gap.code)}\` |`,
        );
      }
      out.push("", "</details>");
    }
  }
  return out.join("\n");
};

const main = () => {
  const args = process.argv.slice(2);
  const flag = (name, fallback) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? fallback : (args[at + 1] ?? true);
  };
  let reports = args.filter((arg) => arg.endsWith(".json"));
  if (reports.length === 0 && fs.existsSync(REPORTS)) {
    reports = fs
      .readdirSync(REPORTS, { recursive: true })
      .filter((name) => name.endsWith(".json") && !name.includes("incremental"))
      .map((name) => path.join(REPORTS, name));
  }
  if (reports.length === 0) {
    console.error(`No report to read: run npm run test:strength, or name a report.`);
    process.exit(1);
  }
  const result = analyse(reports.map((file) => JSON.parse(fs.readFileSync(file, "utf8"))));
  const gaps = Number(flag("gaps", 0)) || 0;
  if (args.includes("--json")) console.log(JSON.stringify(result, null, 2));
  else if (args.includes("--markdown")) console.log(asMarkdown(result, { gaps }));
  else console.log(asText(result, { gaps, tests: args.includes("--tests") }));
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
