import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { fileURLToPath } from "url";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { readDrawing, writeDrawing } = require("./fileService");

let tmpDir;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-test-"));
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("images with a drawing inside", () => {
  const fixture = path.join(path.dirname(fileURLToPath(import.meta.url)), "fixtures");

  it("read as the drawing they hold", async () => {
    const png = await readDrawing(path.join(fixture, "box-excalidraw-export.png"));
    expect(JSON.parse(png).elements.map((element) => element.type)).toEqual(["rectangle"]);
    const svg = await readDrawing(path.join(fixture, "box-excalidraw-export.svg"));
    expect(JSON.parse(svg).type).toBe("excalidraw");
  });
});

describe("readDrawing", () => {
  it("returns null without logging when the file does not exist", async () => {
    await expect(readDrawing(path.join(tmpDir, "missing.excalidraw"))).resolves.toBeNull();
    expect(console.error).not.toHaveBeenCalled();
  });

  it("returns null and logs for a disallowed path, even if the file exists", async () => {
    const filePath = path.join(tmpDir, "secret.txt");
    fs.writeFileSync(filePath, "secret");
    await expect(readDrawing(filePath)).resolves.toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[main] Rejected read for disallowed path:",
      filePath,
    );
  });

  it("returns null and logs when the path is a directory", async () => {
    const dirPath = path.join(tmpDir, "folder.excalidraw");
    fs.mkdirSync(dirPath);
    await expect(readDrawing(dirPath)).resolves.toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[main] Failed to read file:",
      dirPath,
      expect.any(Error),
    );
  });
});

describe("writeDrawing", () => {
  it("round-trips with readDrawing", async () => {
    const filePath = path.join(tmpDir, "round trip.excalidraw");
    const content = JSON.stringify({ type: "excalidraw", elements: [{ id: "a" }], text: "日本語" });
    await expect(writeDrawing(filePath, content)).resolves.toBe(true);
    await expect(readDrawing(filePath)).resolves.toBe(content);
  });

  it("returns false and does not create the file for a disallowed path", async () => {
    const filePath = path.join(tmpDir, "a.excalidraw.bak");
    await expect(writeDrawing(filePath, "content")).resolves.toBe(false);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(fs.readdirSync(tmpDir)).toEqual([]);
    expect(console.error).toHaveBeenCalledWith(
      "[main] Rejected write for disallowed path:",
      filePath,
    );
  });

  cases([
    ["undefined", undefined],
    ["null", null],
    ["an object", { elements: [] }],
    ["a number", 42],
  ])("returns false and keeps the existing file for %s content", async (_label, content) => {
    const filePath = path.join(tmpDir, "a.excalidraw");
    fs.writeFileSync(filePath, "keep me");
    await expect(writeDrawing(filePath, content)).resolves.toBe(false);
    expect(fs.readFileSync(filePath, "utf-8")).toBe("keep me");
    expect(fs.readdirSync(tmpDir)).toEqual(["a.excalidraw"]);
    expect(console.error).toHaveBeenCalledWith(
      "[main] Rejected write with non-string content:",
      filePath,
    );
  });

  it("returns false and logs when the parent directory does not exist", async () => {
    const filePath = path.join(tmpDir, "missing-dir", "a.excalidraw");
    await expect(writeDrawing(filePath, "content")).resolves.toBe(false);
    expect(fs.existsSync(filePath)).toBe(false);
    expect(console.error).toHaveBeenCalledWith(
      "[main] Failed to write file:",
      filePath,
      expect.any(Error),
    );
  });
});
