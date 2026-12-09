import { serializeAsJSON, hashElementsVersion } from "@excalidraw/excalidraw";

// app-level settings a drawing must not override when loaded
// (.excalidraw files carry appState.theme, but the theme follows View -> Appearance)
const APP_LEVEL_APP_STATE_KEYS = ["theme"];

const stripAppLevelAppState = (appState) => {
  const stripped = { ...appState };
  for (const key of APP_LEVEL_APP_STATE_KEYS) {
    delete stripped[key];
  }
  return stripped;
};

const parseInitialData = (content) => {
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    console.error(
      "[sceneUtils] Likely malformed content in file, failed to parse scene data:",
      err,
    );
    return null;
  }

  const appState = stripAppLevelAppState(parsed.appState || {});
  // check if file has viewport info; if not, trigger scrollToContent on load
  const hasViewport = appState.scrollX != null && appState.scrollY != null;

  return {
    elements: parsed.elements,
    appState,
    files: parsed.files || {},
    ...(!hasViewport && { scrollToContent: true }),
  };
};

// --- Change detection ---

// the parts of appState that serializeAsJSON writes to the file (export: true in excalidraw)
const PERSISTED_APP_STATE_KEYS = ["viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"];

// cheap per-onChange fingerprint of everything a save would persist, except the viewport;
// every element edit (including delete/undo) gets a new versionNonce
const getSceneSnapshot = (elements, appState) => {
  const sceneElements = elements || [];
  const persistedAppState = PERSISTED_APP_STATE_KEYS.map((key) => String(appState?.[key]));
  return {
    key: [hashElementsVersion(sceneElements), ...persistedAppState].join("|"),
    // the viewport a save also writes (see injectViewport), kept apart: moving it isn't an edit
    viewKey: `${appState?.scrollX}|${appState?.scrollY}|${appState?.zoom?.value}`,
    hasContent: sceneElements.some((element) => !element.isDeleted),
  };
};

// --- Serialization ---

// serializeAsJSON pretty-prints with 2 spaces, so the top-level appState key always starts a line
// with exactly 2 spaces; JSON strings can't contain raw newlines, so element text can't match it
const APP_STATE_MARKER = '\n  "appState": {';

const getViewport = (appState) => ({
  scrollX: appState.scrollX ?? 0,
  scrollY: appState.scrollY ?? 0,
  zoom: appState.zoom ?? { value: 1 },
});

// viewport fields as `"key": value` lines indented for a 2nd-level object, without braces
const viewportLines = (viewport) =>
  JSON.stringify(viewport, null, 2)
    .slice(2, -2)
    .split("\n")
    .map((line) => `  ${line}`)
    .join("\n");

// slow path, only if the library's output format ever changes
const injectViewportByReparse = (serialized, viewport) => {
  const data = JSON.parse(serialized);
  data.appState = { ...data.appState, ...viewport };
  return JSON.stringify(data, null, 2);
};

const injectViewport = (serialized, viewport) => {
  const markerIndex = serialized.indexOf(APP_STATE_MARKER);
  if (markerIndex === -1) {
    console.warn("[sceneUtils] Unexpected serializeAsJSON format, re-parsing to add viewport");
    return injectViewportByReparse(serialized, viewport);
  }
  const insertAt = markerIndex + APP_STATE_MARKER.length;
  const isEmptyAppState = serialized[insertAt] === "}";
  const separator = isEmptyAppState ? "\n  " : ",";
  return (
    serialized.slice(0, insertAt) +
    "\n" +
    viewportLines(viewport) +
    separator +
    serialized.slice(insertAt)
  );
};

// --- File layout ---

// Rewrites valid JSON with line breaks only inside the outer two levels: one line per top-level
// key, per element, per image file and per appState key; everything deeper on that line, with no
// indentation. A third smaller than 2-space JSON for a diagram (images barely shrink), and git
// diffs still show one line per changed element. One pass with no parse, so large embedded
// images are copied, never rebuilt. Strings are copied untouched, so text keeps its spaces.
const LINE_DEPTH = 2;
const isSpace = (char) => char === " " || char === "\n" || char === "\r" || char === "\t";

const compactScene = (json) => {
  const out = [];
  let depth = 0;
  let i = 0;
  const nextNonSpace = (from) => {
    let j = from;
    while (j < json.length && isSpace(json[j])) j += 1;
    return json[j];
  };
  while (i < json.length) {
    const char = json[i];
    if (char === '"') {
      // the closing quote is the first one not escaped by an odd run of backslashes
      let end = i;
      for (;;) {
        end = json.indexOf('"', end + 1);
        let backslashes = 0;
        while (json[end - 1 - backslashes] === "\\") backslashes += 1;
        if (backslashes % 2 === 0) break;
      }
      out.push(json.slice(i, end + 1));
      i = end + 1;
    } else if (isSpace(char)) {
      i += 1;
    } else if (char === "{" || char === "[") {
      depth += 1;
      out.push(char);
      const close = char === "{" ? "}" : "]";
      if (nextNonSpace(i + 1) === close) {
        out.push(close);
        depth -= 1;
        i = json.indexOf(close, i + 1) + 1;
      } else {
        if (depth <= LINE_DEPTH) out.push("\n");
        i += 1;
      }
    } else if (char === "}" || char === "]") {
      if (depth <= LINE_DEPTH) out.push("\n");
      depth -= 1;
      out.push(char);
      i += 1;
    } else if (char === ",") {
      out.push(depth <= LINE_DEPTH ? ",\n" : ",");
      i += 1;
    } else {
      out.push(char);
      i += 1;
    }
  }
  out.push("\n");
  return out.join("");
};

// serializeAsJSON strips scrollX, scrollY, and zoom (export: false in excalidraw config).
// They are spliced into its output (no parse/re-stringify of large embedded images)
// so the viewport is persisted across sessions.
// imageFileCache (optional) supplies data for images Excalidraw has lost track of
// (see imageFileCache.js), so a save never writes an image element without its data.
const serializeScene = (sceneElementsRef, appStateRef, excalidrawAPI, imageFileCache) => {
  const appState = appStateRef.current || {};
  const elements = sceneElementsRef.current || [];
  const currentFiles = excalidrawAPI.getFiles();
  const files = imageFileCache ? imageFileCache.withMissing(elements, currentFiles) : currentFiles;
  const serialized = serializeAsJSON(elements, appState, files, "local");
  return compactScene(injectViewport(serialized, getViewport(appState)));
};

export {
  stripAppLevelAppState,
  parseInitialData,
  getSceneSnapshot,
  serializeScene,
  injectViewport,
  compactScene,
};
