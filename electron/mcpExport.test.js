import { Buffer } from "buffer";
import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { exportPathFor, writeExport } = require("./mcpExport");
const { writeFileAtomic } = require("./atomicWrite");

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
