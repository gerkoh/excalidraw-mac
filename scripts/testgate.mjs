// Is each new test worth having? Run before finishing a change that adds tests.
//
//   npm run test:gate                 the quick check (seconds)
//   npm run test:gate -- --strength   also the slow one (minutes a file), for what is left
//   npm run test:gate -- --base main  what to compare with (default: where this branch left main)
//
// A new test is worth having when it would notice something going wrong:
//
// 1. It fails on the code as it was. The new tests are run against the old code (a copy of
//    the repository at the base, with only the changed test files brought over). A test that
//    fails there tests the change. So does one whose file can't even load there.
// 2. Or it catches a break nothing else catches. A test that passes on the old code may still
//    be a good one, for behaviour that was there and untested. That is settled by
//    `--strength`: the source beside the test is broken in small ways (npm run test:strength),
//    and the test has to be the only one, or one of the fewest, to notice some break.
//
// What it can't see: a row added to a table of cases (the test's name changes, its cases are
// run as one), and tests whose source isn't the file beside them.
//
// Exit 0 when every new test is proven; 1 when one is shown to add nothing, or (without
// --strength) when some are still unproven.
import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { analyse } from "./strength.mjs";
import { isSource, sourceOf } from "./strengthFiles.mjs";

const TEST = /\.test\.(js|jsx)$/;
// what a test needs beside itself: helpers for tests, wherever they are kept
const SUPPORT = /(^|\/)test\//;

// "reads a row with … (12 cases)" is the same test as "… (13 cases)" with a row added
export const sameTest = (name) =>
  name.replace(/ \(\d+ cases\)$/, "").replace(/ \(a rule, \d+ inputs\)$/, "");

// Which of the tests there are now are new, given the names there were.
//   now: [{ file, name }]   before: [{ file, name }]
export const newTests = (now, before) => {
  const were = new Set(before.map((test) => `${test.file}\n${sameTest(test.name)}`));
  return now.filter((test) => !were.has(`${test.file}\n${sameTest(test.name)}`));
};

// What the run against the old code says about each new test.
//   ran: Map of "file\nname" -> "passed" | "failed", and the files that could not load
export const judge = (fresh, ran, broken = new Set()) =>
  fresh.map((test) => {
    const result = ran.get(`${test.file}\n${test.name}`);
    if (broken.has(test.file) || result === "failed") {
      return { ...test, verdict: "tests the change" };
    }
    return { ...test, verdict: "unproven" };
  });

// With a strength report for the source beside the test: does it catch what nothing else does?
export const settle = (judged, strength) =>
  judged.map((test) => {
    if (test.verdict !== "unproven") return test;
    const found = strength.tests.find(
      (each) => each.file === test.file && sameTest(each.name) === sameTest(test.name),
    );
    if (!found) return test;
    const worth = found.verdict === "essential" || found.verdict === "needed";
    return {
      ...test,
      verdict: worth ? "catches something new" : "adds nothing",
      detail: `${found.verdict}: catches ${found.catches} of the ${found.reaches} breaks it reaches`,
    };
  });

const git = (args, options = {}) =>
  execFileSync("git", args, { encoding: "utf8", ...options })
    .split("\n")
    .filter(Boolean);
const vitest = (cwd, args) =>
  spawnSync("npx", ["vitest", ...args], { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });

// Runs these test files and says how each test ended: Map of "file\nname" -> "passed" |
// "failed", and the files that could not even load. (Running is how the tests are found: a
// listing misses the ones a helper makes, such as a table of cases.)
const run = (cwd, files) => {
  const ran = new Map();
  const broken = new Set(files);
  if (files.length === 0) return { ran, broken };
  const out = path.join(os.tmpdir(), `testgate-${process.pid}-${Date.now()}.json`);
  vitest(cwd, ["run", ...files, "--reporter=json", `--outputFile=${out}`]);
  if (!fs.existsSync(out)) return { ran, broken };
  const report = JSON.parse(fs.readFileSync(out, "utf8"));
  fs.rmSync(out);
  const root = fs.realpathSync(cwd);
  for (const result of report.testResults) {
    const file = path.relative(root, fs.realpathSync(result.name));
    // a file that loaded has results; one that threw on the way in has none
    if (result.assertionResults.length) broken.delete(file);
    for (const test of result.assertionResults) {
      ran.set(`${file}\n${[...test.ancestorTitles, test.title].join(" > ")}`, test.status);
    }
  }
  return { ran, broken };
};
const named = ({ ran }) =>
  [...ran.keys()].map((key) => {
    const [file, name] = key.split("\n");
    return { file, name };
  });

