import {
  CaptureUpdateAction,
  exportToSvg,
  getCommonBounds,
  serializeAsJSON,
} from "@excalidraw/excalidraw";
import { embedSceneInPng } from "../utils/pngScene.js";
import { MAX_TABS } from "../../../electron/tabSession.js";
import { renderLatex } from "../math/latex.js";
import { renderPlot } from "../math/plot.js";
import { renderCode } from "../code/codeBlock.js";
import { normalizeTable, renderTable, tableText } from "../table/dataTable.js";
import { tableFontCss } from "../table/tableFonts.js";
import {
  insertCode,
  insertDataTable,
  insertFormula,
  insertGraph,
  insertPicture,
  isCodeBlock,
  isDataTable,
  isFormula,
  isGraph,
  replaceCode,
  replaceDataTable,
  replaceFormula,
  replaceGraph,
} from "../math/formulaScene.js";
import { tabLabel } from "../tabs/tabModel";
import { withRoomForData } from "../slides/slideModel";
import {
  addElements,
  arrangeSlides,
  updateSlides,
  deleteElements,
  drawDiagram,
  drawTable,
  outlineDrawing,
  keepSlidesClear,
  putOnSlide,
  summarizeElements,
  tidyDrawing,
  updateElements,
} from "./sceneOps";
import { displaySize, imageNote, loadImage } from "./imageInsert";
import { fileLink } from "../../../shared/videoLink.mjs";
import { probeVideo } from "../video/probeVideo";
import { FALLBACK_VIDEO_SIZE, insertVideo, isVideo } from "../video/videoScene";
import { playbackOf } from "../video/videoPlayback";
import { describeSelection, describeView, idsInView, selectionScopeIds } from "./selection";

// Runs one request from an assistant (relayed by main over IPC) against this window's tabs.
// Tab ids here are this window's own ("tab-3"); main adds the window prefix.
//
// ctx: {
//   getSession(): { tabs, activeId }
//   waitForApi(tabId): Promise<ExcalidrawImperativeAPI>   resolves once the tab's canvas is ready
//   addTab(): string | null                               id of a blank tab, reused or new; null
//                                                         at the tab cap
//   isEmptyTab(tab): boolean                              Untitled, with nothing drawn in it
//   closeTab(tabId): void                                 closes it without asking the user
//   openPath(filePath): Promise<string | null>            id of the tab showing that file;
//                                                         throws TAB_LIMIT_ERROR when the window is full
//   saveTabTo(tabId, filePath): Promise<string | null>     Save As without a dialog: the path, or
//                                                         null if it could not be written
//   markAssistantEdit(tabId, ids): void                      flashes the marker on the tab
//                                                         and outlines ids once the user sees it
//   exportPng?(api): Promise<string>                      base64 PNG (injectable for tests)
//   tableFonts?(text): Promise<string>                    @font-face rules for a table picture
//                                                         (injectable for tests)
//   getConfig?(): object | null                           config.json, as the app read it
//   loadImage?(data, mimeType, { maxSide? }): Promise<{ file, width, height }>   an image file
//                                                         made ready for the drawing (for tests)
// }

// What an assistant is told when a full window can't take another tab. Nothing is replaced.
export const TAB_LIMIT_ERROR = `This window already has ${MAX_TABS} tabs, the most it can hold. Ask the user to close a tab, or work in one that is already open.`;

const describeTab = (tab, activeId) => ({
  tabId: tab.id,
  name: tabLabel(tab.filePath ?? tab.initialFilePath),
  // a drawing opened from a PNG or SVG is an unsaved copy: it is never written to the image
  filePath: drawingPath(tab.filePath ?? tab.initialFilePath ?? null),
  unsaved: Boolean(tab.dirty),
  active: tab.id === activeId,
});

const round = (value) => Math.round(value * 100) / 100;
const drawingPath = (filePath) => (/\.(png|svg)$/i.test(filePath ?? "") ? null : filePath);

// Where a new formula, graph or code block goes when a slide is named for it. One that is
// redrawn stays where it is.
const onSlide = ({ frameId, replace, x, y }) =>
  frameId === undefined || replace !== undefined
    ? undefined
    : { frameId, below: x === undefined && y === undefined };

// Puts a new or redrawn formula, graph or code block into the scene as one undo step.
// With `on`, a new one goes on that slide: where x/y say, or else under what the slide holds.
const placeMathImage = (ctx, api, tab, result, on) => {
  if (result.file) api.addFiles([result.file]);
  const placed =
    on?.frameId === undefined
      ? result.elements
      : putOnSlide(result.elements, result.element.id, on.frameId, on.below);
  // a slide that grew to hold it doesn't stay lying over the next one
  const anchor = slideInView(api);
  const clear = keepSlidesClear(placed, [result.element.id]);
  applyScene(api, clear.elements);
  if (clear.arranged) followSlide(api, anchor);
  ctx.markAssistantEdit(tab.id, [result.element.id]);
  const { id, width, height } = result.element;
  return {
    tabId: tab.id,
    id,
    width: round(width),
    height: round(height),
    ...inViewOf(api, [id]),
    ...(clear.arranged && { arranged: true }),
  };
};

// Whether the user can see any of these elements now. An edit never moves their view, so this
// is how an assistant knows that showing it takes a fit_view.
const inViewOf = (api, ids) => {
  const seen = new Set(idsInView(api.getSceneElements(), api.getAppState()));
  return { inView: ids.some((id) => seen.has(id)) };
};

