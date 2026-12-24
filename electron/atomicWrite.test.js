import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import fs from "fs";
import os from "os";
import path from "path";

const require = createRequire(import.meta.url);
const { writeFileAtomic } = require("./atomicWrite");

let tmpDir;
let target;

const realOpen = fs.promises.open;

// wraps the real FileHandle so one of its methods can be made to fail or be observed
const spyOnFileHandle = (overrides) =>
  vi.spyOn(fs.promises, "open").mockImplementation(async (...args) => {
    const handle = await realOpen(...args);
    Object.entries(overrides).forEach(([method, impl]) => {
      const original = handle[method].bind(handle);
      handle[method] = (...methodArgs) => impl(original, ...methodArgs);
    });
    return handle;
  });

beforeEach(() => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "excalidraw-mac-atomic-"));
  target = path.join(tmpDir, "drawing.excalidraw");
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe("writeFileAtomic", () => {
  describe("success", () => {
    it("keeps the existing file's permissions", async () => {
      fs.writeFileSync(target, "old");
      fs.chmodSync(target, 0o600);
      await writeFileAtomic(target, "new");
      expect(fs.statSync(target).mode & 0o777).toBe(0o600);
    });
  });

  describe("failure", () => {
    it("rename failure keeps the original file, removes the temp file and rethrows", async () => {
      fs.writeFileSync(target, "original");
      const error = Object.assign(new Error("rename failed"), { code: "EXDEV" });
      vi.spyOn(fs.promises, "rename").mockRejectedValue(error);

      await expect(writeFileAtomic(target, "new")).rejects.toBe(error);

      expect(fs.readFileSync(target, "utf-8")).toBe("original");
      expect(fs.readdirSync(tmpDir)).toEqual(["drawing.excalidraw"]);
    });

    it("closes the temp file handle when a write fails", async () => {
      const close = vi.fn((original) => original());
      spyOnFileHandle({ writeFile: () => Promise.reject(new Error("boom")), close });

      await expect(writeFileAtomic(target, "new")).rejects.toThrow("boom");

      expect(close).toHaveBeenCalledTimes(1);
    });
  });
});
