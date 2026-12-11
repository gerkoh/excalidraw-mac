import path from "path";
import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const { pickSavePath, resolveSaveFolder, saveBaseName } = require("./mcpSave");

describe("resolveSaveFolder", () => {
  it("uses defaultOpenDir, expanding ~/", () => {
    expect(resolveSaveFolder({ defaultOpenDir: "/d/drawings/" }, "/home")).toBe("/d/drawings/");
    expect(resolveSaveFolder({ defaultOpenDir: "~/Drawings" }, "/home")).toBe(
      path.join("/home", "Drawings"),
    );
  });

  it("is null when unset or not absolute", () => {
    expect(resolveSaveFolder({}, "/home")).toBeNull();
    expect(resolveSaveFolder({ defaultOpenDir: "" }, "/home")).toBeNull();
    expect(resolveSaveFolder({ defaultOpenDir: "drawings" }, "/home")).toBeNull();
    expect(resolveSaveFolder(null, "/home")).toBeNull();
  });
});

describe("saveBaseName", () => {
  it("drops a trailing .excalidraw and keeps the rest of the name", () => {
    expect(saveBaseName("Login flow")).toBe("Login flow");
    expect(saveBaseName("plan.excalidraw")).toBe("plan");
  });

  it("refuses folders, hidden names and empty names", () => {
    for (const bad of ["../x", "a/b", ".hidden", "", "  ", ".excalidraw", undefined, 3]) {
      expect(() => saveBaseName(bad)).toThrow(/plain file name/);
    }
  });
});

describe("pickSavePath", () => {
  const deps = (taken = []) => ({
    folder: "/d",
    mkdir: vi.fn(async () => {}),
    exists: vi.fn(async (target) => taken.includes(target)),
  });

  it("creates the folder and uses the name when it is free", async () => {
    const d = deps();
    expect(await pickSavePath("Flow", d)).toBe("/d/Flow.excalidraw");
    expect(d.mkdir).toHaveBeenCalledWith("/d");
  });

  it("never overwrites: a taken name gets -1, -2, ...", async () => {
    const d = deps(["/d/Flow.excalidraw", "/d/Flow-1.excalidraw"]);
    expect(await pickSavePath("Flow", d)).toBe("/d/Flow-2.excalidraw");
  });

  it("fails without a folder, and checks the name first", async () => {
    await expect(pickSavePath("Flow", { ...deps(), folder: null })).rejects.toThrow(
      /defaultOpenDir/,
    );
    await expect(pickSavePath("../Flow", deps())).rejects.toThrow(/plain file name/);
  });
});