// What only the running app knows about each video: where the user is in it (they pause on what
// they mean, and say "this"), and whether its file has gone, so an assistant doesn't point the
// user at an empty box.
const describeVideos = async (ctx, elements, summaries, drawingFile) => {
  const locate = ctx.locateVideo ?? window.electronAPI?.locateVideo;
  await Promise.all(
    summaries
      .filter((summary) => summary.video)
      .map(async (summary) => {
        Object.assign(summary.video, (ctx.playbackOf ?? playbackOf)(summary.id));
        if (!locate) return;
        const located = await locate({
          link: fileLink(summary.video.path),
          relativePath: elements.find((element) => element.id === summary.id)?.customData?.video
            ?.relativePath,
          drawingPath: drawingFile ?? undefined,
        }).catch(() => null);
        if (located && located.status !== "ok") summary.video.missing = true;
      }),
  );
};

// The moments view_video_frames shows: `count` of them, `step` seconds apart, around `at`.
const MAX_VIDEO_FRAMES = 6;
const momentsAround = (at, count, step) => {
  const first = at - Math.floor((count - 1) / 2) * step;
  const moments = Array.from({ length: count }, (_, index) =>
    Math.max(0, Math.round((first + index * step) * 10) / 10),
  );
  return [...new Set(moments)];
};

const resolveTab = (ctx, tabId) => {
  const session = ctx.getSession();
  if (!session) throw new Error("This window is still loading.");
  const id = tabId ?? session.activeId;
  const tab = session.tabs.find((candidate) => candidate.id === id);
  if (!tab) throw new Error(`No tab with id "${tabId}". Call list_tabs for the open tabs.`);
  return { tab, session };
};

// The longest side of view_drawing_image's preview, which an assistant reads as an image.
const PREVIEW_MAX_SIDE = 1600;
// One slide, sent back with every draw: enough to read its labels, at half the cost.
const SLIDE_PREVIEW_MAX_SIDE = 1100;
// The longest side of an exported PNG: sharp in a README or on a slide, without a wide
// diagram at scale 2 becoming an 8000-pixel file.
const EXPORT_MAX_SIDE = 4096;

// Renders the drawing through Excalidraw's SVG export, which (unlike its PNG export) cuts
// arrow lines around their labels the way the canvas does. PNGs are drawn from that SVG.
// Returns { data, width, height }: base64 for PNG, SVG markup for SVG. With embedScene, the
// file also carries the drawing (as Excalidraw's "Embed scene" does), so it opens as a drawing.
const defaultRenderDrawing = async (
  api,
  {
    format = "png",
    scale = 1,
    maxSide = null,
    background = true,
    dark = false,
    embedScene = false,
    elements = api.getSceneElements(),
  } = {},
) => {
  if (elements.length === 0) throw new Error("The drawing is empty.");
  const appState = api.getAppState();
  const files = api.getFiles();
  const svg = await exportToSvg({
    elements,
    appState: {
      ...appState,
      exportBackground: background,
      exportWithDarkMode: dark,
      exportEmbedScene: embedScene && format === "svg",
    },
    files,
    exportPadding: 24,
  });
  const width = Number(svg.getAttribute("width"));
  const height = Number(svg.getAttribute("height"));
  const markup = new XMLSerializer().serializeToString(svg);
  if (format === "svg") return { data: markup, width, height };

  const factor = maxSide ? Math.min(scale, maxSide / Math.max(width, height)) : scale;
  const url = URL.createObjectURL(new Blob([markup], { type: "image/svg+xml" }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(width * factor);
    canvas.height = Math.round(height * factor);
    canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
    const png = canvas.toDataURL("image/png").split(",")[1];
    return {
      data: embedScene
        ? embedSceneInPng(png, serializeAsJSON(elements, appState, files, "local"))
        : png,
      width: canvas.width,
      height: canvas.height,
    };
  } finally {
    URL.revokeObjectURL(url);
  }
};

// Excalidraw loads its hand-drawn font only when a drawing first uses it, and text measured
// before then gets the narrower fallback font's width: labels come out clipped and arrow
// lines run through them. So the font, with the glyphs this request uses, loads first.
const loadDrawingFonts = async (sampleText) => {
  if (!document.fonts?.load) return;
  try {
    // the three fonts an assistant can pick: hand-drawn, normal and code
    // asking whether a font is ready costs nothing, where loading one that already is takes
    // a turn of the event loop each time: only what is missing is loaded
    const sample = sampleText || "Aa";
    const missing = ["Excalifont", "Nunito", "Comic Shanns"]
      .map((family) => `20px ${family}`)
      .filter((font) => !document.fonts.check?.(font, sample));
    if (missing.length === 0) return;
    await Promise.all(missing.map((font) => document.fonts.load(font, sample)));
  } catch (err) {
    console.warn("[mcp] Could not preload the drawing font:", err);
  }
};

// A picture's own size in pixels, as the browser reads it (an SVG's is its width and height).
const imageSize = (dataURL) =>
  new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => resolve(null);
    image.src = dataURL;
  });

// One undoable step, so ⌘Z takes back exactly what an assistant did in this call.
const applyScene = (api, elements) => {
  api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
};

// changed(result) names the elements to outline for the user: what an assistant added or edited,
// not the shapes an arrow merely got bound to.
// A text box the user has open keeps its own copy of the words and writes it back when it
// closes, over anything put in the element meanwhile. A change to that element would be
// reported as made and then be gone, so it is refused: what the user is typing stands.
const refuseIfTyping = (api, next) => {
  const open = api.getAppState().editingTextElement;
  if (!open) return;
  const now = api.getSceneElementsIncludingDeleted().find((element) => element.id === open.id);
  if (!now || now === next.find((element) => element.id === open.id)) return;
  const where = now.containerId ? `the label of "${now.containerId}"` : `"${now.id}"`;
  throw new Error(
    `The user is typing in ${where}, so nothing was changed. Leave it to them, or ask them to click away from it and then try again.`,
  );
};

