import { Buffer } from "buffer";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const {
  exportPathFor,
  resolveExportFolder,
  pickExportTarget,
  rememberExportSource,
  writeExport,
} = require("./mcpExport");
const { writeFileAtomic } = require("./atomicWrite");
const { expandHome } = require("./config");

describe("exportPathFor", () => {
  it("puts the image next to its drawing, named after it unless told otherwise", () => {
    expect(exportPathFor("/d/plan.excalidraw", "png")).toBe("/d/plan.png");
    expect(exportPathFor("/d/plan.excalidraw", "svg", "plan-v2")).toBe("/d/plan-v2.svg");
    // a matching extension in the name is not doubled
    expect(exportPathFor("/d/plan.excalidraw", "png", "cover.png")).toBe("/d/cover.png");
  });

  it("refuses unsaved drawings, folders in the name and unknown formats", () => {
    expect(() => exportPathFor(null, "png")).toThrow(/Save this drawing first/);
    expect(() => exportPathFor("/d/plan.excalidraw", "png", "../escape")).toThrow(
      /plain file name/,
    );
    expect(() => exportPathFor("/d/plan.excalidraw", "png", "/tmp/x")).toThrow(/plain file name/);
    expect(() => exportPathFor("/d/plan.excalidraw", "png", ".hidden")).toThrow(/plain file name/);
    expect(() => exportPathFor("/d/plan.excalidraw", "gif")).toThrow(/Cannot export/);
  });
});

