import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const {
  LIBRARY_FILE_NAME,
  getLibraryPath,
  getLibraryBackupPath,
  isValidLibraryItems,
  parseLibraryFile,
  serializeLibrary,
  readLibrary,
} = require("./libraryStore");

const element = (id) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10 });
const v2Item = (id) => ({ id, status: "published", created: 1, elements: [element(`${id}-el`)] });
const v1Item = (id) => [element(`${id}-el`)];

const v2File = (libraryItems) =>
  JSON.stringify({
    type: "excalidrawlib",
    version: 2,
    source: "https://excalidraw.com",
    libraryItems,
  });
const v1File = (library) =>
  JSON.stringify({ type: "excalidrawlib", version: 1, source: "https://excalidraw.com", library });

let tmpDir;
let libraryPath;

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-test-"));
  libraryPath = path.join(tmpDir, LIBRARY_FILE_NAME);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("paths", () => {
  it("stores the library as library.excalidrawlib directly in the user data folder", () => {
    expect(getLibraryPath("/Users/me/Library/Application Support/excalidraw-mac")).toBe(
      "/Users/me/Library/Application Support/excalidraw-mac/library.excalidrawlib",
    );
  });

  it("puts the backup next to the library", () => {
    expect(getLibraryBackupPath("/data/library.excalidrawlib")).toBe(
      "/data/library.excalidrawlib.bak",
    );
  });
});

describe("isValidLibraryItems", () => {
  cases([
    ["an empty list", []],
    ["v2 items", [v2Item("a"), v2Item("b")]],
    ["v1 items", [v1Item("a"), v1Item("b")]],
    ["mixed v1 and v2 items", [v1Item("a"), v2Item("b")]],
    ["an item with no elements", [{ id: "a", elements: [] }]],
  ])("accepts %s", (_label, items) => {
    expect(isValidLibraryItems(items)).toBe(true);
  });

  cases([
    ["undefined", undefined],
    ["null", null],
    ["a string", "[]"],
    ["an object", { libraryItems: [] }],
    ["a null item", [null]],
    ["a string item", ["item"]],
    ["an item without elements", [{ id: "a" }]],
    ["an item with non-array elements", [{ id: "a", elements: {} }]],
    ["an item with a null element", [{ id: "a", elements: [null] }]],
    ["a v1 item with a non-object element", [[element("a"), 5]]],
    ["one bad item among good ones", [v2Item("a"), null]],
  ])("rejects %s", (_label, items) => {
    expect(isValidLibraryItems(items)).toBe(false);
  });
});

describe("parseLibraryFile", () => {
  it("returns the items of a v1 file", () => {
    expect(parseLibraryFile(v1File([v1Item("a")]))).toEqual([v1Item("a")]);
  });

  it("reads files written by serializeLibrary", () => {
    expect(parseLibraryFile(serializeLibrary([v2Item("a")]))).toEqual([v2Item("a")]);
  });

  cases([
    ["empty content", ""],
    ["invalid JSON", "{ not json"],
    ["truncated JSON", v2File([v2Item("a")]).slice(0, 40)],
    ["JSON null", "null"],
    ["a JSON array", "[]"],
    ["a JSON string", '"excalidrawlib"'],
    [
      "a drawing instead of a library",
      JSON.stringify({ type: "excalidraw", version: 2, elements: [] }),
    ],
    ["a missing type", JSON.stringify({ version: 2, libraryItems: [] })],
    ["an unknown version", JSON.stringify({ type: "excalidrawlib", version: 3, libraryItems: [] })],
    ["a missing version", JSON.stringify({ type: "excalidrawlib", libraryItems: [] })],
    ["a string version", JSON.stringify({ type: "excalidrawlib", version: "2", libraryItems: [] })],
    ["no items key", JSON.stringify({ type: "excalidrawlib", version: 2 })],
    ["non-array items", JSON.stringify({ type: "excalidrawlib", version: 2, libraryItems: {} })],
    ["invalid items", v2File([null])],
  ])("returns null for %s", (_label, content) => {
    expect(parseLibraryFile(content)).toBeNull();
  });
});

describe("serializeLibrary", () => {
  it("writes the standard v2 .excalidrawlib envelope", () => {
    expect(JSON.parse(serializeLibrary([v2Item("a")]))).toEqual({
      type: "excalidrawlib",
      version: 2,
      source: "excalidraw-mac",
      libraryItems: [v2Item("a")],
    });
  });
});

describe("readLibrary", () => {
  cases([
    ["invalid JSON", "{ corrupt"],
    ["an empty file", ""],
    ["a non-library JSON file", JSON.stringify({ type: "excalidraw", elements: [] })],
    ["invalid items", v2File([{ id: "no-elements" }])],
  ])(
    "starts empty for %s, backing it up and leaving the original untouched",
    async (_label, content) => {
      fs.writeFileSync(libraryPath, content);

      await expect(readLibrary(libraryPath)).resolves.toBeNull();

      expect(fs.readFileSync(libraryPath, "utf-8")).toBe(content);
      expect(fs.readFileSync(getLibraryBackupPath(libraryPath), "utf-8")).toBe(content);
      expect(console.error).toHaveBeenCalledWith(
        expect.stringContaining("corrupt"),
        getLibraryBackupPath(libraryPath),
      );
    },
  );

  it("rejects when the file exists but can't be read, so Excalidraw won't save over it", async () => {
    fs.mkdirSync(libraryPath); // reading a directory fails with EISDIR
    await expect(readLibrary(libraryPath)).rejects.toThrow(/EISDIR/);
    expect(console.error).toHaveBeenCalledWith(
      "[main] Failed to read library:",
      libraryPath,
      expect.any(Error),
    );
  });
});
