import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { LIBRARY_CHANNELS, registerLibraryIpcHandlers } = require("./libraryIpc");
const { LIBRARY_FILE_NAME, serializeLibrary } = require("./libraryStore");
const { createLibraryInstallQueue } = require("./libraryInstall");

const item = (id) => ({ id, status: "published", created: 1, elements: [{ id: `${id}-el` }] });
const event = { sender: {} };

let tmpDir;
let libraryPath;
let handlers;
let installQueue;

// fake ipcMain that records handle() registrations so tests can invoke them
const register = () => {
  handlers = {};
  const ipcMain = { handle: vi.fn((channel, handler) => (handlers[channel] = handler)) };
  installQueue = createLibraryInstallQueue();
  registerLibraryIpcHandlers({ ipcMain, libraryPath, installQueue });
  return ipcMain;
};

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-test-"));
  libraryPath = path.join(tmpDir, LIBRARY_FILE_NAME);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe("LIBRARY_CHANNELS", () => {
  it("uses the channel names preload.js exposes", () => {
    expect(LIBRARY_CHANNELS).toEqual({
      get: "get-library",
      save: "save-library",
      takePendingInstalls: "take-pending-library-installs",
      installRequested: "library-install-requested",
    });
  });
});

describe("registerLibraryIpcHandlers", () => {
  describe("get-library", () => {
    it("resolves to null when there is no library yet", async () => {
      register();
      await expect(handlers[LIBRARY_CHANNELS.get](event)).resolves.toBeNull();
    });

    it("reads the library from the fixed path", async () => {
      fs.writeFileSync(libraryPath, serializeLibrary([item("a")]));
      register();
      await expect(handlers[LIBRARY_CHANNELS.get](event)).resolves.toEqual({
        libraryItems: [item("a")],
      });
    });
  });

  describe("save-library", () => {
    it("writes the items to the fixed path and resolves to true", async () => {
      register();
      await expect(handlers[LIBRARY_CHANNELS.save](event, [item("a")])).resolves.toBe(true);
      expect(fs.readFileSync(libraryPath, "utf-8")).toBe(serializeLibrary([item("a")]));
    });

    cases([
      ["a path string instead of items", "/etc/passwd"],
      ["undefined", undefined],
      ["invalid items", [{ id: "x" }]],
    ])("resolves to false for %s without writing", async (_label, payload) => {
      register();
      await expect(handlers[LIBRARY_CHANNELS.save](event, payload)).resolves.toBe(false);
      expect(fs.readdirSync(tmpDir)).toEqual([]);
      expect(console.error).toHaveBeenCalledWith(
        "[main] Failed to save library:",
        libraryPath,
        expect.any(TypeError),
      );
    });
  });
});
