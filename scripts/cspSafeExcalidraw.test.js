import { describe, it, expect, vi } from "vitest";
import { cspSafeExcalidraw, invoker, namedFunction } from "./cspSafeExcalidraw.mjs";

const EXCALIDRAW = "/x/node_modules/@excalidraw/excalidraw/dist/prod/chunk.js";

describe("namedFunction", () => {
  it("names the function, and passes on this, the arguments and new", () => {
    const fn = namedFunction("Widget", function (size) {
      this.size = size;
      return undefined;
    });
    expect(fn.name).toBe("Widget");
    expect(new fn(3).size).toBe(3);
  });
});

describe("invoker", () => {
  const type = (name, destructorFunction) => ({
    toWireType: (destructors, value) => {
      destructors?.push(name);
      return `${name}(${value})`;
    },
    fromWireType: (value) => `js:${value}`,
    destructorFunction,
  });
  const contextWith = (invoke, runDestructors = vi.fn()) => [
    (message) => {
      throw new Error(message);
    },
    invoke,
    "fnPointer",
    runDestructors,
  ];

  it("converts arguments and the result, and destroys what it converted", () => {
    const destroy = vi.fn();
    const invoke = vi.fn(() => "raw");
    const types = [type("ret"), null, type("a", destroy), type("b", null)];
    const fn = invoker(contextWith(invoke), types, false, false, true);
    expect(fn(1, 2)).toBe("js:raw");
    expect(invoke).toHaveBeenCalledWith("fnPointer", "a(1)", "b(2)");
    expect(destroy.mock.calls).toEqual([["a(1)"]]);
  });

  it("passes `this` to a method, and uses the destructor stack when one is needed", () => {
    const invoke = vi.fn();
    const runDestructors = vi.fn();
    const types = [type("ret"), type("self"), type("a")];
    const fn = invoker(contextWith(invoke, runDestructors), types, true, true, false);
    expect(fn.call("me", 1)).toBe(undefined);
    expect(invoke).toHaveBeenCalledWith("fnPointer", "self(me)", "a(1)");
    expect(runDestructors).toHaveBeenCalledWith(["self", "a"]);
  });

  it("refuses the wrong number of arguments", () => {
    const fn = invoker(contextWith(vi.fn()), [type("ret"), null, type("a")], false, false, false);
    expect(() => fn()).toThrow(/0 arguments, expected 1/);
  });
});

describe("cspSafeExcalidraw", () => {
  const run = (code, id = EXCALIDRAW) => {
    const plugin = cspSafeExcalidraw([{ from: "before()", to: "after()" }]);
    plugin.buildStart();
    const result = plugin.transform(code, id);
    const error = vi.fn();
    plugin.buildEnd.call({ error });
    return { code: result?.code, failed: error.mock.calls.length > 0 };
  };

  it("replaces the code in Excalidraw only", () => {
    expect(run("a;before();b")).toEqual({ code: "a;after();b", failed: false });
    expect(run("before()", "/x/src/App.jsx")).toEqual({ code: undefined, failed: true });
  });

  it("fails the build when the code is gone, or no longer unique", () => {
    expect(run("changed()").failed).toBe(true);
    expect(run("before();before()").failed).toBe(true);
  });
});
