import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { serializeAsJSON } from "@excalidraw/excalidraw";
import {
  stripAppLevelAppState,
  parseInitialData,
  getSceneSnapshot,
  serializeScene,
  serializeWhole,
  injectViewport,
  compactScene,
} from "./sceneUtils";
import { cases } from "../../../test/cases.js";

const rectangle = {
  id: "rect-1",
  type: "rectangle",
  x: 10,
  y: 20,
  width: 100,
  height: 50,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  groupIds: [],
  frameId: null,
  roundness: null,
  seed: 1,
  version: 3,
  versionNonce: 123,
  isDeleted: false,
  boundElements: null,
  updated: 1,
  link: null,
  locked: false,
};

const imageFile = {
  mimeType: "image/png",
  dataURL: "data:image/png;base64,iVBORw0KGgo=",
  created: 1,
};

const createExcalidrawAPI = (files = {}) => ({
  getFiles: vi.fn(() => files),
});

beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("parseInitialData", () => {
  cases([
    ["malformed JSON", "{ not json"],
    ["an empty string", ""],
    ["truncated JSON", '{"type":"excalidraw","elements":['],
  ])("returns null and logs for %s", (_label, content) => {
    expect(parseInitialData(content)).toBeNull();
    expect(console.error).toHaveBeenCalledWith(
      "[sceneUtils] Likely malformed content in file, failed to parse scene data:",
      expect.any(SyntaxError),
    );
  });

  it("keeps the saved viewport and does not request scrollToContent", () => {
    const content = JSON.stringify({
      elements: [rectangle],
      appState: { scrollX: 100, scrollY: -50, zoom: { value: 2 }, viewBackgroundColor: "#fff" },
      files: { f1: imageFile },
    });
    expect(parseInitialData(content)).toEqual({
      elements: [rectangle],
      appState: { scrollX: 100, scrollY: -50, zoom: { value: 2 }, viewBackgroundColor: "#fff" },
      files: { f1: imageFile },
    });
  });

  cases([
    ["no viewport fields", { viewBackgroundColor: "#fff" }],
    ["only scrollX", { scrollX: 10 }],
    ["only scrollY", { scrollY: 10 }],
    ["null scroll values", { scrollX: null, scrollY: null }],
  ])("requests scrollToContent when appState has %s", (_label, appState) => {
    const data = parseInitialData(JSON.stringify({ elements: [], appState }));
    expect(data.scrollToContent).toBe(true);
    expect(data.appState).toEqual(appState);
  });
});

describe("getSceneSnapshot", () => {
  cases([
    ["viewBackgroundColor", { viewBackgroundColor: "#000" }],
    ["gridSize", { gridSize: 40 }],
    ["gridStep", { gridStep: 10 }],
    ["gridModeEnabled", { gridModeEnabled: true }],
  ])("changes when persisted appState %s changes", (_label, change) => {
    const base = {
      viewBackgroundColor: "#fff",
      gridSize: 20,
      gridStep: 5,
      gridModeEnabled: false,
    };
    expect(getSceneSnapshot([rectangle], { ...base, ...change }).key).not.toBe(
      getSceneSnapshot([rectangle], base).key,
    );
  });

  cases([
    ["no elements", [], false],
    ["only deleted elements", [{ ...rectangle, isDeleted: true }], false],
    ["one live element", [rectangle], true],
    [
      "a mix of deleted and live",
      [
        { ...rectangle, isDeleted: true },
        { ...rectangle, id: "r2" },
      ],
      true,
    ],
  ])("hasContent is right for %s", (_label, elements, hasContent) => {
    expect(getSceneSnapshot(elements, {}).hasContent).toBe(hasContent);
  });

  it("handles null elements and appState", () => {
    expect(getSceneSnapshot(null, null)).toEqual({
      key: getSceneSnapshot([], {}).key,
      viewKey: getSceneSnapshot([], {}).viewKey,
      hasContent: false,
    });
  });
});

