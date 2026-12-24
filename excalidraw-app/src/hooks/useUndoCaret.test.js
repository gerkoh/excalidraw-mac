import { describe, expect, it } from "vitest";
import { changeEnd } from "./useUndoCaret.js";

describe("changeEnd", () => {
  it("is after what was put in", () => {
    expect(changeEnd("int x;", "int xyz;")).toBe(7);
    expect(changeEnd("", "abc")).toBe(3);
    expect(changeEnd("ab", "    ab")).toBe(4);
  });

  it("is where something was taken out", () => {
    expect(changeEnd("int xyz;", "int x;")).toBe(5);
    expect(changeEnd("abc", "")).toBe(0);
  });

  it("is after what replaced something", () => {
    expect(changeEnd("a = 1;", "a = 22;")).toBe(6);
  });

  it("is the end of a text that didn't change", () => {
    expect(changeEnd("same", "same")).toBe(4);
  });
});
