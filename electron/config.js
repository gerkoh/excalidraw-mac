const path = require("path");
const { NEW_DRAWING_KEYS, newDrawingProblem } = require("../shared/newDrawingDefaults.mjs");

// config.json: the repo's file, which the build copies into the app (Contents/Resources); in
// dev (npm start) the repo file itself. Read fresh each time, so options read when they're used
// pick up an edit to the dev file. Every option is checked: a bad one is skipped (it falls back
// to its default) and reported once, at launch.

const CONFIG_FILE_NAME = "config.json";

const isPlainObject = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);

// "~" and "~/x" -> the home folder, like a shell. Null for anything that isn't a usable folder.
const expandHome = (dir, homeDir) => {
  if (typeof dir !== "string" || dir.trim() === "") return null;
  const trimmed = dir.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/")) return path.join(homeDir, trimmed.slice(2));
  return trimmed;
};

// --- Schema: every option config.json knows, checked at launch and when the file changes ---

const number = (min, max) => ({
  check: (value) =>
    typeof value === "number" && Number.isFinite(value) && value >= min && value <= max,
  expected: `a number from ${min} to ${max}`,
});
const boolean = { check: (value) => typeof value === "boolean", expected: "true or false" };
// "" means unset; anything else must be absolute or start with ~/
const folder = {
  check: (value) =>
    typeof value === "string" &&
    // any absolute home folder will do for the check
    (value.trim() === "" || path.isAbsolute(expandHome(value, "/"))),
  expected: 'a full folder path such as "/Users/you/Drawings" or "~/Drawings"',
};

const CONFIG_SCHEMA = {
  windowWidth: number(900, 10000),
  windowHeight: number(400, 10000),
  autoSaveDebounceMs: number(0, 600000),
  autoSaveIntervalMs: number(0, 3600000),
  defaultOpenDir: folder,
  exportDir: folder,
  keepTextEditingOnAppSwitch: boolean,
  // the longer side, in pixels, of an image an assistant inserts (excalidraw-app/src/assistant/imageInsert.js)
  imageMaxSide: number(256, 8192),
  // a video in a drawing starts by itself, silent, when it comes on screen
  videoAutoplay: boolean,
  // checked key by key with the renderer's own rules (shared/newDrawingDefaults.mjs)
  newDrawingDefaults: {
    check: (value) => isPlainObject(value),
    expected: 'an object such as { "font": "Nunito" }',
  },
};

// Accepted without a warning and otherwise ignored: an option from older builds, and
// comment keys ("_note": "...", "//": "...") since JSON has no comments.
const IGNORED_KEYS = ["autoSaveCheckIntervalMs", "$schema"];
const isCommentKey = (key) => key.startsWith("_") || key.startsWith("//");

const editDistance = (a, b) => {
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost);
    }
    previous = current;
  }
  return previous[b.length];
};

// The known key a typo most likely meant, or null if none is close.
const suggestKey = (key, known) => {
  const lower = key.toLowerCase();
  let best = null;
  let bestDistance = Infinity;
  for (const candidate of known) {
    const distance = editDistance(lower, candidate.toLowerCase());
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
    }
  }
  return bestDistance <= Math.max(2, Math.floor(key.length / 4)) ? best : null;
};

const unknownKeyProblem = (label, key, known) => {
  const suggestion = suggestKey(key, known);
  return `${label} is not a known setting${suggestion ? `. Did you mean "${suggestion}"?` : ""}`;
};

