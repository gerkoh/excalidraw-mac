// Shared by the main process (the launch check of config.json, loaded with require()) and the
// renderer (bundled by Vite), so it must stay plain ESM with no imports.
//
// config.json `newDrawingDefaults`: the style a brand-new (blank) tab starts with.
// Only keys the user set are applied; everything else stays Excalidraw's own default, so an
// empty or missing block changes nothing. A bad value is skipped with a warning, never thrown.
//
// Excalidraw 0.18.1's built-in defaults (getDefaultAppState / DEFAULT_ELEMENT_PROPS), for the README:
//   font "Excalifont", strokeColor "#1e1e1e", backgroundColor "transparent", fillStyle "solid",
//   strokeWidth 2, roughness 1, canvasBackground "#ffffff", grid false

// Excalidraw's FONT_FAMILY ids. 4 is unused upstream.
const FONT_IDS = {
  excalifont: 5,
  nunito: 6,
  "comic shanns": 8,
  "lilita one": 7,
  "liberation sans": 9,
  virgil: 1,
  helvetica: 2,
  cascadia: 3,
  // the three buttons in Excalidraw's font picker
  "hand-drawn": 5,
  normal: 6,
  code: 8,
};

const STROKE_WIDTHS = { thin: 1, bold: 2, extrabold: 4 };
const ROUGHNESS = { architect: 0, artist: 1, cartoonist: 2 };
const FILL_STYLES = ["hachure", "cross-hatch", "solid", "zigzag"];
const MAX_STROKE_WIDTH = 32;

// #rgb, #rgba, #rrggbb, #rrggbbaa, or a CSS color keyword such as "transparent" or "white"
const COLOR_PATTERN = /^(#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]+)$/i;

const lookup = (table) => (value) =>
  typeof value === "string" && Object.hasOwn(table, value.trim().toLowerCase())
    ? table[value.trim().toLowerCase()]
    : undefined;

const parseColor = (value) =>
  typeof value === "string" && COLOR_PATTERN.test(value.trim()) ? value.trim() : undefined;

const parseStrokeWidth = (value) => {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 && value <= MAX_STROKE_WIDTH ? value : undefined;
  }
  return lookup(STROKE_WIDTHS)(value);
};

const parseRoughness = (value) => {
  if (typeof value === "number") return [0, 1, 2].includes(value) ? value : undefined;
  return lookup(ROUGHNESS)(value);
};

const parseFillStyle = (value) =>
  typeof value === "string" && FILL_STYLES.includes(value.trim().toLowerCase())
    ? value.trim().toLowerCase()
    : undefined;

const parseBoolean = (value) => (typeof value === "boolean" ? value : undefined);

// config key -> [Excalidraw appState key, parser, what's allowed (for the warning)]
const FIELDS = {
  font: ["currentItemFontFamily", lookup(FONT_IDS), `one of ${Object.keys(FONT_IDS).join(", ")}`],
  strokeColor: ["currentItemStrokeColor", parseColor, 'a color like "#1e1e1e"'],
  backgroundColor: ["currentItemBackgroundColor", parseColor, 'a color like "transparent"'],
  fillStyle: ["currentItemFillStyle", parseFillStyle, `one of ${FILL_STYLES.join(", ")}`],
  strokeWidth: [
    "currentItemStrokeWidth",
    parseStrokeWidth,
    `thin, bold, extraBold or a number above 0, up to ${MAX_STROKE_WIDTH}`,
  ],
  roughness: ["currentItemRoughness", parseRoughness, "architect, artist, cartoonist, 0, 1 or 2"],
  canvasBackground: ["viewBackgroundColor", parseColor, 'a color like "#ffffff"'],
  grid: ["gridModeEnabled", parseBoolean, "true or false"],
};

export const NEW_DRAWING_KEYS = Object.keys(FIELDS);

// [appStateKey, value] for one setting, or { problem } saying why it can't be used.
const parseSetting = (key, value) => {
  if (!Object.hasOwn(FIELDS, key))
    return { problem: `newDrawingDefaults.${key} is not a known setting` };
  const [appStateKey, parse, allowed] = FIELDS[key];
  const parsed = parse(value);
  if (parsed === undefined) {
    return {
      problem: `newDrawingDefaults.${key} = ${JSON.stringify(value)} is invalid (expected ${allowed})`,
    };
  }
  return { entry: [appStateKey, parsed] };
};

// Why one setting can't be used, or null when it's fine (for the launch check in main).
export const newDrawingProblem = (key, value) => parseSetting(key, value).problem ?? null;

// The appState overrides for a new blank drawing, or null when there are none.
export const newDrawingAppState = (raw, warn = console.warn) => {
  if (raw == null) return null;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    warn("[config] newDrawingDefaults should be an object; ignoring it");
    return null;
  }
  const appState = {};
  for (const [key, value] of Object.entries(raw)) {
    const { entry, problem } = parseSetting(key, value);
    if (problem) {
      warn(`[config] ${problem}; using Excalidraw's default`);
      continue;
    }
    appState[entry[0]] = entry[1];
  }
  return Object.keys(appState).length > 0 ? appState : null;
};

// Excalidraw initialData for a blank tab: null (as before) unless the user set something.
export const blankInitialData = (appState) => (appState ? { elements: [], appState } : null);
