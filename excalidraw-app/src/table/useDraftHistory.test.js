import { describe, expect, it } from "vitest";
import { act, renderHook } from "@testing-library/react";
import useDraftHistory from "./useDraftHistory";

const setup = () => {
  let time = 0;
  const hook = renderHook(() => useDraftHistory("a", { now: () => time }));
  return {
    hook,
    value: () => hook.result.current.value,
    set: (next, tag) => act(() => hook.result.current.set(next, tag)),
    undo: () => act(() => hook.result.current.undo()),
    redo: () => act(() => hook.result.current.redo()),
    wait: (ms) => {
      time += ms;
    },
  };
};

describe("useDraftHistory", () => {
  it("steps back and forward through changes", () => {
    const { hook, value, set, undo, redo } = setup();
    expect(hook.result.current.canUndo).toBe(false);
    set("b");
    set("c");
    undo();
    expect(value()).toBe("b");
    expect(hook.result.current.canRedo).toBe(true);
    undo();
    undo();
    expect(value()).toBe("a");
    redo();
    redo();
    redo();
    expect(value()).toBe("c");
  });

  it("forgets what was undone once something new is done", () => {
    const { hook, value, set, undo, redo } = setup();
    set("b");
    undo();
    set("x");
    expect(hook.result.current.canRedo).toBe(false);
    redo();
    expect(value()).toBe("x");
  });

  it("takes typing in one field back in one step, and a pause starts a new one", () => {
    const { value, set, undo, wait } = setup();
    set("ab", "cell 1");
    wait(100);
    set("abc", "cell 1");
    wait(100);
    // another field is another step
    set("abc|x", "cell 2");
    wait(2000);
    set("abc|xy", "cell 2");
    undo();
    expect(value()).toBe("abc|x");
    undo();
    expect(value()).toBe("abc");
    undo();
    expect(value()).toBe("a");
  });

  it("starts a new step after an undo, even in the same field", () => {
    const { value, set, undo } = setup();
    set("ab", "cell 1");
    undo();
    set("ac", "cell 1");
    set("acd", "cell 1");
    undo();
    expect(value()).toBe("a");
  });
});
