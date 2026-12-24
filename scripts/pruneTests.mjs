// Takes out tests that catch nothing the tests kept don't also catch, as measured across
// every source file (scripts/strength.mjs reading the Strength workflow's reports).
//
//   node scripts/pruneTests.mjs <reports...> [--keep kept.json] [--dry]
//
// A test goes only when its verdict is "redundant" with every report read together. Tests
// that catch nothing are left: they mostly check that something does NOT happen, which the
// breaks can't show. A test this can't find in its file by name (a name built at run time)
// is left too. `--keep` names tests to leave whatever their verdict ([{ file, name }]).
//
// What it leaves behind is tidied: a describe with no test left in it goes, and so do
// helpers and imports nothing uses any more (as ESLint reports them).
//
// This only removes. Prove the result by measuring again: every file must have as many
// breaks caught as before (see the before and after tables in the commit that used it).
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "@babel/parser";
import { analyse } from "./strength.mjs";
import { sameTest } from "./testgate.mjs";

const parsed = (code) =>
  parse(code, { sourceType: "module", plugins: ["jsx"], errorRecovery: false, ranges: false });

// every node under a node, with its parent chain
const walk = (node, visit, parents = []) => {
  if (!node || typeof node.type !== "string") return;
  visit(node, parents);
  for (const key of Object.keys(node)) {
    if (key === "loc" || key === "leadingComments" || key === "trailingComments") continue;
    const value = node[key];
    if (Array.isArray(value)) value.forEach((child) => walk(child, visit, [...parents, node]));
    else if (value && typeof value.type === "string") walk(value, visit, [...parents, node]);
  }
};

const text = (node) => {
  if (node?.type === "StringLiteral") return node.value;
  if (node?.type === "TemplateLiteral" && node.expressions.length === 0)
    return node.quasis[0].value.cooked;
  return null;
};
// as test/cases.js names its test: a placeholder for a row's value becomes …
const tableName = (name) => name.replace(/%[sdjo]|\$[\w.]+/g, "…");

// The tests written in a file: [{ name (with the describes around it), statement }].
//   it("…") and test("…"), cases(table)("…") and rule("…") (test/cases.js, test/rules.js)
export const testsIn = (ast) => {
  const found = [];
  const describes = [];
  walk(ast.program, (node, parents) => {
    if (node.type !== "CallExpression") return;
    const statement = parents.at(-1);
    if (statement?.type !== "ExpressionStatement") return;
    const { callee } = node;
    const around = parents
      .filter((parent) => parent.type === "CallExpression" && parent.callee.name === "describe")
      .map((parent) => text(parent.arguments[0]));
    if (around.includes(null)) return;
    let own = null;
    if (callee.type === "Identifier" && (callee.name === "it" || callee.name === "test")) {
      own = text(node.arguments[0]);
    } else if (callee.type === "Identifier" && callee.name === "rule") {
      own = text(node.arguments[0]);
    } else if (
      callee.type === "CallExpression" &&
      callee.callee.type === "Identifier" &&
      callee.callee.name === "cases"
    ) {
      own = text(node.arguments[0]);
      if (own !== null) own = tableName(own);
    } else if (callee.type === "Identifier" && callee.name === "describe") {
      describes.push({ statement, node });
      return;
    }
    if (own === null) return;
    found.push({ name: [...around, own].join(" > "), statement });
  });
  return { tests: found, describes };
};

