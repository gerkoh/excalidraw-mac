import fs from "fs";
import os from "os";
import path from "path";
import { createRequire } from "module";
import { fileURLToPath } from "url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const {
  parseConfigText,
  validateConfig,
  suggestKey,
  configProblemsDialog,
  CONFIG_SCHEMA,
  expandHome,
  loadConfig,
} = require("./config");

describe("parseConfigText", () => {
  it("returns the object", () => {
    expect(parseConfigText('{ "a": 1 }')).toEqual({ data: { a: 1 } });
  });

  it("reports where the JSON breaks", () => {
    const { error } = parseConfigText('{\n  "a": 1,\n  "b": 2,\n}\n');
    expect(error.message).toBeTruthy();
    expect(error.line).toBe(4);
    expect(typeof error.column).toBe("number");
  });

  it("rejects JSON that isn't an object", () => {
    expect(parseConfigText("[1]").error.message).toMatch(/one JSON object/);
    expect(parseConfigText("null").error).toBeTruthy();
  });
});

describe("validateConfig", () => {
  it("keeps every valid option untouched", () => {
    const valid = {
      windowWidth: 1200,
      windowHeight: 800,
      autoSaveDebounceMs: 0,
      autoSaveIntervalMs: 30000,
      defaultOpenDir: "~/Drawings",
      exportDir: "/Users/me/Exports",
      keepTextEditingOnAppSwitch: false,
      imageMaxSide: 2560,
      newDrawingDefaults: { font: "Nunito", grid: true },
    };
    expect(validateConfig(valid)).toEqual({ config: valid, problems: [] });
    expect(Object.keys(CONFIG_SCHEMA).sort()).toEqual(Object.keys(valid).sort());
  });

  it("drops wrong types and out-of-range values, saying why", () => {
    const { config, problems } = validateConfig({
      windowWidth: "big",
      windowHeight: 50,
      autoSaveIntervalMs: -5,
      autoSaveDebounceMs: NaN,
      keepTextEditingOnAppSwitch: "yes",
      imageMaxSide: 100,
      defaultOpenDir: "relative/folder",
      exportDir: 3,
      newDrawingDefaults: "Nunito",
    });
    expect(config).toEqual({});
    expect(problems).toHaveLength(9);
    expect(problems[0]).toMatch(/windowWidth = "big" is invalid \(expected a number from 900/);
    expect(problems.join("\n")).toMatch(/autoSaveIntervalMs = -5/);
  });

  it("suggests the closest known key for a typo", () => {
    const { problems } = validateConfig({ exportdir: "/x", windowWdth: 1000, zzz: 1 });
    expect(problems).toEqual([
      '"exportdir" is not a known setting. Did you mean "exportDir"?',
      '"windowWdth" is not a known setting. Did you mean "windowWidth"?',
      '"zzz" is not a known setting',
    ]);
  });

  it("checks newDrawingDefaults key by key with the renderer's rules", () => {
    const { config, problems } = validateConfig({
      newDrawingDefaults: { font: "Comic Sans", grid: true, strokeColour: "#000" },
    });
    expect(config).toEqual({ newDrawingDefaults: { grid: true } });
    expect(problems).toHaveLength(2);
    expect(problems[0]).toMatch(/newDrawingDefaults.font = "Comic Sans" is invalid/);
    expect(problems[1]).toMatch(/Did you mean "strokeColor"/);
  });

  it("quietly ignores comments, $schema and the retired option", () => {
    expect(
      validateConfig({
        _note: "mine",
        "//": "comment",
        $schema: "x",
        autoSaveCheckIntervalMs: 1000,
        newDrawingDefaults: { _why: "blue pens" },
      }),
    ).toEqual({ config: { newDrawingDefaults: {} }, problems: [] });
  });

  it("treats anything but an object as empty", () => {
    expect(validateConfig(null)).toEqual({ config: {}, problems: [] });
    expect(validateConfig([1])).toEqual({ config: {}, problems: [] });
  });
});

describe("suggestKey", () => {
  it("matches case-insensitively and within a small distance only", () => {
    expect(suggestKey("DEFAULTOPENDIR", ["defaultOpenDir"])).toBe("defaultOpenDir");
    expect(suggestKey("autoSaveDebounce", ["autoSaveDebounceMs", "autoSaveIntervalMs"])).toBe(
      "autoSaveDebounceMs",
    );
    expect(suggestKey("colour", ["windowWidth"])).toBeNull();
  });
});

describe("expandHome", () => {
  it("expands ~ like a shell and rejects blanks", () => {
    expect(expandHome("~", "/Users/me")).toBe("/Users/me");
    expect(expandHome("~/Drawings", "/Users/me")).toBe("/Users/me/Drawings");
    expect(expandHome("/abs", "/Users/me")).toBe("/abs");
    expect(expandHome("  ", "/Users/me")).toBeNull();
    expect(expandHome(undefined, "/Users/me")).toBeNull();
  });
});

describe("configProblemsDialog", () => {
  it("is null when nothing is wrong", () => {
    expect(
      configProblemsDialog({ parseError: null, problems: [], configPath: "/c.json" }),
    ).toBeNull();
  });

  it("explains broken JSON with its position and how to fix it", () => {
    const options = configProblemsDialog({
      parseError: { message: "Unexpected token", line: 3, column: 7 },
      problems: [],
      configPath: "/c.json",
    });
    expect(options.message).toMatch(/isn't valid JSON/);
    expect(options.detail).toMatch(/Line 3, column 7: Unexpected token/);
    expect(options.detail).toMatch(/rebuild the app/);
    expect(options.buttons).toEqual(["OK"]);
  });

  it("lists every ignored setting in one dialog", () => {
    const options = configProblemsDialog({
      parseError: null,
      problems: ["one", "two"],
      configPath: "/c.json",
    });
    expect(options.message).toBe("2 settings were ignored");
    expect(options.detail).toMatch(/• one\n• two/);
  });
});

describe("loadConfig", () => {
  let dir;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "config-"));
  });
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  const write = (text) => {
    const file = path.join(dir, "config.json");
    fs.writeFileSync(file, text);
    return file;
  };

  it("keeps the valid options and reports the rest", async () => {
    const file = write(JSON.stringify({ windowWidth: "big", autoSaveDebounceMs: 500 }));
    const loaded = await loadConfig(file, fs);
    expect(loaded.config).toEqual({ autoSaveDebounceMs: 500 });
    expect(loaded.problems).toHaveLength(1);
    expect(loaded.parseError).toBeNull();
  });

  it("uses no options when the JSON is broken, and says where", async () => {
    const loaded = await loadConfig(write('{\n  "a": 1,\n}\n'), fs);
    expect(loaded.config).toEqual({});
    expect(loaded.parseError.line).toBe(3);
  });

  it("uses no options, quietly, when the file is missing", async () => {
    expect(await loadConfig(path.join(dir, "missing.json"), fs)).toEqual({
      config: {},
      parseError: null,
      problems: [],
    });
  });

  it("finds nothing wrong with the repo's own config.json", async () => {
    const repoConfig = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config.json");
    const loaded = await loadConfig(repoConfig, fs);
    expect(loaded.parseError).toBeNull();
    expect(loaded.problems).toEqual([]);
    expect(loaded.config).toEqual(
      expect.objectContaining({
        windowWidth: expect.any(Number),
        autoSaveDebounceMs: expect.any(Number),
      }),
    );
  });
});