describe("writeExport", () => {
  it("writes PNG bytes and SVG text next to the drawing", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "export-"));
    const drawingPath = path.join(dir, "plan.excalidraw");
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);

    const savedPng = await writeExport(
      { drawingPath, format: "png", data: png.toString("base64") },
      { writeFileAtomic },
    );
    expect(savedPng).toEqual({ path: path.join(dir, "plan.png"), format: "png", bytes: 4 });
    expect(fs.readFileSync(savedPng.path)).toEqual(png);

    const savedSvg = await writeExport(
      { drawingPath, format: "svg", data: "<svg/>", fileName: "diagram" },
      { writeFileAtomic },
    );
    expect(fs.readFileSync(savedSvg.path, "utf8")).toBe("<svg/>");
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("expandHome / resolveExportFolder", () => {
  const home = "/Users/me";

  it("expands ~ and ~/ like a shell, and leaves other paths alone", () => {
    expect(expandHome("~", home)).toBe(home);
    expect(expandHome("~/Desktop/assets", home)).toBe("/Users/me/Desktop/assets");
    expect(expandHome("/abs/dir", home)).toBe("/abs/dir");
    expect(expandHome("~other/x", home)).toBe("~other/x");
    expect(expandHome("  ", home)).toBeNull();
    expect(expandHome(42, home)).toBeNull();
  });

  it("prefers exportDir, then defaultOpenDir, then nothing (next to the drawing)", () => {
    const warn = vi.fn();
    expect(
      resolveExportFolder({ exportDir: "~/exports", defaultOpenDir: "/assets" }, home, warn),
    ).toBe("/Users/me/exports");
    expect(resolveExportFolder({ defaultOpenDir: "/assets/" }, home, warn)).toBe("/assets/");
    expect(resolveExportFolder({ exportDir: "", defaultOpenDir: "/assets" }, home, warn)).toBe(
      "/assets",
    );
    expect(resolveExportFolder({}, home, warn)).toBeNull();
    expect(resolveExportFolder(null, home, warn)).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it("skips a relative or malformed setting with a warning", () => {
    const warn = vi.fn();
    expect(
      resolveExportFolder({ exportDir: "exports", defaultOpenDir: "/assets" }, home, warn),
    ).toBe("/assets");
    expect(resolveExportFolder({ exportDir: 5 }, home, warn)).toBeNull();
    expect(warn).toHaveBeenCalledTimes(2);
  });
});

describe("pickExportTarget", () => {
  const pick = (taken, sources = {}) =>
    pickExportTarget({
      folder: "/out",
      base: "plan",
      format: "png",
      drawingPath: "/a/plan.excalidraw",
      exists: async (target) => taken.includes(target),
      sourceOf: (target) => sources[target],
    });

  it("uses the plain name when it's free", async () => {
    expect(await pick([])).toBe("/out/plan.png");
  });

  it("overwrites the image this drawing wrote before", async () => {
    expect(await pick(["/out/plan.png"], { "/out/plan.png": "/a/plan.excalidraw" })).toBe(
      "/out/plan.png",
    );
    expect(
      await pick(["/out/plan.png", "/out/plan-1.png"], {
        "/out/plan.png": "/b/plan.excalidraw",
        "/out/plan-1.png": "/a/plan.excalidraw",
      }),
    ).toBe("/out/plan-1.png");
  });

  it("numbers around images from other drawings or of unknown origin", async () => {
    expect(await pick(["/out/plan.png"], { "/out/plan.png": "/b/plan.excalidraw" })).toBe(
      "/out/plan-1.png",
    );
    expect(await pick(["/out/plan.png", "/out/plan-1.png"])).toBe("/out/plan-2.png");
  });
});

describe("rememberExportSource", () => {
  it("records the newest pair last and tolerates a bad stored value", () => {
    expect(rememberExportSource({ "/o/a.png": "/a", "/o/b.png": "/b" }, "/o/a.png", "/c")).toEqual({
      "/o/b.png": "/b",
      "/o/a.png": "/c",
    });
    expect(rememberExportSource("junk", "/o/a.png", "/a")).toEqual({ "/o/a.png": "/a" });
  });
});

describe("writeExport into an export folder", () => {
  const setup = () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "export-folder-"));
    let sources;
    const deps = (exportFolder, extra = {}) => ({
      writeFileAtomic,
      exportFolder,
      mkdir: (folder) => fs.promises.mkdir(folder, { recursive: true }),
      exists: async (target) => fs.existsSync(target),
      getSources: () => sources,
      setSources: (next) => {
        sources = next;
      },
      warn: vi.fn(),
      ...extra,
    });
    const drawing = (folder) => {
      fs.mkdirSync(path.join(root, folder), { recursive: true });
      return path.join(root, folder, "plan.excalidraw");
    };
    return { root, deps, drawing, cleanup: () => fs.rmSync(root, { recursive: true }) };
  };

  it("creates the folder, re-exports in place and numbers another drawing's same name", async () => {
    const { root, deps, drawing, cleanup } = setup();
    const out = path.join(root, "assets", "nested");
    const a = drawing("a");
    const b = drawing("b");

    const first = await writeExport({ drawingPath: a, format: "svg", data: "<a1/>" }, deps(out));
    expect(first.path).toBe(path.join(out, "plan.svg"));
    const again = await writeExport({ drawingPath: a, format: "svg", data: "<a2/>" }, deps(out));
    expect(again.path).toBe(path.join(out, "plan.svg"));
    expect(fs.readFileSync(again.path, "utf8")).toBe("<a2/>");

    const other = await writeExport({ drawingPath: b, format: "svg", data: "<b/>" }, deps(out));
    expect(other.path).toBe(path.join(out, "plan-1.svg"));
    expect(fs.readFileSync(path.join(out, "plan.svg"), "utf8")).toBe("<a2/>");
    // nothing was written next to the drawings
    expect(fs.existsSync(path.join(root, "a", "plan.svg"))).toBe(false);
    cleanup();
  });

  it("keeps the old overwrite rule when the export folder is the drawing's folder", async () => {
    const { root, deps, drawing, cleanup } = setup();
    const a = drawing("a");
    fs.writeFileSync(path.join(root, "a", "plan.svg"), "old");
    const saved = await writeExport(
      { drawingPath: a, format: "svg", data: "<new/>" },
      deps(path.join(root, "a")),
    );
    expect(saved.path).toBe(path.join(root, "a", "plan.svg"));
    expect(fs.readFileSync(saved.path, "utf8")).toBe("<new/>");
    cleanup();
  });

  it("falls back to next to the drawing when the folder can't be used", async () => {
    const { root, deps, drawing, cleanup } = setup();
    const a = drawing("a");
    // a file where the folder should be
    const blocked = path.join(root, "not-a-folder");
    fs.writeFileSync(blocked, "");
    const d = deps(blocked);
    const saved = await writeExport({ drawingPath: a, format: "svg", data: "<x/>" }, d);
    expect(saved.path).toBe(path.join(root, "a", "plan.svg"));
    expect(d.warn).toHaveBeenCalledTimes(1);

    const failingWrite = deps(path.join(root, "out"), {
      writeFileAtomic: vi.fn(async (target, content) => {
        if (target.startsWith(path.join(root, "out"))) throw new Error("EACCES");
        return writeFileAtomic(target, content);
      }),
    });
    const fallback = await writeExport(
      { drawingPath: a, format: "svg", data: "<y/>" },
      failingWrite,
    );
    expect(fallback.path).toBe(path.join(root, "a", "plan.svg"));
    expect(fs.readFileSync(fallback.path, "utf8")).toBe("<y/>");
    cleanup();
  });

  it("still refuses unsaved drawings and empty exports", async () => {
    const { root, deps, cleanup } = setup();
    await expect(
      writeExport({ drawingPath: null, format: "png", data: "AAAA" }, deps(root)),
    ).rejects.toThrow(/Save this drawing first/);
    await expect(
      writeExport(
        { drawingPath: path.join(root, "p.excalidraw"), format: "png", data: "" },
        deps(root),
      ),
    ).rejects.toThrow(/Nothing was exported/);
    cleanup();
  });
});