// The code without these statements: each goes with the comment lines right above it and
// its own line break.
const without = (code, statements) => {
  let out = code;
  for (const statement of [...statements].sort((a, b) => b.start - a.start)) {
    let from = statement.leadingComments?.length
      ? statement.leadingComments[0].start
      : statement.start;
    // back to the start of the line, when only spaces come before it
    const lineStart = out.lastIndexOf("\n", from - 1) + 1;
    if (out.slice(lineStart, from).trim() === "") from = lineStart;
    let to = statement.end;
    if (out[to] === "\n") to += 1;
    out = out.slice(0, from) + out.slice(to);
  }
  return out.replace(/\n{3,}/g, "\n\n").replace(/\{\n\n/g, "{\n");
};

// Removes the named tests from a file's code. Gives the new code and what was not found.
export const pruneCode = (code, names) => {
  const wanted = new Set(names.map(sameTest));
  const { tests } = testsIn(parsed(code));
  const going = tests.filter((test) => wanted.has(sameTest(test.name)));
  const found = new Set(going.map((test) => sameTest(test.name)));
  let out = without(
    code,
    going.map((test) => test.statement),
  );
  // a describe with no test left in it has nothing to describe
  for (;;) {
    const ast = parsed(out);
    const { tests: left, describes } = testsIn(ast);
    const empty = describes.filter(
      ({ node }) =>
        !left.some((test) => test.statement.start >= node.start && test.statement.end <= node.end),
    );
    // the outermost empty ones: what is inside them goes with them
    const outer = empty.filter(
      ({ node }) =>
        !empty.some(
          (other) =>
            other.node !== node && other.node.start <= node.start && other.node.end >= node.end,
        ),
    );
    if (outer.length === 0) break;
    out = without(
      out,
      outer.map(({ statement }) => statement),
    );
  }
  return {
    code: out,
    removed: going.length,
    missing: [...wanted].filter((name) => !found.has(name)),
  };
};

// Takes out what ESLint says nothing uses any more: an import, a name in a list of names, a
// const or function declared for the tests that went. Gives the new code, or null when
// there is nothing it knows how to take out.
export const dropUnused = (code, unused) => {
  const ast = parsed(code);
  const at = (node) =>
    unused.some(
      (each) => each.line === node.loc.start.line && each.column === node.loc.start.column + 1,
    );
  const edits = []; // [from, to]
  const whole = [];
  walk(ast.program, (node, parents) => {
    const parent = parents.at(-1);
    if (node.type === "ImportDeclaration") {
      const gone = node.specifiers.filter((specifier) => at(specifier.local));
      if (gone.length === 0) return;
      if (gone.length === node.specifiers.length) whole.push(node);
      else for (const specifier of gone) edits.push(listItem(code, specifier));
    } else if (
      node.type === "VariableDeclarator" &&
      parent?.type === "VariableDeclaration" &&
      // a `let` is given its value somewhere else (a beforeEach): taking its declaration
      // away would leave that behind, so it is left for a person
      parent.kind === "const"
    ) {
      if (node.id.type === "Identifier" && at(node.id) && parent.declarations.length === 1) {
        whole.push(parent);
      } else if (node.id.type === "ObjectPattern") {
        const gone = node.id.properties.filter((property) => property.value && at(property.value));
        if (
          gone.length &&
          gone.length === node.id.properties.length &&
          parent.declarations.length === 1
        ) {
          whole.push(parent);
        } else for (const property of gone) edits.push(listItem(code, property));
      }
    } else if (node.type === "FunctionDeclaration" && node.id && at(node.id)) {
      whole.push(node);
    }
  });
  if (edits.length === 0 && whole.length === 0) return null;
  let out = code;
  const cuts = [
    ...edits,
    ...whole.map((node) => {
      const from = node.leadingComments?.length ? node.leadingComments[0].start : node.start;
      const lineStart = code.lastIndexOf("\n", from - 1) + 1;
      return [
        code.slice(lineStart, from).trim() === "" ? lineStart : from,
        code[node.end] === "\n" ? node.end + 1 : node.end,
      ];
    }),
  ].sort((a, b) => b[0] - a[0]);
  for (const [from, to] of cuts) out = out.slice(0, from) + out.slice(to);
  return out.replace(/\n{3,}/g, "\n\n");
};
// one name in a list of names, with the comma that goes with it
const listItem = (code, node) => {
  let to = node.end;
  const after = /^\s*,[ \t]*\n?/.exec(code.slice(to));
  if (after) return [lineStartIfBlank(code, node.start), to + after[0].length];
  let from = node.start;
  const before = /,\s*$/.exec(code.slice(0, from));
  if (before) from -= before[0].length;
  return [from, to];
};
const lineStartIfBlank = (code, from) => {
  const lineStart = code.lastIndexOf("\n", from - 1) + 1;
  return code.slice(lineStart, from).trim() === "" ? lineStart : from;
};

const unusedIn = (file) => {
  const run = spawnSync("npx", ["eslint", "--format", "json", file], {
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  try {
    return JSON.parse(run.stdout)[0].messages.filter(
      (message) => message.ruleId === "no-unused-vars",
    );
  } catch {
    return [];
  }
};

const main = () => {
  const args = process.argv.slice(2);
  const dry = args.includes("--dry");
  const keepAt = args.indexOf("--keep");
  const kept = keepAt === -1 ? [] : JSON.parse(fs.readFileSync(args[keepAt + 1], "utf8"));
  const pinned = new Set(kept.map((test) => `${test.file}\n${sameTest(test.name)}`));
  const reports = args.filter((arg, at) => arg.endsWith(".json") && at !== keepAt + 1);
  const result = analyse(reports.map((file) => JSON.parse(fs.readFileSync(file, "utf8"))));
  const going = result.tests.filter(
    (test) => test.verdict === "redundant" && !pinned.has(`${test.file}\n${sameTest(test.name)}`),
  );
  const byFile = Map.groupBy(going, (test) => test.file);
  let removed = 0;
  const notFound = [];
  const untidy = [];
  for (const [file, tests] of byFile) {
    if (!fs.existsSync(file)) continue;
    const pruned = pruneCode(
      fs.readFileSync(file, "utf8"),
      tests.map((test) => test.name),
    );
    removed += pruned.removed;
    notFound.push(...pruned.missing.map((name) => `${file} > ${name}`));
    if (dry || pruned.removed === 0) continue;
    fs.writeFileSync(file, pruned.code);
    for (let round = 0; round < 12; round += 1) {
      const unused = unusedIn(file);
      if (unused.length === 0) break;
      const next = dropUnused(fs.readFileSync(file, "utf8"), unused);
      if (next === null) {
        untidy.push(`${file}: ${unused.map((each) => each.message).join("; ")}`);
        break;
      }
      fs.writeFileSync(file, next);
    }
  }
  console.log(
    `${dry ? "Would remove" : "Removed"} ${removed} of ${going.length} redundant tests in ${byFile.size} files.`,
  );
  if (notFound.length)
    console.log(
      `Left, not found by name (${notFound.length}):\n  ${notFound.slice(0, 40).join("\n  ")}`,
    );
  if (untidy.length) console.log(`To tidy by hand:\n  ${untidy.join("\n  ")}`);
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
