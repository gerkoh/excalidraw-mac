import { describe, expect, it } from "vitest";
import { cases } from "../test/cases.js";
import { judge, newTests, sameTest, settle } from "./testgate.mjs";

const at = (file, name) => ({ file, name });
const key = (test) => `${test.file}\n${test.name}`;

describe("which tests are new", () => {
  cases([
    ["reads a row with … (12 cases)", "reads a row with …"],
    ["pages are the list (a rule, 200 inputs)", "pages are the list"],
    ["takes (3 cases) of it", "takes (3 cases) of it"],
    ["plain", "plain"],
  ])("%s is the test %s", (name, same) => {
    expect(sameTest(name)).toBe(same);
  });

  it("is one whose name wasn't there, in that file; a table that grew is the same test", () => {
    const before = [
      at("a.test.js", "adds"),
      at("a.test.js", "reads … (2 cases)"),
      at("b.test.js", "moves"),
    ];
    const now = [
      at("a.test.js", "adds"),
      at("a.test.js", "reads … (3 cases)"),
      at("a.test.js", "moves"),
      at("c.test.js", "adds"),
    ];
    expect(newTests(now, before)).toEqual([at("a.test.js", "moves"), at("c.test.js", "adds")]);
  });
});

describe("what the run on the old code says", () => {
  const fresh = [
    at("a.test.js", "fails there"),
    at("a.test.js", "passes there"),
    at("new.test.js", "any"),
  ];
  const ran = new Map([
    [key(fresh[0]), "failed"],
    [key(fresh[1]), "passed"],
  ]);

  it("a test that fails on the old code, or whose file can't load there, tests the change", () => {
    const verdicts = judge(fresh, ran, new Set(["new.test.js"])).map((test) => test.verdict);
    expect(verdicts).toEqual(["tests the change", "unproven", "tests the change"]);
  });

  it("an unproven test is settled by what it catches; the others are left as they were", () => {
    const judged = judge(fresh, ran, new Set(["new.test.js"]));
    const strength = (verdict) => ({
      tests: [
        { file: "a.test.js", name: "passes there", verdict, catches: 4, reaches: 9 },
        {
          file: "a.test.js",
          name: "fails there",
          verdict: "catches nothing",
          catches: 0,
          reaches: 2,
        },
      ],
    });
    const settled = (verdict) => settle(judged, strength(verdict)).map((test) => test.verdict);
    expect(settled("essential")).toEqual([
      "tests the change",
      "catches something new",
      "tests the change",
    ]);
    expect(settled("needed")[1]).toBe("catches something new");
    expect(settled("redundant")[1]).toBe("adds nothing");
    expect(settled("catches nothing")[1]).toBe("adds nothing");
    expect(settle(judged, strength("redundant"))[1].detail).toBe(
      "redundant: catches 4 of the 9 breaks it reaches",
    );
    // a test the report doesn't know stays unproven
    expect(settle(judged, { tests: [] })[1].verdict).toBe("unproven");
  });

  it("finds a table of cases in the report whatever its count says", () => {
    const judged = [{ ...at("a.test.js", "reads … (3 cases)"), verdict: "unproven" }];
    const report = {
      tests: [
        {
          file: "a.test.js",
          name: "reads … (3 cases)",
          verdict: "essential",
          catches: 1,
          reaches: 1,
        },
      ],
    };
    expect(settle(judged, report)[0].verdict).toBe("catches something new");
  });
});
