import { describe, it, expect } from "vitest";
import { createRequire } from "module";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { createFileAccess } = require("./fileAccess");

describe("createFileAccess", () => {
  it("refuses every path until it is granted", () => {
    const access = createFileAccess();
    expect(access.isGranted("/d/plan.excalidraw")).toBe(false);
    access.grant("/d/plan.excalidraw");
    expect(access.isGranted("/d/plan.excalidraw")).toBe(true);
    expect(access.isGranted("/d/other.excalidraw")).toBe(false);
  });

  it("matches the file, not how its path is written", () => {
    const access = createFileAccess();
    access.grant("/d/sub/../plan.excalidraw");
    expect(access.isGranted("/d/plan.excalidraw")).toBe(true);
    expect(access.isGranted("/d/plan.excalidraw/../secret.excalidraw")).toBe(false);
  });

  cases([[undefined], [null], [42], [""], ["plan.excalidraw"], [["/d/plan.excalidraw"]]])(
    "never grants %j",
    (filePath) => {
      const access = createFileAccess();
      access.grant(filePath);
      expect(access.isGranted(filePath)).toBe(false);
    },
  );
});
