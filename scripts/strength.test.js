import { describe, expect, it } from "vitest";
import { cases } from "../test/cases.js";
import { analyse, asMarkdown, asText, merge } from "./strength.mjs";
import { choose, isSource } from "./strengthFiles.mjs";

// a report as Stryker writes it, cut down: one source file, four mutants, four tests
const mutant = (id, line, status, killedBy = [], coveredBy = killedBy) => ({
  id,
  mutatorName: "EqualityOperator",
  replacement: "a <= b",
  status,
  killedBy,
  coveredBy,
  location: { start: { line, column: 1 }, end: { line, column: 9 } },
});
const report = {
  files: {
    "src/sum.js": {
      source: "line one\nif (a < b) {\nline three\nline four",
      mutants: [
        mutant("1", 1, "Killed", ["only"]),
        mutant("2", 2, "Killed", ["only", "echo"]),
        mutant("3", 2, "Survived", [], ["echo", "idle"]),
        mutant("4", 4, "NoCoverage"),
        mutant("5", 3, "Timeout", [], ["idle"]),
      ],
    },
  },
  testFiles: {
    "src/sum.test.js": {
      tests: [
        { id: "only", name: "adds" },
        { id: "echo", name: "adds again" },
        { id: "idle", name: "runs it" },
      ],
    },
  },
};

describe("reading a mutation report", () => {
  const result = analyse(report);

  it("counts what an assertion caught, and lists what nothing caught by line", () => {
    expect(result.files[0]).toMatchObject({
      file: "src/sum.js",
      mutants: 5,
      killed: 2,
      survived: 1,
      unreached: 1,
      timeout: 1,
      caught: 40,
    });
    expect(result.files[0].gaps).toEqual([
      { line: 2, what: "EqualityOperator", to: "a <= b", code: "if (a < b) {", reached: true },
      { line: 4, what: "EqualityOperator", to: "a <= b", code: "line four", reached: false },
    ]);
  });

  it("says which test is the only one to catch something, which only repeats, which catches nothing", () => {
    const verdicts = Object.fromEntries(result.tests.map((test) => [test.name, test.verdict]));
    expect(verdicts).toEqual({
      adds: "essential",
      "adds again": "redundant",
      "runs it": "catches nothing",
    });
  });

  it("keeps a second test when the first leaves something uncaught", () => {
    const two = JSON.parse(JSON.stringify(report));
    two.files["src/sum.js"].mutants = [
      mutant("1", 1, "Killed", ["a", "b"]),
      mutant("2", 2, "Killed", ["a", "b", "c"]),
      mutant("3", 3, "Killed", ["b", "c"]),
    ];
    two.testFiles["src/sum.test.js"].tests = ["a", "b", "c"].map((id) => ({ id, name: id }));
    const verdicts = Object.fromEntries(
      analyse(two).tests.map((test) => [test.name, test.verdict]),
    );
    // nothing is caught by one test alone, so the fewest that catch everything are kept: b does
    expect(verdicts).toEqual({ a: "redundant", b: "needed", c: "redundant" });
  });

  it("writes the same numbers as text and as a table, with a file's own tests beside it", () => {
    expect(asText(result, { gaps: 1, tests: true })).toBe(
      [
        "src/sum.js",
        "  40% of 5 breaks caught by an assertion; 1 reached and missed; 1 never run; 1 only hang",
        "  its own 3 tests: 1 essential, 0 more needed, 1 redundant, 1 catch nothing",
        "    redundant           1  adds again",
        "    catches nothing     0  runs it",
        "  gaps (2), first 1:",
        "    line    2  EqualityOperator       -> a <= b                       | if (a < b) {",
      ].join("\n"),
    );
    const table = asMarkdown(
      merge([result, analyse({ files: { "src/empty.js": { mutants: [] } } })]),
    );
    expect(table.split("\n").slice(2)).toEqual([
      "| `src/empty.js` | – | 0 | 0 | none beside it |",
      "| `src/sum.js` | 40% of 5 | 1 | 1 | 3, 1 redundant |",
    ]);
    expect(asMarkdown(result, { gaps: 5 })).toContain(
      "| 2 | EqualityOperator → `a <= b` | `if (a < b) {` |",
    );
  });
});

describe("choosing the files to measure", () => {
  cases([
    ["shared/tableRows.mjs", true],
    ["mcp/tools.cjs", true],
    ["electron/menu.js", true],
    ["excalidraw-app/src/components/TableDialog.jsx", true],
    ["main.js", true],
    ["shared/tableRows.test.js", false],
    ["excalidraw-app/src/test/setup.js", false],
    ["mcp/vite.config.mjs", false],
    ["scripts/smoke.mjs", false],
    ["README.md", false],
  ])("%s is source: %s", (file, expected) => {
    expect(isSource(file)).toBe(expected);
  });

  it("takes source files that exist, and the source beside a changed test, once each", () => {
    const there = new Set(["shared/tableRows.mjs", "electron/menu.js", "src/x.jsx"]);
    const chosen = choose(
      [
        "shared/tableRows.test.js",
        "shared/tableRows.mjs",
        "electron/menu.js",
        "electron/gone.js",
        "electron/orphan.test.js",
        "README.md",
      ],
      (file) => there.has(file),
    );
    expect(chosen).toEqual([
      { file: "electron/menu.js", slug: "electron_menu.js" },
      { file: "shared/tableRows.mjs", slug: "shared_tableRows.mjs" },
    ]);
  });
});
