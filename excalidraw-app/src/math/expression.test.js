import { describe, expect, it } from "vitest";
import { compileExpression } from "./expression.js";
import { cases } from "../../../test/cases.js";

const at = (source, x) => compileExpression(source)(x);

describe("compileExpression", () => {
  cases([
    ["x^2 + 1", 3, 10],
    ["2x + 1", 3, 7],
    ["-x^2", 3, -9],
    ["2^3^2", 0, 512],
    ["x**2", 4, 16],
    ["(x+1)(x-1)", 3, 8],
    ["3sin(pi/2)", 0, 3],
    ["sqrt(16) + abs(-2)", 0, 6],
    ["ln(e)", 0, 1],
    ["log(1000)", 0, 3],
    ["exp(0) * cos(0)", 0, 1],
    ["|x - 5|", 2, 3],
    ["max(x, 2) - min(1, x)", 0, 2],
    ["x / 0", 1, Infinity],
    ["1/x", 0.5, 2],
    ["2 pi x", 1, 2 * Math.PI],
  ])("%s at x=%s is %s", (source, x, expected) => {
    expect(at(source, x)).toBeCloseTo(expected, 10);
  });

  it("accepts y = and f(x) = in front", () => {
    expect(at("y = 2x", 2)).toBe(4);
    expect(at("f(x) = x + 1", 2)).toBe(3);
  });

  it("gives NaN outside a function's domain", () => {
    expect(at("sqrt(x)", -1)).toBeNaN();
  });

  cases([
    ["", /empty/i],
    ["x +", /end/i],
    ["2 * (x + 1", /\)/],
    ["foo(x)", /foo/],
    ["y", /y/],
    ["alert(1)", /alert/],
    ["x; process", /;/],
    ["sin", /\(/],
  ])("explains %j", (source, message) => {
    expect(() => compileExpression(source)).toThrow(message);
  });
});