const editTab = async (ctx, tabId, edit, params, changed = () => []) => {
  const { tab } = resolveTab(ctx, tabId);
  const api = await ctx.waitForApi(tab.id);
  await (ctx.loadFonts ?? loadDrawingFonts)(JSON.stringify(params ?? {}));
  const result = edit(api.getSceneElementsIncludingDeleted());
  refuseIfTyping(api, result.elements);
  applyScene(api, result.elements);
  ctx.markAssistantEdit(tab.id, changed(result));
  return { api, tab, result };
};

// Share of the window the content may fill: Excalidraw's own fit counts the strip under the
// floating toolbar as free, so a drawing that "fits" can have its top hidden by the toolbar.
const VIEW_MARGIN = 0.85;

// Excalidraw's properties panel floats over the left of the canvas while something is selected
// or a drawing tool is picked: its width with the gap either side of it. What is fitted goes
// beside it, not under it.
const PROPERTIES_PANEL = 232;
const TOOLS_WITHOUT_PROPERTIES = new Set(["selection", "hand", "eraser", "laser", "lasso"]);
const coveredOnTheLeft = (state) => {
  const selected = Object.values(state.selectedElementIds ?? {}).some(Boolean);
  const drawing = state.activeTool && !TOOLS_WITHOUT_PROPERTIES.has(state.activeTool.type);
  if (state.viewModeEnabled || state.zenModeEnabled || !(selected || drawing)) return 0;
  // never more than a narrow window can spare
  return Math.min(PROPERTIES_PANEL, Math.max(0, state.width / 3));
};

// Scrolls and zooms so the elements fit inside the margin, never zooming in past 100% (one
// small box shouldn't fill the screen), clear of the properties panel when it is showing.
export const fitCamera = (api, elements) => {
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const state = api.getAppState();
  const left = coveredOnTheLeft(state);
  const room = Math.min(
    Math.max(state.width - left, 1) / Math.max(x2 - x1, 1),
    state.height / Math.max(y2 - y1, 1),
  );
  api.scrollToContent(elements, {
    fitToViewport: true,
    viewportZoomFactor: Math.min(VIEW_MARGIN, 1 / room),
    ...(left > 0 && { canvasOffsets: { left } }),
    animate: true,
  });
};

// The slide the user is looking at: the one under the middle of the window, or nearest to it.
const slideInView = (api) => {
  const { scrollX, scrollY, zoom, width, height } = api.getAppState();
  const x = width / 2 / zoom.value - scrollX;
  const y = height / 2 / zoom.value - scrollY;
  const away = (frame) =>
    Math.hypot(
      Math.max(frame.x - x, 0, x - frame.x - frame.width),
      Math.max(frame.y - y, 0, y - frame.y - frame.height),
    );
  const frames = api.getSceneElements().filter((element) => element.type === "frame");
  const [nearest] = frames.sort((a, b) => away(a) - away(b));
  return nearest ? { id: nearest.id, x: nearest.x, y: nearest.y } : null;
};

// Arranging moves slides, not the user: the view goes along with the slide they were looking
// at, at the same zoom, so it stays where it was on screen and the canvas doesn't jump.
const followSlide = (api, anchor) => {
  const now = anchor && api.getSceneElements().find((element) => element.id === anchor.id);
  if (!now || (now.x === anchor.x && now.y === anchor.y)) return;
  const { scrollX, scrollY } = api.getAppState();
  api.updateScene({
    appState: { scrollX: scrollX - (now.x - anchor.x), scrollY: scrollY - (now.y - anchor.y) },
    captureUpdate: CaptureUpdateAction.NEVER,
  });
};

// Ids an assistant can use: shapes, text and arrows, not the label text Excalidraw binds to them.
const idsOf = (added) => added.filter((element) => !element.containerId).map((e) => e.id);

// Where a slide is in the deck: the slide before it, its section, and whether it is skipped.
const placeOf = (api, frameId) => {
  const { slides } = outlineDrawing(api.getSceneElements());
  const at = slides.findIndex((slide) => slide.id === frameId);
  if (at < 0) return {};
  const { section, skipped } = slides[at];
  return {
    after: slides[at - 1]?.id ?? null,
    ...(section && { section }),
    ...(skipped && { skipped }),
  };
};

// What a drawn slide says back: its frame id (to look at it or redraw it), how its parts are
// named.
// It comes with a picture of the slide, so what was drawn is seen without another call.
const slideReply = async (ctx, { api, tab, arranged }, frameId, part, image) => {
  const reply = {
    tabId: tab.id,
    slide: frameId,
    ids: `${frameId}:${part}`,
    ...placeOf(api, frameId),
    ...inViewOf(api, [frameId]),
    ...(arranged && { arranged: true }),
  };
  if (image === false) return reply;
  try {
    const { data } = await (ctx.renderDrawing ?? defaultRenderDrawing)(api, {
      format: "png",
      scale: 2,
      maxSide: SLIDE_PREVIEW_MAX_SIDE,
      elements: withContents(api.getSceneElements(), [frameId]),
    });
    return { ...reply, image: data, mimeType: "image/png" };
  } catch (err) {
    // the slide is drawn either way
    console.warn("[mcp] Could not render the slide:", err);
    return reply;
  }
};