const main = () => {
  const args = process.argv.slice(2);
  const option = (name) => {
    const at = args.indexOf(`--${name}`);
    return at === -1 ? undefined : args[at + 1];
  };
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const base = git(["merge-base", option("base") ?? "main", "HEAD"], { cwd: repo })[0];
  // what differs from the base: committed, changed and not yet tracked
  const changed = [
    ...new Set([
      ...git(["diff", "--name-only", base], { cwd: repo }),
      ...git(["ls-files", "--others", "--exclude-standard"], { cwd: repo }),
    ]),
  ].filter((file) => fs.existsSync(path.join(repo, file)));
  const testFiles = changed.filter((file) => TEST.test(file));
  if (testFiles.length === 0) {
    console.log("No test file changed: nothing to judge.");
    return 0;
  }

  // the old code, with the tests as they are now
  const old = fs.mkdtempSync(path.join(os.tmpdir(), "testgate-"));
  let judged;
  try {
    git(["worktree", "add", "--detach", old, base], { cwd: repo, stdio: "pipe" });
    fs.symlinkSync(path.join(repo, "node_modules"), path.join(old, "node_modules"));
    const before = named(
      run(
        old,
        testFiles.filter((file) => fs.existsSync(path.join(old, file))),
      ),
    );
    const current = run(repo, testFiles);
    const failing = [...current.ran].filter(([, status]) => status === "failed");
    if (failing.length || current.broken.size) {
      console.log("The tests don't pass as they are: fix that first (npm test).");
      return 1;
    }
    const fresh = newTests(named(current), before);
    if (fresh.length === 0) {
      console.log(`${testFiles.length} test file(s) changed, no new test in them.`);
      return 0;
    }
    for (const file of changed.filter((each) => TEST.test(each) || SUPPORT.test(each))) {
      fs.mkdirSync(path.dirname(path.join(old, file)), { recursive: true });
      fs.copyFileSync(path.join(repo, file), path.join(old, file));
    }
    const { ran, broken } = run(old, testFiles);
    judged = judge(fresh, ran, broken);
  } finally {
    spawnSync("git", ["worktree", "remove", "--force", old], { cwd: repo });
    fs.rmSync(old, { recursive: true, force: true });
  }

  let gaps = [];
  const unproven = () => judged.filter((test) => test.verdict === "unproven");
  if (args.includes("--strength") && unproven().length) {
    const sources = [...new Set(unproven().map((test) => sourceOf(path.join(repo, test.file))))]
      .filter(Boolean)
      .map((file) => path.relative(repo, file))
      .filter(isSource);
    if (sources.length) {
      const report = path.join("reports", "strength", "gate.json");
      console.log(`Breaking ${sources.join(", ")} to see what the unproven tests catch (minutes)…`);
      spawnSync("npx", ["stryker", "run"], {
        cwd: repo,
        stdio: ["ignore", "ignore", "inherit"],
        env: { ...process.env, STRENGTH_FILES: sources.join(","), STRENGTH_REPORT: report },
      });
      if (fs.existsSync(path.join(repo, report))) {
        const strength = analyse(JSON.parse(fs.readFileSync(path.join(repo, report), "utf8")));
        judged = settle(judged, strength);
        gaps = strength.files.flatMap((file) =>
          file.gaps.map((gap) => ({ file: file.file, ...gap })),
        );
      }
    }
  }

  const mark = {
    "tests the change": "ok ",
    "catches something new": "ok ",
    unproven: " ? ",
    "adds nothing": "NO ",
  };
  for (const test of judged) {
    console.log(`${mark[test.verdict]} ${test.verdict.padEnd(22)} ${test.file} > ${test.name}`);
    if (test.detail) console.log(`      ${test.detail}`);
  }
  const nothing = judged.filter((test) => test.verdict === "adds nothing");
  if (nothing.length) {
    console.log(
      `\n${nothing.length} new test(s) catch nothing that other tests don't. Aim at one of these instead:`,
    );
    // the breaks nothing catches in the source beside those tests
    const beside = new Set(
      nothing
        .map((test) => sourceOf(path.join(repo, test.file)))
        .filter(Boolean)
        .map((file) => path.relative(repo, file)),
    );
    for (const gap of gaps.filter((each) => beside.has(each.file)).slice(0, 15)) {
      console.log(`  ${gap.file}:${gap.line}  ${gap.what} -> ${gap.to}  | ${gap.code}`);
    }
    return 1;
  }
  if (unproven().length) {
    console.log(
      `\n${unproven().length} new test(s) pass on the old code, so they don't test this change. They may still ` +
        "catch something nothing else does: npm run test:gate -- --strength settles it.",
    );
    return 1;
  }
  console.log("\nEvery new test is worth having.");
  return 0;
};

if (process.argv[1] === fileURLToPath(import.meta.url)) process.exit(main());