// Keeps the options that are valid and lists what's wrong with the rest (each skipped option
// falls back to its default). Pure: the same input always gives the same result.
const validateConfig = (raw) => {
  if (!isPlainObject(raw)) return { config: {}, problems: [] };
  const config = {};
  const problems = [];
  const knownKeys = Object.keys(CONFIG_SCHEMA);
  for (const [key, value] of Object.entries(raw)) {
    if (IGNORED_KEYS.includes(key) || isCommentKey(key)) continue;
    const rule = Object.hasOwn(CONFIG_SCHEMA, key) ? CONFIG_SCHEMA[key] : null;
    if (!rule) {
      problems.push(unknownKeyProblem(`"${key}"`, key, knownKeys));
      continue;
    }
    if (!rule.check(value)) {
      problems.push(`${key} = ${JSON.stringify(value)} is invalid (expected ${rule.expected})`);
      continue;
    }
    if (key !== "newDrawingDefaults") {
      config[key] = value;
      continue;
    }
    const kept = {};
    for (const [subKey, subValue] of Object.entries(value)) {
      if (isCommentKey(subKey)) continue;
      if (!NEW_DRAWING_KEYS.includes(subKey)) {
        problems.push(
          unknownKeyProblem(`newDrawingDefaults."${subKey}"`, subKey, NEW_DRAWING_KEYS),
        );
        continue;
      }
      const problem = newDrawingProblem(subKey, subValue);
      if (problem) problems.push(problem);
      else kept[subKey] = subValue;
    }
    config[key] = kept;
  }
  return { config, problems };
};

// The launch check's dialog (dialog.showMessageBox options), or null when all is well.
const configProblemsDialog = ({ parseError, problems = [], configPath }) => {
  const fix = "Fix config.json in the project folder, then rebuild the app (npm run compile).";
  if (parseError) {
    const where =
      parseError.line !== undefined ? `Line ${parseError.line}, column ${parseError.column}: ` : "";
    return {
      type: "warning",
      message: "config.json isn't valid JSON",
      detail: `${configPath}\n\n${where}${parseError.message}\n\nThe app is using the default settings. ${fix}`,
      buttons: ["OK"],
    };
  }
  if (problems.length === 0) return null;
  return {
    type: "warning",
    message:
      problems.length === 1 ? "A setting was ignored" : `${problems.length} settings were ignored`,
    detail:
      `${problems.map((problem) => `• ${problem}`).join("\n")}\n\n` +
      `Those use their defaults. ${fix}\n\n${configPath}`,
    buttons: ["OK"],
  };
};

// 1-based line and column of a character offset.
const lineAndColumn = (text, position) => {
  const before = text.slice(0, Math.max(0, position));
  const lines = before.split("\n");
  return { line: lines.length, column: lines[lines.length - 1].length + 1 };
};

// { data } or { error: { message, line?, column? } }. Never throws.
const parseConfigText = (text) => {
  try {
    const data = JSON.parse(text);
    if (!isPlainObject(data)) {
      return { error: { message: "The file must hold one JSON object: { … }" } };
    }
    return { data };
  } catch (err) {
    const message = String(err?.message ?? err);
    const lineMatch = /line (\d+) column (\d+)/.exec(message);
    if (lineMatch) {
      return { error: { message, line: Number(lineMatch[1]), column: Number(lineMatch[2]) } };
    }
    const positionMatch = /position (\d+)/.exec(message);
    if (positionMatch) {
      return { error: { message, ...lineAndColumn(text, Number(positionMatch[1])) } };
    }
    return { error: { message } };
  }
};

// { config, parseError, problems } for config.json. config holds only the valid options
// ({} when the file is missing or isn't valid JSON). Never throws.
const loadConfig = async (configPath, fs) => {
  let text;
  try {
    text = await fs.promises.readFile(configPath, "utf-8");
  } catch (err) {
    if (err.code !== "ENOENT") console.error("[config] Failed to read", configPath, err);
    return { config: {}, parseError: null, problems: [] };
  }
  const parsed = parseConfigText(text);
  if (parsed.error) return { config: {}, parseError: parsed.error, problems: [] };
  return { ...validateConfig(parsed.data), parseError: null };
};

module.exports = {
  CONFIG_FILE_NAME,
  CONFIG_SCHEMA,
  expandHome,
  parseConfigText,
  validateConfig,
  suggestKey,
  configProblemsDialog,
  loadConfig,
};