describe("serializeScene", () => {
  it("defaults elements and viewport when both refs are null", () => {
    const output = serializeScene({ current: null }, { current: null }, createExcalidrawAPI());
    const data = JSON.parse(output);
    expect(data.type).toBe("excalidraw");
    expect(data.elements).toEqual([]);
    expect(data.appState.scrollX).toBe(0);
    expect(data.appState.scrollY).toBe(0);
    expect(data.appState.zoom).toEqual({ value: 1 });
  });
});

describe("app-level theme is never taken from a file", () => {
  describe("stripAppLevelAppState", () => {
    it("does not mutate its input", () => {
      const appState = { theme: "dark", scrollX: 1 };
      stripAppLevelAppState(appState);
      expect(appState).toEqual({ theme: "dark", scrollX: 1 });
    });
  });
});

describe("serializeScene single pass", () => {
  const image = { ...rectangle, id: "img-1", type: "image", fileId: "f1", status: "saved" };
  const files = { f1: { ...imageFile, id: "f1" } };

  const scenes = [
    ["empty scene, empty appState", [], {}, {}],
    ["one element, viewport only", [rectangle], { scrollX: 3, scrollY: 4, zoom: { value: 2 } }, {}],
    [
      "persisted appState and an image",
      [rectangle, image],
      {
        scrollX: -1.5,
        scrollY: 2.25,
        zoom: { value: 0.3 },
        viewBackgroundColor: "#abc",
        gridSize: 20,
      },
      files,
    ],
    ["missing viewport fields", [rectangle], { viewBackgroundColor: "#fff" }, {}],
  ];

  cases(scenes)("is smaller than 2-space JSON for %s", (_l, elements, appState, f) => {
    const output = serializeScene(
      { current: elements },
      { current: appState },
      createExcalidrawAPI(f),
    );
    expect(output.length).toBeLessThan(JSON.stringify(JSON.parse(output), null, 2).length);
    expect(output.endsWith("}\n")).toBe(true);
  });

  it("relies on serializeAsJSON still stripping the viewport (library contract)", () => {
    const raw = JSON.parse(
      serializeAsJSON([rectangle], { scrollX: 1, scrollY: 2, zoom: { value: 3 } }, {}, "local"),
    );
    expect(raw.appState).not.toHaveProperty("scrollX");
    expect(raw.appState).not.toHaveProperty("scrollY");
    expect(raw.appState).not.toHaveProperty("zoom");
  });
});