// A slide drawn straight into its place in the deck: after a slide or in a section, with the
// deck arranged around it, all in the one undo step. Without either it is drawn last, beside
// what is there, and nothing else moves.
const drawInDeck = async (ctx, tabId, { after, section, skip }, draw, params) => {
  const placing = after !== undefined || section !== undefined || skip !== undefined;
  return editDeck(
    ctx,
    tabId,
    (scene) => {
      const drawn = draw(scene);
      if (!placing) return drawn;
      if (!drawn.frameId) throw new Error("Only a slide has a place in the deck: give a title.");
      // in a section that is already there, it goes after that section's last slide
      const others = outlineDrawing(scene).slides.filter((slide) => slide.id !== drawn.frameId);
      const lastOf = others.findLast((slide) => section !== undefined && slide.section === section);
      const placed = updateSlides(drawn.elements, {
        slides: [{ id: drawn.frameId, after: after ?? lastOf?.id, section, skip }],
      });
      return { ...drawn, elements: arrangeSlides(placed.elements).elements, arranged: true };
    },
    params,
    (result) => idsOf(result.added),
  );
};

// An edit to a deck, as one undo step. If it leaves a slide lying over another (a slide that
// grew, or was drawn where one is), the deck is arranged in the same step and `arranged` says
// so: other slides have moved, and the view has gone along with the slide the user was on.
const editDeck = async (ctx, tabId, edit, params, changed) => {
  await makeRoomForSlideData(ctx, tabId);
  const { tab: target } = resolveTab(ctx, tabId);
  const anchor = slideInView(await ctx.waitForApi(target.id));
  let arranged = false;
  const done = await editTab(
    ctx,
    tabId,
    (scene) => {
      const result = edit(scene);
      const clear = keepSlidesClear(result.elements, changed(result));
      arranged = clear.arranged || result.arranged === true;
      return { ...result, elements: clear.elements };
    },
    params,
    changed,
  );
  if (arranged) followSlide(done.api, anchor);
  return { ...done, arranged };
};

const sectionOfSlide = (elements, id) => {
  const section = elements.find((element) => element.id === id)?.customData?.slide?.section;
  return section ? { section } : {};
};

// Slide data (order, section, skipped) is new data on a frame, which undo can only take back if
// the frame had room for it beforehand (see slideModel).
const makeRoomForSlideData = async (ctx, tabId) => {
  const { tab } = resolveTab(ctx, tabId);
  const api = await ctx.waitForApi(tab.id);
  const before = api.getSceneElementsIncludingDeleted();
  const roomy = withRoomForData(before);
  if (roomy !== before) {
    api.updateScene({ elements: roomy, captureUpdate: CaptureUpdateAction.NEVER });
  }
};

const READ_SCOPES = ["all", "outline", "selection", "view"];

// What a read says about the drawing, with what it lists. `selection` is always ids, and each
// of them is described once: in `elements` when it is listed there, in `references` when not.
const withElements = (about, elements, rest) => {
  const { selection, selectedCount, ...before } = about;
  const listed = new Set((elements ?? []).map((element) => element.id));
  const references = selection.filter((selected) => !listed.has(selected.id));
  return {
    ...before,
    selection: selection.map((selected) => selected.id),
    ...(selectedCount && { selectedCount }),
    ...(references.length > 0 && { references }),
    ...rest,
    ...(elements && { elements }),
  };
};
// Past this many elements a full listing is tens of thousands of tokens, most of it unread.
const READ_ALL_LIMIT = 250;
// Below this share of full size, text in a preview can't be read.
const READABLE_SCALE = 0.4;

// The given elements, and for a frame everything in it (with shape labels).
const withContents = (elements, ids) => {
  const wanted = new Set(ids);
  const picked = elements.filter(
    (element) => wanted.has(element.id) || wanted.has(element.frameId),
  );
  const pickedIds = new Set(picked.map((element) => element.id));
  return elements.filter(
    (element) => pickedIds.has(element.id) || pickedIds.has(element.containerId),
  );
};