describe("serializeScene keeps unchanged elements' lines", () => {
  const arrow = {
    ...rectangle,
    id: "arrow-1",
    type: "arrow",
    points: [
      [0, 0],
      [40, 10],
    ],
    lastCommittedPoint: [40, 10],
    startBinding: { elementId: "rect-1", focus: 0, gap: 6 },
    endBinding: null,
    versionNonce: 7,
  };
  const line = { ...arrow, id: "line-1", type: "line", versionNonce: 8 };
  const text = {
    ...rectangle,
    id: "text-1",
    type: "text",
    text: 'two\nlines, "quoted" \\ and {braces} [1, 2]  ',
    versionNonce: 9,
  };
  const image = { ...rectangle, id: "image-1", type: "image", fileId: "file-1", versionNonce: 10 };
  const gone = { ...rectangle, id: "gone-1", isDeleted: true, versionNonce: 11 };
  const goneImage = { ...image, id: "image-2", fileId: "file-2", isDeleted: true };
  const files = {
    "file-1": { id: "file-1", mimeType: "image/png", dataURL: "data:image/png;base64,AA==" },
    "file-2": { id: "file-2", mimeType: "image/png", dataURL: "data:image/png;base64,BB==" },
    // a file no element uses
    12: { id: "12", mimeType: "image/png", dataURL: "data:image/png;base64,CC==" },
  };
  const appState = { scrollX: 3, scrollY: -4, zoom: { value: 2 }, viewBackgroundColor: "#fff" };
  const save = (elements, state = appState, images = files) =>
    serializeScene({ current: elements }, { current: state }, createExcalidrawAPI(images));

  it("writes exactly what serializing the whole scene writes", () => {
    const scenes = [
      [],
      [rectangle],
      [gone],
      [rectangle, arrow, line, text, image, gone, goneImage],
      [image, { ...image, id: "image-3" }, { ...image, id: "image-4", fileId: "12" }],
    ];
    for (const elements of scenes) {
      for (const state of [appState, {}]) {
        expect(save(elements, state)).toBe(serializeWhole(elements, state, files));
        // and again, now from the kept lines
        expect(save(elements, state)).toBe(serializeWhole(elements, state, files));
      }
    }
  });

  it("turns only the changed element into JSON again", () => {
    const elements = [rectangle, { ...text }, { ...arrow }];
    save(elements);
    const stringify = vi.spyOn(JSON, "stringify");
    const edited = [rectangle, elements[1], { ...elements[2], x: 99, versionNonce: 70 }];
    const output = save(edited);
    const written = stringify.mock.calls.map(([value]) => value?.id).filter(Boolean);
    stringify.mockRestore();
    expect(written).toEqual(["arrow-1"]);
    expect(output).toBe(serializeWhole(edited, appState, files));
  });

  it("writes an element changed in place, as Excalidraw changes one being dragged", () => {
    const moving = { ...rectangle };
    save([moving]);
    moving.x = 500;
    moving.versionNonce = 124;
    expect(JSON.parse(save([moving])).elements[0].x).toBe(500);
  });

  it("writes an image's data again when its file changes", () => {
    const file = { ...files["file-1"] };
    save([image], appState, { "file-1": file });
    file.dataURL = "data:image/png;base64,ZZ==";
    expect(JSON.parse(save([image], appState, { "file-1": file })).files["file-1"].dataURL).toBe(
      "data:image/png;base64,ZZ==",
    );
    const replaced = { "file-1": { ...file, mimeType: "image/jpeg", lastRetrieved: 5 } };
    expect(save([image], appState, replaced)).toBe(serializeWhole([image], appState, replaced));
  });

  it("saves the whole scene the old way if serializeAsJSON's output changes shape", () => {
    const original = JSON.stringify;
    // no "elements" list where the kept lines would go
    const stringify = vi
      .spyOn(JSON, "stringify")
      .mockImplementation((value, ...rest) =>
        value?.type === "excalidraw" && rest.length
          ? original({ ...value, elements: undefined, items: value.elements }, ...rest)
          : original(value, ...rest),
      );
    const output = save([rectangle]);
    stringify.mockRestore();
    expect(JSON.parse(output).items).toHaveLength(1);
  });
});

describe("compactScene", () => {
  const pretty = (data) => JSON.stringify(data, null, 2);

  it("leaves text inside strings alone: spaces, quotes, backslashes, newlines, brackets", () => {
    const texts = [
      "  two  spaces ",
      'a "quoted" word',
      "back\\slash\\",
      "line\nbreak\ttab",
      "{ [ , ] }",
      'ends with \\"',
    ];
    const data = { elements: texts.map((text, i) => ({ id: `t${i}`, text })) };
    expect(JSON.parse(compactScene(pretty(data)))).toEqual(data);
  });
});

describe("injectViewport", () => {
  const viewport = { scrollX: 1, scrollY: 2, zoom: { value: 3 } };

  it("adds the viewport to an empty appState", () => {
    const serialized = JSON.stringify({ type: "excalidraw", appState: {}, files: {} }, null, 2);
    const output = injectViewport(serialized, viewport);
    expect(JSON.parse(output).appState).toEqual(viewport);
    expect(output).toBe(JSON.stringify(JSON.parse(output), null, 2));
  });

  it("falls back to re-parsing (and warns) if the format is not what serializeAsJSON produces", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const compact = JSON.stringify({ type: "excalidraw", appState: { gridSize: 20 } });
    const output = injectViewport(compact, viewport);
    expect(JSON.parse(output).appState).toEqual({ gridSize: 20, ...viewport });
    expect(output).toBe(JSON.stringify(JSON.parse(output), null, 2));
    expect(warn).toHaveBeenCalledTimes(1);
  });
});