const handlers = {
  list_tabs: async (ctx) => {
    const session = ctx.getSession();
    if (!session) return { tabs: [] };
    return {
      tabs: session.tabs.map((tab) => ({
        ...describeTab(tab, session.activeId),
        ...(ctx.isEmptyTab(tab) && { empty: true }),
      })),
    };
  },

  // The elements, plus what the user has selected and what the window shows, so "explain
  // this" needs no ids. scope "selection" or "view" reads just that part of a big drawing.
  read_drawing_json: async (ctx, { tabId, scope = "all", ids, find } = {}) => {
    if (!READ_SCOPES.includes(scope)) {
      throw new Error(`Unknown scope "${scope}": use ${READ_SCOPES.join(", ")}.`);
    }
    const { tab, session } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    const elements = api.getSceneElementsIncludingDeleted();
    const appState = api.getAppState();
    const summaries = summarizeElements(elements);
    await describeVideos(ctx, elements, summaries, drawingPath(tab.filePath ?? null));
    // The slide on screen while presenting, or picked in the Slides panel: "this slide", when
    // nothing on the canvas is selected.
    const panelSlide = summaries.find(
      (summary) => summary.type === "frame" && summary.id === api.getCurrentSlideId?.(),
    );
    const about = {
      ...describeTab(tab, session.activeId),
      ...describeSelection(elements, summaries, appState),
      slide: panelSlide
        ? {
            id: panelSlide.id,
            title: panelSlide.label ?? "",
            ...sectionOfSlide(elements, panelSlide.id),
          }
        : null,
      view: describeView(elements, appState),
    };
    if (Array.isArray(ids) && ids.length) {
      const wanted = new Set(withContents(api.getSceneElements(), ids).map((e) => e.id));
      if (wanted.size === 0) throw new Error("None of those ids are in the drawing.");
      return withElements(
        about,
        summaries.filter((summary) => wanted.has(summary.id)),
        { ids },
      );
    }
    // Finding something by its words, in a drawing of any size; frameId says which slide.
    if (typeof find === "string" && find.trim()) {
      const needle = find.trim().toLowerCase();
      const found = summaries.filter((summary) =>
        (summary.text ?? summary.label ?? "").toLowerCase().includes(needle),
      );
      // each hit's slide by name, so that no outline is needed to say where it is
      const on = new Set(found.map((summary) => summary.frameId ?? summary.id));
      const slides = summaries
        .filter((summary) => summary.type === "frame" && on.has(summary.id))
        .map((summary) => ({ id: summary.id, title: summary.label ?? "" }));
      return { ...withElements(about, found, { find }), ...(slides.length && { slides }) };
    }
    // A big drawing is read slide by slide: the outline first, then the slide that matters.
    const tooMany = scope === "all" && summaries.length > READ_ALL_LIMIT;
    if (scope === "outline" || tooMany) {
      return withElements(about, null, {
        scope: "outline",
        ...(tooMany && {
          note:
            `This drawing has ${summaries.length} elements, too many to list at once. Here ` +
            "are its slides: read one with ids: [its id], or use scope selection or view.",
        }),
        ...outlineDrawing(elements),
      });
    }
    let shown = summaries;
    if (scope !== "all") {
      let scoped = new Set(
        scope === "selection"
          ? selectionScopeIds(elements, appState)
          : idsInView(elements, appState),
      );
      // nothing selected on the canvas: the slide picked in the panel is what "this" means
      if (scope === "selection" && scoped.size === 0 && panelSlide) {
        scoped = new Set(withContents(api.getSceneElements(), [panelSlide.id]).map((e) => e.id));
      }
      shown = summaries.filter((summary) => scoped.has(summary.id));
    }
    // A deck read whole also says what is wrong with it, as its outline does, so that checking
    // one takes no second read.
    const { slides, ...checks } = outlineDrawing(elements);
    return {
      ...withElements(about, shown, scope !== "all" && { scope }),
      ...(scope === "all" && slides.length > 0 && checks),
    };
  },

  // The whole drawing, or with ids just those elements (a frame id: that slide), so that one
  // slide of a large drawing fills the picture and its text can be read.
  view_drawing_image: async (ctx, { tabId, ids } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    const live = api.getSceneElements();
    const part = Array.isArray(ids) && ids.length ? withContents(live, ids) : null;
    if (part && part.length === 0) throw new Error("None of those ids are in the drawing.");
    const { data } = await (ctx.renderDrawing ?? defaultRenderDrawing)(api, {
      format: "png",
      scale: 2,
      maxSide: PREVIEW_MAX_SIDE,
      ...(part && { elements: part }),
    });
    const result = { tabId: tab.id, image: data, mimeType: "image/png" };
    const shown = part ?? live;
    if (shown.length) {
      const [x1, y1, x2, y2] = getCommonBounds(shown);
      const scale = PREVIEW_MAX_SIDE / Math.max(x2 - x1, y2 - y1, 1);
      if (scale < READABLE_SCALE) {
        const slides = outlineDrawing(live).slides.map(({ id, title }) => ({ id, title }));
        result.note =
          `Shown at ${Math.round(scale * 100)}% of full size, too small to read text. ` +
          (slides.length
            ? "Pass ids: [a slide's id] to look at one slide."
            : "Pass ids to look at part of it.");
        if (slides.length) result.slides = slides;
      }
    }
    return result;
  },

  // Renders the image; main writes it (electron/mcpExport.js; the window has no file access).
  export_image: async (ctx, { tabId, format = "png", scale = 2, background, darkMode } = {}) => {
    const { tab: requested } = resolveTab(ctx, tabId);
    // a background tab learns its saved path when it loads, so load it before asking
    const api = await ctx.waitForApi(requested.id);
    const tab = ctx.getSession().tabs.find((item) => item.id === requested.id) ?? requested;
    if (!tab.filePath) {
      throw new Error("Save this drawing first (⌘S): images are named after its file.");
    }
    const rendered = await (ctx.renderDrawing ?? defaultRenderDrawing)(api, {
      format,
      scale,
      maxSide: EXPORT_MAX_SIDE,
      background: background ?? true,
      dark: darkMode ?? false,
      embedScene: true,
    });
    return { tabId: tab.id, drawingPath: tab.filePath, format, ...rendered };
  },

  add_elements: async (ctx, { tabId, elements, placement } = {}) => {
    const { api, tab, result, arranged } = await editDeck(
      ctx,
      tabId,
      // where the caller said: only "auto" moves a drawing clear of what is already there
      (scene) => addElements(scene, elements, { placement: placement ?? "exact" }),
      elements,
      (done) => idsOf(done.added),
    );
    const addedIds = idsOf(result.added);
    return {
      tabId: tab.id,
      addedIds,
      ...inViewOf(api, addedIds),
      ...(arranged && { arranged: true }),
    };
  },

  // With a title the diagram is one slide; the reply names its frame, which is what to pass
  // as `replace` to redraw it and as `ids` to look at it.
  draw_diagram: async (
    ctx,
    {
      tabId,
      nodes,
      edges,
      direction,
      groups,
      title,
      replace,
      continues,
      after,
      section,
      skip,
      image,
    } = {},
  ) => {
    const done = await drawInDeck(
      ctx,
      tabId,
      { after, section, skip },
      (scene) => drawDiagram(scene, { nodes, edges, direction, groups, title, replace, continues }),
      { nodes, edges, groups, title },
    );
    const { api, tab, result } = done;
    if (result.frameId) return slideReply(ctx, done, result.frameId, "<node id>", image);
    const addedIds = idsOf(result.added);
    return { tabId: tab.id, addedIds, ...inViewOf(api, addedIds) };
  },

  // Moves whole slides, so it is one undo step like any edit.
  // Arranging is also tidying: labels that stick out are placed again and what lies loose on a
  // slide is put in its frame, in the same undo step. A drawing without slides is tidied too.
  arrange_slides: async (ctx, { tabId, order, rows, perRow, gap } = {}) => {
    await makeRoomForSlideData(ctx, tabId);
    const { tab: target } = resolveTab(ctx, tabId);
    const anchor = slideInView(await ctx.waitForApi(target.id));
    const { api, tab, result } = await editTab(
      ctx,
      tabId,
      (scene) => {
        const tidy = tidyDrawing(scene);
        const asked = order !== undefined || rows !== undefined;
        if (tidy.slides === 0 && !asked) return { ...tidy, ids: [] };
        return { ...tidy, ...arrangeSlides(tidy.elements, { order, rows, perRow, gap }) };
      },
      null,
      (done) => [...done.ids, ...done.refit, ...done.framed],
    );
    followSlide(api, anchor);
    // what is still wrong afterwards, so that no second read is needed to know it worked
    const { overlaps, overflow } = outlineDrawing(api.getSceneElements());
    return {
      tabId: tab.id,
      order: result.ids,
      ...(result.refit.length && { refit: result.refit }),
      ...(result.framed.length && { framed: result.framed }),
      overlaps,
      overflow,
    };
  },

  update_slides: async (ctx, { tabId, slides, sections } = {}) => {
    await makeRoomForSlideData(ctx, tabId);
    const { api, tab } = await editTab(
      ctx,
      tabId,
      (scene) => updateSlides(scene, { slides, sections }),
      null,
      (done) => done.ids,
    );
    return {
      tabId: tab.id,
      slides: outlineDrawing(api.getSceneElements()).slides.map(
        ({ id, title, section, skipped, titleSlide }) => ({
          id,
          title,
          section,
          skipped,
          titleSlide,
        }),
      ),
    };
  },

  draw_table: async (
    ctx,
    { tabId, columns, rows, title, replace, after, section, skip, image } = {},
  ) => {
    const done = await drawInDeck(
      ctx,
      tabId,
      { after, section, skip },
      (scene) => drawTable(scene, { columns, rows, title, replace }),
      { columns, rows, title },
    );
    return slideReply(ctx, done, done.result.frameId, "r<row>c<column>", image);
  },

  update_elements: async (ctx, { tabId, updates } = {}) => {
    if (!Array.isArray(updates) || updates.length === 0) throw new Error("No updates given.");
    const updatedIds = updates.map((update) => update.id);
    // A crop is kept in the picture's own pixels, which only the picture itself says: it is
    // measured here, before the edit, for each picture cropped for the first time.
    if (updates.some((update) => update.crop !== undefined && update.crop !== "none")) {
      const { tab: target } = resolveTab(ctx, tabId);
      const api = await ctx.waitForApi(target.id);
      const scene = api.getSceneElements();
      const files = api.getFiles();
      updates = await Promise.all(
        updates.map(async (update) => {
          const image = scene.find((element) => element.id === update.id);
          if (update.crop === undefined || update.crop === "none") return update;
          if (image?.type !== "image" || image.crop) return update;
          const dataURL = files[image.fileId]?.dataURL;
          const naturalSize = dataURL ? await (ctx.imageSize ?? imageSize)(dataURL) : null;
          return { ...update, naturalSize };
        }),
      );
    }
    const { api, tab, arranged } = await editDeck(
      ctx,
      tabId,
      (scene) => ({ elements: updateElements(scene, updates) }),
      updates,
      () => updatedIds,
    );
    return {
      tabId: tab.id,
      updatedIds,
      ...inViewOf(api, updatedIds),
      ...(arranged && { arranged: true }),
    };
  },

  // Renders first, so LaTeX that can't be read fails before anything changes.
  insert_math: async (ctx, { tabId, latex, x, y, color, fontSize, replace, frameId } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const scene = api.getSceneElementsIncludingDeleted();
    let result;
    if (replace !== undefined) {
      const current = scene.find((element) => element.id === replace);
      if (!isFormula(current)) {
        throw new Error(
          `"${replace}" is not a formula in this drawing; read_drawing_json lists formulas with their latex.`,
        );
      }
      const { latex: previousLatex, color: previousColor = "#1e1e1e" } = current.customData;
      const previous = await renderLatex(previousLatex, { color: previousColor });
      const next = await renderLatex(latex, { color: color ?? previousColor });
      result = replaceFormula(scene, replace, latex, { next, previous, color });
    } else {
      const rendered = await renderLatex(latex, { color: color ?? "#1e1e1e", fontSize });
      result = insertFormula(scene, api.getAppState(), latex, rendered, color ?? "#1e1e1e", {
        x,
        y,
      });
    }
    return placeMathImage(ctx, api, tab, result, onSlide({ frameId, replace, x, y }));
  },

  // Plots before anything changes, so a function that can't be read fails cleanly.
  plot_graph: async (
    ctx,
    { tabId, functions, xRange = [-10, 10], yRange, x, y, width, height, replace, frameId } = {},
  ) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const scene = api.getSceneElementsIncludingDeleted();
    const plot = { functions, xRange, ...(yRange && { yRange }) };
    let result;
    if (replace !== undefined) {
      const current = scene.find((element) => element.id === replace);
      if (!isGraph(current)) {
        throw new Error(
          `"${replace}" is not a graph in this drawing; read_drawing_json lists graphs with their functions.`,
        );
      }
      // drawn at its current size, so labels stay sharp and the shape doesn't change
      const next = renderPlot({ ...plot, width: current.width, height: current.height });
      result = replaceGraph(scene, replace, plot, { next, previous: next });
    } else {
      const rendered = renderPlot({ ...plot, width, height });
      result = insertGraph(scene, api.getAppState(), plot, rendered, { x, y });
    }
    return placeMathImage(ctx, api, tab, result, onSlide({ frameId, replace, x, y }));
  },

  // Highlights first, so a language it doesn't know fails before anything changes.
  insert_code: async (ctx, { tabId, code, language, x, y, fontSize, replace, frameId } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const scene = api.getSceneElementsIncludingDeleted();
    let result;
    if (replace !== undefined) {
      const current = scene.find((element) => element.id === replace);
      if (!isCodeBlock(current)) {
        throw new Error(
          `"${replace}" is not a code block in this drawing; read_drawing_json lists code blocks with their code.`,
        );
      }
      const previousCode = current.customData.code;
      const previous = renderCode(previousCode.source, { language: previousCode.language });
      const next = renderCode(code, { language: language ?? previousCode.language });
      const block = { source: code, language: language ?? previousCode.language };
      result = replaceCode(scene, replace, block, { next, previous });
    } else {
      const rendered = renderCode(code, { language: language ?? "plaintext", fontSize });
      const block = { source: code, language: language ?? "plaintext" };
      result = insertCode(scene, api.getAppState(), block, rendered, { x, y });
    }
    return placeMathImage(ctx, api, tab, result, onSlide({ frameId, replace, x, y }));
  },

  // Checked and measured first, so a table that can't be drawn fails before anything changes.
  // With `file`, the bridge read it and picked the page (mcp/tableFile.cjs): what arrives is
  // that page as columns and rows, with `fileInfo` on what the file holds beyond it.
  insert_table: async (ctx, { tabId, x, y, replace, frameId, fileInfo, ...given } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    if (given.columns === undefined || given.rows === undefined) {
      throw new Error("A table needs `columns` and `rows`, or a `file` to take them from.");
    }
    const table = normalizeTable(given);
    // the fonts are loaded before the words are measured, and a copy goes into the picture
    const words = tableText(table);
    await (ctx.loadFonts ?? loadDrawingFonts)(words);
    const fontCss = await (ctx.tableFonts ?? tableFontCss)(words);
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const scene = api.getSceneElementsIncludingDeleted();
    const next = renderTable(table, { fontCss });
    let result;
    if (replace !== undefined) {
      const current = scene.find((element) => element.id === replace);
      if (!isDataTable(current)) {
        throw new Error(
          `"${replace}" is not a table picture in this drawing; read_drawing_json lists those with their table.`,
        );
      }
      // only its size is needed, to keep the scale the user gave the picture
      const previous = renderTable(current.customData.table);
      result = replaceDataTable(scene, replace, table, { next, previous });
    } else {
      result = insertDataTable(scene, api.getAppState(), table, next, { x, y });
    }
    return {
      ...placeMathImage(ctx, api, tab, result, onSlide({ frameId, replace, x, y })),
      rows: table.rows.length,
      columns: table.columns.map((column) => `${column.name} (${column.type})`),
      // what the file holds beyond this page, and how to ask for the rest
      ...(fileInfo && {
        file: {
          ...fileInfo,
          ...(fileInfo.page < fileInfo.pages && {
            more: `page ${fileInfo.page + 1} of ${fileInfo.pages}: the same call with file.page ${fileInfo.page + 1}`,
          }),
        },
      }),
    };
  },

  // The bridge read the file (mcp/imageFile.cjs); what arrives is its bytes. They are decoded
  // first, so a file that isn't a readable image fails before anything changes.
  insert_image: async (
    ctx,
    { tabId, data, mimeType, description, source, x, y, width, frameId } = {},
  ) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    // config.json `imageMaxSide`: how large a picture is kept
    const maxSide = ctx.getConfig?.()?.imageMaxSide;
    const { file, ...stored } = await (ctx.loadImage ?? loadImage)(data, mimeType, {
      ...(maxSide !== undefined && { maxSide }),
    });
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const scene = api.getSceneElementsIncludingDeleted();
    const note = imageNote({ description, source });
    const result = insertPicture(
      scene,
      api.getAppState(),
      note && { image: note },
      { file, ...displaySize(stored, width) },
      { x, y },
    );
    return {
      ...placeMathImage(ctx, api, tab, result, onSlide({ frameId, x, y })),
      // the picture's own size in pixels, which says how far it can be enlarged and stay sharp
      pixels: stored,
      ...note,
    };
  },

  // Main has checked the file and copied it next to the user's drawings (electron/videoFile.js);
  // `path` is where it now is. The drawing links to it and never holds the video.
  insert_video: async (ctx, { tabId, path, description, x, y, width, frameId } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    if (typeof path !== "string" || path === "") throw new Error("No video path given.");
    const located = await (ctx.locateVideo ?? window.electronAPI.locateVideo)({
      link: fileLink(path),
      drawingPath: drawingPath(tab.filePath ?? null) ?? undefined,
    });
    if (located.status !== "ok") throw new Error(`${path} is not a video the app can read.`);
    // null for a format the app can't play: it is still put in, and the reply says so
    const own = await (ctx.probeVideo ?? probeVideo)(located.url);
    if (frameId !== undefined) await makeRoomForSlideData(ctx, tab.id);
    const result = insertVideo(
      api.getSceneElementsIncludingDeleted(),
      api.getAppState(),
      { link: located.link, relativePath: located.relativePath, description },
      displaySize(own ?? FALLBACK_VIDEO_SIZE, width),
      { x, y },
    );
    return {
      ...placeMathImage(ctx, api, tab, result, onSlide({ frameId, x, y })),
      path: located.path,
      ...(own
        ? { pixels: { width: own.width, height: own.height }, seconds: own.seconds }
        : {
            playable: false,
            note: "The app could not read this video, so it may not play for the user. H.264 in an MP4 or MOV always plays: convert it and insert that.",
          }),
      ...(description && { description }),
    };
  },

  // Which video and which moments; main takes the pictures (electron/videoFrames.js), since
  // the page can play a video but not read it. Without `at`, where the user is in it.
  view_video_frames: async (ctx, { tabId, id, at, count = 1, step = 1 } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    const element = api.getSceneElements().find((candidate) => candidate.id === id);
    if (!isVideo(element)) {
      throw new Error(
        `"${id}" is not a video in this drawing. read_drawing_json lists videos, each with a \`video\` field.`,
      );
    }
    if (!Number.isInteger(count) || count < 1 || count > MAX_VIDEO_FRAMES) {
      throw new Error(`count must be from 1 to ${MAX_VIDEO_FRAMES}.`);
    }
    if (!(step > 0)) throw new Error("step must be more than 0 seconds.");
    const playback = (ctx.playbackOf ?? playbackOf)(id);
    const from = at ?? playback?.at ?? 0;
    return {
      tabId: tab.id,
      id,
      // where the user is, when the pictures are of somewhere else
      ...(playback && { userAt: playback.at }),
      times: momentsAround(from, count, step),
      video: {
        link: element.link,
        relativePath: element.customData?.video?.relativePath,
        drawingPath: drawingPath(tab.filePath ?? null) ?? undefined,
      },
    };
  },

  delete_elements: async (ctx, { tabId, ids } = {}) => {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("No element ids given.");
    const { tab } = await editTab(ctx, tabId, (scene) => ({
      elements: deleteElements(scene, ids),
    }));
    return { tabId: tab.id, deletedIds: ids };
  },

  // The one tool that moves the user's view: zooms and scrolls so the drawing (or the given
  // elements) fits the window, never past 100%, and shows that tab. With highlight, the
  // elements are also outlined for a moment, so the user sees exactly which ones an assistant means.
  // Their selection is left alone: it is how they say "this".
  fit_view: async (ctx, { tabId, ids, highlight = false } = {}) => {
    const wanted = Array.isArray(ids) && ids.length ? new Set(ids) : null;
    if (highlight && !wanted) throw new Error("Give the ids of the elements to highlight.");
    const { tab, session } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    const live = api.getSceneElements();
    const targets = wanted
      ? live.filter((element) => wanted.has(element.id) || wanted.has(element.frameId))
      : live;
    if (targets.length === 0)
      throw new Error(wanted ? "None of those ids are in the drawing." : "The drawing is empty.");
    if (session.activeId !== tab.id) ctx.selectTab?.(tab.id);
    const result = { tabId: tab.id, shown: targets.length };
    fitCamera(api, targets);
    if (highlight) {
      result.highlighted = live.filter((element) => wanted.has(element.id)).map((e) => e.id);
      ctx.outline?.(tab.id, result.highlighted);
    }
    if (wanted) {
      const known = new Set(live.map((element) => element.id));
      const notFound = [...wanted].filter((id) => !known.has(id));
      if (notFound.length) result.notFound = notFound;
    }
    return result;
  },

  new_tab: async (ctx) => {
    const tabId = ctx.addTab();
    if (!tabId) throw new Error(TAB_LIMIT_ERROR);
    ctx.markAssistantEdit(tabId);
    return { tabId };
  },

  // Only blank tabs, so nothing the user or an assistant drew can be lost. The last tab stays: closing
  // it would close the window.
  close_tab: async (ctx, { tabId } = {}) => {
    if (!tabId) throw new Error("Give the id of the tab to close.");
    const { tab, session } = resolveTab(ctx, tabId);
    if (!ctx.isEmptyTab(tab)) {
      throw new Error(
        "Only empty Untitled tabs can be closed. This one has a file or content: leave it to the user.",
      );
    }
    if (session.tabs.length === 1) {
      throw new Error("This is the window's only tab, so it stays open. Draw in it instead.");
    }
    ctx.closeTab(tab.id);
    return { tabId: tab.id, closed: true };
  },

  // Main has picked filePath (a free name in the save folder); the tab adopts it and autosaves
  // there from now on. Only Untitled drawings: a saved one already autosaves to its file.
  save_as: async (ctx, { tabId, filePath } = {}) => {
    const { tab: requested } = resolveTab(ctx, tabId);
    // a background tab learns its saved path when it loads, so load it before asking
    await ctx.waitForApi(requested.id);
    const tab = ctx.getSession().tabs.find((item) => item.id === requested.id) ?? requested;
    if (tab.filePath) {
      throw new Error(`This drawing is already saved at ${tab.filePath} and autosaves there.`);
    }
    const saved = await ctx.saveTabTo(tab.id, filePath);
    if (!saved) throw new Error(`Could not write ${filePath}.`);
    ctx.markAssistantEdit(tab.id);
    return { tabId: tab.id, path: saved };
  },

  open_file: async (ctx, { filePath } = {}) => {
    if (typeof filePath !== "string" || filePath === "") throw new Error("No file path given.");
    const tabId = await ctx.openPath(filePath);
    if (!tabId) throw new Error("The file was not opened.");
    return { tabId };
  },
};

export const MCP_METHODS = Object.keys(handlers);

export const handleMcpRequest = async (ctx, method, params) => {
  const handler = handlers[method];
  if (!handler) throw new Error(`Unknown method "${method}".`);
  return handler(ctx, params ?? {});
};
