import { beforeEach, describe, expect, it, vi } from "vitest";
import "../test/excalidrawTextStubs";
import { cases } from "../../../test/cases.js";

const { handleMcpRequest } = await import("./handleMcpRequest");

// A stand-in for one tab's Excalidraw editor: keeps the scene and records updates.
const fakeApi = () => {
  let scene = [];
  let appState = {
    width: 1000,
    height: 800,
    isLoading: false,
    scrollX: 0,
    scrollY: 0,
    zoom: { value: 1 },
    selectedElementIds: {},
  };
  return {
    updates: [],
    getSceneElementsIncludingDeleted: () => scene,
    getSceneElements: () => scene.filter((element) => !element.isDeleted),
    getAppState: () => appState,
    updateScene(update) {
      this.updates.push(update);
      if (update.elements) scene = update.elements;
      if (update.appState) appState = { ...appState, ...update.appState };
    },
    scrollToContent: vi.fn(),
    addFiles: vi.fn(),
  };
};

let apis;
let session;
let ctx;

beforeEach(() => {
  apis = { "tab-1": fakeApi(), "tab-2": fakeApi() };
  session = {
    activeId: "tab-1",
    tabs: [
      { id: "tab-1", filePath: "/d/plan.excalidraw", dirty: false },
      { id: "tab-2", filePath: null, initialFilePath: null, dirty: true },
    ],
  };
  ctx = {
    getSession: () => session,
    waitForApi: async (tabId) => apis[tabId],
    addTab: vi.fn(() => "tab-3"),
    isEmptyTab: (tab) => tab.id === "tab-blank",
    closeTab: vi.fn(),
    openPath: vi.fn(async () => "tab-4"),
    markAssistantEdit: vi.fn(),
    renderDrawing: vi.fn(async (_api, { format }) => ({
      data: format === "svg" ? "<svg/>" : "iVBORw0KGgo=",
      width: 400,
      height: 300,
    })),
    loadFonts: vi.fn(async () => {}),
  };
});

describe("handleMcpRequest", () => {
  it("lists tabs with names, paths, unsaved state and which is active", async () => {
    expect(await handleMcpRequest(ctx, "list_tabs")).toEqual({
      tabs: [
        {
          tabId: "tab-1",
          name: "plan",
          filePath: "/d/plan.excalidraw",
          unsaved: false,
          active: true,
        },
        { tabId: "tab-2", name: "Untitled", filePath: null, unsaved: true, active: false },
      ],
    });
  });

  it("reports a tab opened from an image as an unsaved copy, not as that image", async () => {
    session.tabs.push({
      id: "tab-5",
      filePath: null,
      initialFilePath: "/d/plan.png",
      dirty: false,
    });
    const { tabs } = await handleMcpRequest(ctx, "list_tabs");
    expect(tabs[2]).toMatchObject({ tabId: "tab-5", name: "plan", filePath: null });
  });

  it("draws into the active tab by default as one undoable step, and marks the tab", async () => {
    const result = await handleMcpRequest(ctx, "draw_diagram", {
      nodes: [
        { id: "a", label: "Browser" },
        { id: "b", label: "API" },
      ],
      edges: [{ from: "a", to: "b" }],
    });
    expect(result.tabId).toBe("tab-1");
    // shapes and the arrow, not the label text Excalidraw binds to them
    expect(result.addedIds).toEqual(["a", "b", "a-to-b-0"]);
    const api = apis["tab-1"];
    expect(api.updates).toHaveLength(1);
    expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
    // an edit never moves the user's view: the reply says whether they can see it
    expect(api.scrollToContent).not.toHaveBeenCalled();
    expect(result.inView).toBe(true);
    // the new shapes and arrow are outlined for the user
    expect(ctx.markAssistantEdit).toHaveBeenCalledWith("tab-1", ["a", "b", "a-to-b-0"]);
    // the drawing font loads, with the request's text, before anything is measured
    expect(ctx.loadFonts).toHaveBeenCalledWith(expect.stringContaining("Browser"));
    expect(apis["tab-2"].updates).toHaveLength(0);
  });

  it("updates and deletes elements", async () => {
    await handleMcpRequest(ctx, "add_elements", {
      elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 50 }],
    });
    await handleMcpRequest(ctx, "update_elements", { updates: [{ id: "box", x: 40 }] });
    expect((await handleMcpRequest(ctx, "read_drawing_json")).elements[0].x).toBe(40);
    expect(ctx.markAssistantEdit).toHaveBeenLastCalledWith("tab-1", ["box"]);
    await handleMcpRequest(ctx, "delete_elements", { ids: ["box"] });
    // the tab is marked, but there is nothing left to outline
    expect(ctx.markAssistantEdit).toHaveBeenLastCalledWith("tab-1", []);
    expect((await handleMcpRequest(ctx, "read_drawing_json")).elements).toEqual([]);
  });

  it("draws a slide straight into its place in the deck", async () => {
    const draw = (title, extra) =>
      handleMcpRequest(ctx, "draw_table", { rows: [["a", "b"]], title, image: false, ...extra });
    const one = await draw("One");
    const two = await draw("Two");
    await handleMcpRequest(ctx, "update_slides", {
      sections: [{ title: "Story", slides: [one.slide, two.slide] }],
    });
    const undoSteps = apis["tab-1"].updates.filter((u) => u.captureUpdate === "IMMEDIATELY").length;
    const between = await draw("Between", { after: one.slide });
    // one undo step for the drawing, its place and the arranging
    expect(apis["tab-1"].updates.filter((u) => u.captureUpdate === "IMMEDIATELY").length).toBe(
      undoSteps + 1,
    );
    const { slides } = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
    expect(slides.map((slide) => [slide.title, slide.section])).toEqual([
      ["One", "Story"],
      ["Between", "Story"],
      ["Two", "Story"],
    ]);
    // arranged: in a row in that order, none over another
    expect(slides[0].x + slides[0].width).toBeLessThan(slides[1].x);
    expect(slides[1].x + slides[1].width).toBeLessThan(slides[2].x);
    expect(between.overlaps).toBeUndefined();
    expect(between).toMatchObject({ after: one.slide, section: "Story" });
    const aside = await draw("Aside", { section: "Reference" });
    expect(aside).toMatchObject({ after: two.slide, section: "Reference" });
    // a section that is already there: after its last slide, not at the end of the deck,
    // and hidden in the same call
    const hidden = await draw("Hidden", { section: "Story", skip: true });
    expect(hidden).toMatchObject({ after: two.slide, section: "Story", skipped: true });
    const after = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
    expect(after.slides.map((slide) => slide.title)).toEqual([
      "One",
      "Between",
      "Two",
      "Hidden",
      "Aside",
    ]);
    await expect(
      handleMcpRequest(ctx, "draw_diagram", { nodes: [{ id: "a" }], edges: [], after: one.slide }),
    ).rejects.toThrow(/give a title/);
  });

  it("arranges the deck in the same step when a redrawn slide grows over its neighbour", async () => {
    const nodes = (count) =>
      Array.from({ length: count }, (_, i) => ({ id: `n${i}`, label: `Step ${i}` }));
    const first = await handleMcpRequest(ctx, "draw_diagram", {
      nodes: nodes(2),
      edges: [],
      title: "One",
      direction: "LR",
      image: false,
    });
    const second = await handleMcpRequest(ctx, "draw_diagram", {
      nodes: nodes(2),
      edges: [],
      title: "Two",
      direction: "LR",
      image: false,
    });
    await handleMcpRequest(ctx, "arrange_slides", { rows: [[first.slide, second.slide]] });
    expect(first.arranged).toBeUndefined();
    const undoSteps = () =>
      apis["tab-1"].updates.filter((update) => update.captureUpdate === "IMMEDIATELY").length;
    const before = undoSteps();
    const grown = await handleMcpRequest(ctx, "draw_diagram", {
      nodes: nodes(12),
      edges: Array.from({ length: 11 }, (_, i) => ({ from: `n${i}`, to: `n${i + 1}` })),
      replace: first.slide,
      direction: "LR",
      image: false,
    });
    // the neighbour has moved out of the way, as part of the redraw's one undo step
    expect(grown.arranged).toBe(true);
    expect(undoSteps()).toBe(before + 1);
    const outline = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
    expect(outline.overlaps).toEqual([]);
    const [one, two] = outline.slides;
    expect(two.x).toBeGreaterThan(one.x + one.width);
    // an edit that leaves the slides clear arranges nothing
    const same = await handleMcpRequest(ctx, "update_elements", {
      updates: [{ id: `${first.slide}:n0`, label: "Step zero" }],
    });
    expect(same.arranged).toBeUndefined();
  });

  it("links an element to another, reads the link back and removes it", async () => {
    const one = await handleMcpRequest(ctx, "draw_table", {
      rows: [["a"]],
      title: "One",
      image: false,
    });
    const two = await handleMcpRequest(ctx, "draw_table", {
      rows: [["b"]],
      title: "Two",
      image: false,
    });
    const from = `${one.slide}:r1c1`;
    const to = `${two.slide}:r1c1`;
    const read = async () =>
      (await handleMcpRequest(ctx, "read_drawing_json", { ids: [from] })).elements.find(
        (element) => element.id === from,
      );
    await handleMcpRequest(ctx, "update_elements", { updates: [{ id: from, linkTo: to }] });
    expect((await read()).linkTo).toBe(to);
    await handleMcpRequest(ctx, "update_elements", { updates: [{ id: from, linkTo: "none" }] });
    expect(await read()).not.toHaveProperty("linkTo");
    await expect(
      handleMcpRequest(ctx, "update_elements", { updates: [{ id: from, linkTo: "nope" }] }),
    ).rejects.toThrow(/No element with id "nope" to link to/);
    await expect(
      handleMcpRequest(ctx, "update_elements", { updates: [{ id: from, linkTo: from }] }),
    ).rejects.toThrow(/can't link to itself/);
  });

  it("refuses to change a text box the user is typing in, and says so", async () => {
    await handleMcpRequest(ctx, "add_elements", {
      elements: [
        { id: "note", type: "text", x: 0, y: 0, text: "old" },
        { id: "box", type: "rectangle", x: 0, y: 200, width: 200, height: 80, label: "old" },
      ],
    });
    const api = apis["tab-1"];
    const elements = () => api.getSceneElementsIncludingDeleted();
    const label = elements().find((element) => element.containerId === "box");
    const steps = api.updates.length;
    api.updateScene({ appState: { editingTextElement: { id: "note" } } });
    await expect(
      handleMcpRequest(ctx, "update_elements", { updates: [{ id: "note", text: "from Claude" }] }),
    ).rejects.toThrow(/typing in "note", so nothing was changed/);
    expect(elements().find((element) => element.id === "note").text).toBe("old");
    expect(api.updates).toHaveLength(steps + 1);
    // a change elsewhere goes through while the box is open
    await handleMcpRequest(ctx, "update_elements", { updates: [{ id: "box", label: "new" }] });
    // and it is the same for a shape's label
    api.updateScene({ appState: { editingTextElement: { id: label.id } } });
    await expect(
      handleMcpRequest(ctx, "update_elements", { updates: [{ id: "box", label: "newer" }] }),
    ).rejects.toThrow(/typing in the label of "box"/);
  });

  it("tidies in one call: spilling labels, loose captions and the layout", async () => {
    const { slide } = await handleMcpRequest(ctx, "draw_table", {
      rows: [["a", "b"]],
      title: "Table",
      image: false,
    });
    const frame = (
      await handleMcpRequest(ctx, "read_drawing_json", { ids: [slide] })
    ).elements.find((element) => element.id === slide);
    await handleMcpRequest(ctx, "add_elements", {
      elements: [{ id: "caption", type: "text", x: frame.x + 30, y: frame.y + 30, text: "Loose" }],
    });
    // a label left hanging out of its cell, as by an older build or a resize by hand
    const api = apis["tab-1"];
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((element) =>
          element.containerId === `${slide}:r1c1` ? { ...element, y: element.y + 60 } : element,
        ),
    });
    const before = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
    expect(before).toMatchObject({ overflow: [`${slide}:r1c1`], unframed: { ids: ["caption"] } });
    // the deck read whole says the same, so checking it takes one read of either kind
    const { overlaps, overflow, unframed } = before;
    expect(await handleMcpRequest(ctx, "read_drawing_json")).toMatchObject({
      elements: expect.any(Array),
      overlaps,
      overflow,
      unframed,
    });
    const tidied = await handleMcpRequest(ctx, "arrange_slides");
    expect(tidied).toMatchObject({
      refit: [`${slide}:r1c1`],
      framed: ["caption"],
      overlaps: [],
      overflow: [],
    });
    const after = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
    expect(after.overflow).toEqual([]);
    expect(after.unframed.ids).toBeUndefined();
  });

  it("tidies a drawing that has no slides", async () => {
    await handleMcpRequest(ctx, "add_elements", {
      elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 120, height: 60, label: "Hi" }],
    });
    const api = apis["tab-1"];
    api.updateScene({
      elements: api
        .getSceneElementsIncludingDeleted()
        .map((element) =>
          element.containerId === "box" ? { ...element, y: element.y + 60 } : element,
        ),
    });
    expect(await handleMcpRequest(ctx, "arrange_slides")).toMatchObject({
      order: [],
      refit: ["box"],
    });
    expect(
      (await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" })).overflow,
    ).toEqual([]);
    // asked to lay out slides that aren't there, it still says so
    await expect(handleMcpRequest(ctx, "arrange_slides", { order: ["nope"] })).rejects.toThrow(
      /no slides/,
    );
  });

  it("opens tabs and files through the app, and exports a PNG", async () => {
    expect(await handleMcpRequest(ctx, "new_tab")).toEqual({ tabId: "tab-3" });
    expect(await handleMcpRequest(ctx, "open_file", { filePath: "/d/x.excalidraw" })).toEqual({
      tabId: "tab-4",
    });
    expect(ctx.openPath).toHaveBeenCalledWith("/d/x.excalidraw");
    expect(await handleMcpRequest(ctx, "view_drawing_image")).toEqual({
      tabId: "tab-1",
      image: "iVBORw0KGgo=",
      mimeType: "image/png",
    });
  });

  it("marks empty tabs in the list and closes only those", async () => {
    session.tabs.push({ id: "tab-blank", filePath: null, dirty: false });
    const { tabs } = await handleMcpRequest(ctx, "list_tabs");
    expect(tabs.map((tab) => tab.empty)).toEqual([undefined, undefined, true]);

    for (const tabId of ["tab-1", "tab-2"]) {
      await expect(handleMcpRequest(ctx, "close_tab", { tabId })).rejects.toThrow(/Only empty/);
    }
    // never falls back to the active tab
    await expect(handleMcpRequest(ctx, "close_tab")).rejects.toThrow(/Give the id/);
    expect(ctx.closeTab).not.toHaveBeenCalled();

    expect(await handleMcpRequest(ctx, "close_tab", { tabId: "tab-blank" })).toEqual({
      tabId: "tab-blank",
      closed: true,
    });
    expect(ctx.closeTab).toHaveBeenCalledWith("tab-blank");
  });

  it("keeps the window's only tab open", async () => {
    session = { activeId: "tab-blank", tabs: [{ id: "tab-blank", filePath: null }] };
    await expect(handleMcpRequest(ctx, "close_tab", { tabId: "tab-blank" })).rejects.toThrow(
      /only tab/,
    );
    expect(ctx.closeTab).not.toHaveBeenCalled();
  });

  it("renders an image of a saved drawing for main to write", async () => {
    expect(await handleMcpRequest(ctx, "export_image", { format: "svg" })).toEqual({
      tabId: "tab-1",
      drawingPath: "/d/plan.excalidraw",
      format: "svg",
      data: "<svg/>",
      width: 400,
      height: 300,
    });
    expect(ctx.renderDrawing).toHaveBeenLastCalledWith(apis["tab-1"], {
      format: "svg",
      scale: 2,
      maxSide: 4096,
      background: true,
      dark: false,
      // the file carries the drawing, so it opens again as an editable drawing
      embedScene: true,
    });
    // an untitled drawing has nowhere to put the image yet
    await expect(handleMcpRequest(ctx, "export_image", { tabId: "tab-2" })).rejects.toThrow(
      /Save this drawing first/,
    );
  });

  it("saves an Untitled drawing to the path main picked, and refuses a saved one", async () => {
    ctx.saveTabTo = vi.fn(async (_tabId, filePath) => filePath);
    expect(
      await handleMcpRequest(ctx, "save_as", { tabId: "tab-2", filePath: "/d/Flow.excalidraw" }),
    ).toEqual({ tabId: "tab-2", path: "/d/Flow.excalidraw" });
    expect(ctx.saveTabTo).toHaveBeenCalledWith("tab-2", "/d/Flow.excalidraw");
    expect(ctx.markAssistantEdit).toHaveBeenCalledWith("tab-2");

    await expect(
      handleMcpRequest(ctx, "save_as", { tabId: "tab-1", filePath: "/d/x.excalidraw" }),
    ).rejects.toThrow(/already saved at \/d\/plan\.excalidraw/);
    ctx.saveTabTo.mockResolvedValue(null);
    await expect(
      handleMcpRequest(ctx, "save_as", { tabId: "tab-2", filePath: "/ro/x.excalidraw" }),
    ).rejects.toThrow(/Could not write/);
  });

  it("exports a tab that was never opened, once it has loaded its file", async () => {
    session.tabs.push({ id: "tab-5", filePath: null, initialFilePath: "/d/later.excalidraw" });
    apis["tab-5"] = fakeApi();
    // loading the tab (inside waitForApi) is what fills in its saved path
    ctx.waitForApi = async (tabId) => {
      session.tabs = session.tabs.map((tab) =>
        tab.id === tabId ? { ...tab, filePath: tab.initialFilePath } : tab,
      );
      return apis[tabId];
    };
    expect(await handleMcpRequest(ctx, "export_image", { tabId: "tab-5" })).toMatchObject({
      tabId: "tab-5",
      drawingPath: "/d/later.excalidraw",
    });
  });

  it("fits the view to the whole drawing and shows that tab", async () => {
    ctx.selectTab = vi.fn();
    await handleMcpRequest(ctx, "add_elements", {
      tabId: "tab-2",
      elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 50 }],
    });
    apis["tab-2"].scrollToContent.mockClear();
    expect(await handleMcpRequest(ctx, "fit_view", { tabId: "tab-2" })).toEqual({
      tabId: "tab-2",
      shown: 1,
    });
    // a 100x50 box fits 10 times across a 1000x800 window, so the zoom stops at 100%
    expect(apis["tab-2"].scrollToContent).toHaveBeenCalledWith(
      [expect.objectContaining({ id: "box" })],
      { fitToViewport: true, viewportZoomFactor: 1 / 10, animate: true },
    );
    expect(ctx.selectTab).toHaveBeenCalledWith("tab-2");
    await expect(handleMcpRequest(ctx, "fit_view", { tabId: "tab-1" })).rejects.toThrow(/empty/);
  });

  it("fits the view beside the properties panel when it is showing", async () => {
    const api = apis["tab-2"];
    await handleMcpRequest(ctx, "add_elements", {
      tabId: "tab-2",
      elements: [{ id: "wide", type: "rectangle", x: 0, y: 0, width: 2000, height: 100 }],
    });
    const fitted = () => {
      api.scrollToContent.mockClear();
      return handleMcpRequest(ctx, "fit_view", { tabId: "tab-2" }).then(
        () => api.scrollToContent.mock.calls[0][1],
      );
    };
    const withState = (appState) => api.updateScene({ appState });
    // nothing selected, the pointer tool: the whole window is free
    expect(await fitted()).toEqual({
      fitToViewport: true,
      viewportZoomFactor: 0.85,
      animate: true,
    });
    // the user has something selected: the panel covers the left 232 of the 1000
    withState({ selectedElementIds: { wide: true } });
    expect(await fitted()).toMatchObject({ canvasOffsets: { left: 232 } });
    // an id marked as not selected doesn't count
    withState({ selectedElementIds: { wide: false } });
    expect(await fitted()).not.toHaveProperty("canvasOffsets");
    // a drawing tool shows the panel too; the hand and the eraser don't
    withState({ activeTool: { type: "rectangle" } });
    expect(await fitted()).toMatchObject({ canvasOffsets: { left: 232 } });
    withState({ activeTool: { type: "hand" } });
    expect(await fitted()).not.toHaveProperty("canvasOffsets");
    // no panel in view mode or zen mode, whatever is selected
    withState({ selectedElementIds: { wide: true }, viewModeEnabled: true });
    expect(await fitted()).not.toHaveProperty("canvasOffsets");
    withState({ viewModeEnabled: false, zenModeEnabled: true });
    expect(await fitted()).not.toHaveProperty("canvasOffsets");
    // a narrow window gives the panel a third at most
    withState({ zenModeEnabled: false, width: 300 });
    expect(await fitted()).toMatchObject({ canvasOffsets: { left: 100 } });
    // a small thing still stops at 100%: the room is counted beside the panel
    withState({ width: 1000 });
    await handleMcpRequest(ctx, "delete_elements", { tabId: "tab-2", ids: ["wide"] });
    await handleMcpRequest(ctx, "add_elements", {
      tabId: "tab-2",
      elements: [{ id: "small", type: "rectangle", x: 0, y: 0, width: 96, height: 50 }],
    });
    withState({ selectedElementIds: { small: true } });
    expect((await fitted()).viewportZoomFactor).toBeCloseTo(1 / 8);
  });

  describe("selection and view", () => {
    const drawThree = () =>
      handleMcpRequest(ctx, "add_elements", {
        placement: "exact",
        elements: [
          { id: "api", type: "rectangle", x: 0, y: 0, width: 100, height: 60, label: "API" },
          { id: "db", type: "rectangle", x: 300, y: 0, width: 100, height: 60, label: "DB" },
          { id: "far", type: "text", x: 5000, y: 0, text: "Later" },
        ],
      });

    it("reads only the selection or only what is in view when asked", async () => {
      await drawThree();
      apis["tab-1"].updateScene({ appState: { selectedElementIds: { far: true } } });
      const selected = await handleMcpRequest(ctx, "read_drawing_json", { scope: "selection" });
      expect(selected.elements.map((element) => element.id)).toEqual(["far"]);
      // what is selected is named by id and described once: here, in `elements`
      expect(selected.selection).toEqual(["far"]);
      expect(selected.references).toBeUndefined();
      const inView = await handleMcpRequest(ctx, "read_drawing_json", { scope: "view" });
      expect(inView.elements.map((element) => element.id)).toEqual(["api", "db"]);
      // out of view, so not in `elements`: `references` says what it is
      expect(inView.selection).toEqual(["far"]);
      expect(inView.references).toEqual([{ id: "far", type: "text", text: "Later" }]);
      const outline = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
      expect(outline.selection).toEqual(["far"]);
      expect(outline.references).toEqual([{ id: "far", type: "text", text: "Later" }]);
      await expect(
        handleMcpRequest(ctx, "read_drawing_json", { scope: "everything" }),
      ).rejects.toThrow(/scope/);
    });

    it("highlights elements by outlining and showing them, leaving the selection alone", async () => {
      ctx.selectTab = vi.fn();
      ctx.outline = vi.fn();
      await drawThree();
      const api = apis["tab-1"];
      const scene = api.getSceneElementsIncludingDeleted();
      api.updates.length = 0;
      ctx.markAssistantEdit.mockClear();
      api.scrollToContent.mockClear();

      const result = await handleMcpRequest(ctx, "fit_view", {
        ids: ["api", "db", "ghost"],
        highlight: true,
      });
      expect(result).toEqual({
        tabId: "tab-1",
        shown: 2,
        highlighted: ["api", "db"],
        notFound: ["ghost"],
      });
      // nothing in the drawing or the selection changes, so nothing to undo or save
      expect(api.updates).toEqual([]);
      expect(ctx.outline).toHaveBeenCalledWith("tab-1", ["api", "db"]);
      expect(api.getSceneElementsIncludingDeleted()).toBe(scene);
      expect(ctx.markAssistantEdit).not.toHaveBeenCalled();
      expect(api.scrollToContent).toHaveBeenCalledWith(
        [expect.objectContaining({ id: "api" }), expect.objectContaining({ id: "db" })],
        expect.objectContaining({ fitToViewport: true }),
      );
      // the user's selection is still what they mean by "this"
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.selection).toEqual([]);
    });

    it("leaves the selection alone without highlight, and needs ids to highlight", async () => {
      await drawThree();
      const api = apis["tab-1"];
      api.updates.length = 0;
      await handleMcpRequest(ctx, "fit_view", { ids: ["api"] });
      expect(api.updates).toEqual([]);
      await expect(handleMcpRequest(ctx, "fit_view", { highlight: true })).rejects.toThrow(/ids/);
    });
  });

  it("puts code blocks on a slide, one under the other", async () => {
    const { slide } = await handleMcpRequest(ctx, "draw_table", {
      rows: [["a", "b"]],
      title: "Fields",
      image: false,
    });
    const read = async () =>
      (await handleMcpRequest(ctx, "read_drawing_json", { ids: [slide] })).elements;
    const frameBefore = (await read()).find((element) => element.id === slide);
    const first = await handleMcpRequest(ctx, "insert_code", { code: "a: 1", frameId: slide });
    const second = await handleMcpRequest(ctx, "insert_code", { code: "b: 2", frameId: slide });
    const after = await read();
    const find = (id) => after.find((element) => element.id === id);
    const frame = find(slide);
    // both are on the slide, the second under the first, and the slide grew to hold them
    expect(find(first.id).y).toBeGreaterThan(find(`${slide}:r1c1`).y);
    expect(find(second.id).y).toBeGreaterThan(find(first.id).y + find(first.id).height);
    expect(frame.height).toBeGreaterThan(frameBefore.height);
    expect(find(second.id).y + find(second.id).height).toBeLessThanOrEqual(frame.y + frame.height);
    await expect(
      handleMcpRequest(ctx, "insert_code", { code: "c: 3", frameId: "nope" }),
    ).rejects.toThrow(/not a frame/);
  });

  describe("insert_math", () => {
    it("draws bigger with a bigger fontSize", async () => {
      const normal = await handleMcpRequest(ctx, "insert_math", { latex: "x^2", x: 0, y: 0 });
      const big = await handleMcpRequest(ctx, "insert_math", {
        latex: "x^2",
        x: 0,
        y: 100,
        fontSize: 40,
      });
      expect(big.width).toBeCloseTo(normal.width * 2, 0);
    });

    it("replaces a formula in place, keeping its colour", async () => {
      const first = await handleMcpRequest(ctx, "insert_math", {
        latex: "a+b",
        x: 10,
        y: 20,
        color: "#e03131",
      });
      const second = await handleMcpRequest(ctx, "insert_math", {
        latex: "a+b+c",
        replace: first.id,
      });
      expect(second.id).toBe(first.id);
      const scene = apis["tab-1"].getSceneElements();
      expect(scene).toHaveLength(1);
      expect(scene[0]).toMatchObject({ x: 10, y: 20 });
      expect(scene[0].customData).toEqual({ latex: "a+b+c", color: "#e03131" });
      expect(second.width).toBeGreaterThan(first.width);
    });

    it("explains LaTeX it can't read, and ids that aren't formulas, changing nothing", async () => {
      await expect(
        handleMcpRequest(ctx, "insert_math", { latex: "\\frac{1}{", x: 0, y: 0 }),
      ).rejects.toThrow(/LaTeX/);
      await handleMcpRequest(ctx, "add_elements", {
        elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 10, height: 10 }],
      });
      await expect(
        handleMcpRequest(ctx, "insert_math", { latex: "x", replace: "box" }),
      ).rejects.toThrow(/not a formula/);
      expect(apis["tab-1"].addFiles).not.toHaveBeenCalled();
    });
  });

  describe("insert_code", () => {
    it("puts highlighted code at the given spot as one undo step, and read_drawing_json shows it", async () => {
      const source = "int main() {\n  return 0;\n}";
      const result = await handleMcpRequest(ctx, "insert_code", {
        code: source,
        language: "c++",
        x: 30,
        y: 40,
      });
      const api = apis["tab-1"];
      expect(api.updates).toHaveLength(1);
      expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
      const [block] = api.updates[0].elements;
      expect(block).toMatchObject({ id: result.id, type: "image", x: 30, y: 40 });
      expect(block.customData).toEqual({ code: { source, language: "c++" } });
      const [[files]] = api.addFiles.mock.calls;
      expect(files[0].id).toBe(block.fileId);
      expect(ctx.markAssistantEdit).toHaveBeenCalledWith("tab-1", [result.id]);

      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements[0]).toMatchObject({
        id: result.id,
        type: "image",
        code: { language: "c++", source },
      });
    });

    it("replaces a block in place, keeping its language unless given a new one", async () => {
      const first = await handleMcpRequest(ctx, "insert_code", {
        code: "# Notes",
        language: "markdown",
        x: 0,
        y: 0,
      });
      await handleMcpRequest(ctx, "insert_code", {
        code: "# Notes\n\n- a much longer first bullet point",
        replace: first.id,
      });
      const scene = apis["tab-1"].getSceneElements();
      expect(scene).toHaveLength(1);
      expect(scene[0].customData.code).toEqual({
        source: "# Notes\n\n- a much longer first bullet point",
        language: "markdown",
      });
      expect(scene[0].width).toBeGreaterThan(first.width);
    });

    it("explains languages it doesn't know, and ids that aren't code blocks, changing nothing", async () => {
      await expect(
        handleMcpRequest(ctx, "insert_code", { code: "x", language: "cobol" }),
      ).rejects.toThrow(/cobol/);
      const formula = await handleMcpRequest(ctx, "insert_math", { latex: "x", x: 0, y: 0 });
      await expect(
        handleMcpRequest(ctx, "insert_code", { code: "x", replace: formula.id }),
      ).rejects.toThrow(/not a code block/);
      expect(apis["tab-1"].addFiles).toHaveBeenCalledTimes(1);
    });
  });
  describe("insert_table", () => {
    const accounts = {
      columns: [{ name: "Account", type: "code" }, { name: "Member" }],
      rows: [
        ["u-305", true],
        ["u-104", false],
      ],
      highlight: [2],
    };

    beforeEach(() => {
      ctx.tableFonts = vi.fn(async () => "@font-face{font-family:Excalifont}");
    });

    it("draws the page of a file the bridge picked, and says how to ask for the rest", async () => {
      // what mcp/tableFile.cjs sends in place of `file`
      const page = {
        title: "accounts",
        columns: [{ name: "id" }, { name: "plan" }],
        rows: Array.from({ length: 25 }, (_, at) => [`u-${at + 26}`, "Pro"]),
        totalRows: 60,
        firstRow: 26,
        fileInfo: {
          rows: 60,
          matched: 60,
          shown: "26\u201350",
          page: 2,
          pages: 3,
          columns: ["id", "plan"],
        },
      };
      const drawn = await handleMcpRequest(ctx, "insert_table", { ...page, x: 0, y: 0 });
      expect(drawn).toMatchObject({ rows: 25, file: page.fileInfo });
      expect(drawn.file.more).toMatch(/page 3 of 3.*file\.page 3/);
      const kept = apis["tab-1"].updates[0].elements.find((element) => element.id === drawn.id)
        .customData.table;
      expect(kept).toMatchObject({ title: "accounts", totalRows: 60, firstRow: 26 });
      expect(kept).not.toHaveProperty("fileInfo");
      // the last page has nothing after it
      const last = await handleMcpRequest(ctx, "insert_table", {
        ...page,
        fileInfo: { ...page.fileInfo, page: 3 },
        replace: drawn.id,
      });
      expect(last.file).not.toHaveProperty("more");
    });

    it("refuses a table with neither rows nor a file", async () => {
      await expect(handleMcpRequest(ctx, "insert_table", { title: "x" })).rejects.toThrow(
        /`columns` and `rows`, or a `file`/,
      );
      expect(apis["tab-1"].updates).toHaveLength(0);
    });

    it("puts the table at the given spot as one picture and one undo step, keeping its table", async () => {
      const result = await handleMcpRequest(ctx, "insert_table", { ...accounts, x: 30, y: 40 });
      const api = apis["tab-1"];
      expect(api.updates).toHaveLength(1);
      expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
      const [picture] = api.updates[0].elements;
      expect(picture).toMatchObject({ id: result.id, type: "image", x: 30, y: 40 });
      // the table as it was understood: the second column holds ticks
      const kept = {
        kind: "general",
        columns: [
          { name: "Account", type: "code" },
          { name: "Member", type: "check" },
        ],
        rows: accounts.rows,
        highlight: [2],
      };
      expect(picture.customData).toEqual({ table: kept });
      const [[files]] = api.addFiles.mock.calls;
      expect(files[0]).toMatchObject({ id: picture.fileId, mimeType: "image/svg+xml" });
      // the fonts go into the picture, with the characters it shows
      expect(ctx.tableFonts.mock.calls[0][0]).toContain("u-305");
      expect(atob(files[0].dataURL.split(",")[1])).toContain("@font-face{font-family:Excalifont}");
      expect(ctx.loadFonts).toHaveBeenCalled();
      expect(result).toMatchObject({
        tabId: "tab-1",
        width: picture.width,
        rows: 2,
        columns: ["Account (code)", "Member (check)"],
      });

      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements[0]).toMatchObject({ id: result.id, type: "image", table: kept });
    });

    it("goes on a slide under what it holds", async () => {
      const { slide } = await handleMcpRequest(ctx, "draw_table", {
        title: "Accounts",
        rows: [["a", "b"]],
        image: false,
      });
      const result = await handleMcpRequest(ctx, "insert_table", { ...accounts, frameId: slide });
      const { elements } = await handleMcpRequest(ctx, "read_drawing_json", { ids: [slide] });
      const picture = elements.find((element) => element.id === result.id);
      expect(picture.frameId).toBe(slide);
      expect(picture.y).toBeGreaterThan(elements.find((e) => e.id === `${slide}:r1c1`).y);
    });

    it("changes nothing for a table it can't draw, or an id that isn't a table", async () => {
      await expect(
        handleMcpRequest(ctx, "insert_table", { columns: ["a", "b"], rows: [["x"]] }),
      ).rejects.toThrow(/Row 1 has 1 cells/);
      await handleMcpRequest(ctx, "add_elements", {
        elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 10, height: 10 }],
      });
      await expect(
        handleMcpRequest(ctx, "insert_table", { ...accounts, replace: "box" }),
      ).rejects.toThrow(/not a table picture/);
      expect(apis["tab-1"].addFiles).not.toHaveBeenCalled();
    });
  });

  describe("insert_image", () => {
    const shot = { id: "a".repeat(40), mimeType: "image/png", dataURL: "data:image/png;base64,AA" };

    beforeEach(() => {
      ctx.loadImage = vi.fn(async () => ({ file: shot, width: 1440, height: 900 }));
    });

    it("puts the picture at the given spot as one undo step, with what it shows", async () => {
      const result = await handleMcpRequest(ctx, "insert_image", {
        data: "AA",
        mimeType: "image/png",
        description: "Login page",
        source: "https://example.com/login",
        x: 30,
        y: 40,
      });
      expect(ctx.loadImage).toHaveBeenCalledWith("AA", "image/png", {});
      const api = apis["tab-1"];
      expect(api.updates).toHaveLength(1);
      expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
      const [image] = api.updates[0].elements;
      // its own size, shrunk to fit 720 by 720
      expect(image).toMatchObject({
        id: result.id,
        type: "image",
        x: 30,
        y: 40,
        width: 720,
        height: 450,
        fileId: shot.id,
        status: "saved",
      });
      expect(image.customData).toEqual({
        image: { description: "Login page", source: "https://example.com/login" },
      });
      expect(api.addFiles).toHaveBeenCalledWith([shot]);
      expect(ctx.markAssistantEdit).toHaveBeenCalledWith("tab-1", [result.id]);
      expect(result).toMatchObject({
        tabId: "tab-1",
        width: 720,
        height: 450,
        pixels: { width: 1440, height: 900 },
        description: "Login page",
        source: "https://example.com/login",
      });

      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements[0]).toMatchObject({
        id: result.id,
        type: "image",
        description: "Login page",
        source: "https://example.com/login",
      });
    });

    it("goes on a slide under what it holds, and the slide grows", async () => {
      const { slide } = await handleMcpRequest(ctx, "draw_table", {
        title: "Shots",
        rows: [["Page", "Login"]],
        image: false,
      });
      const result = await handleMcpRequest(ctx, "insert_image", {
        data: "AA",
        mimeType: "image/png",
        frameId: slide,
      });
      const { elements } = await handleMcpRequest(ctx, "read_drawing_json", { ids: [slide] });
      const find = (id) => elements.find((element) => element.id === id);
      const frame = find(slide);
      const image = find(result.id);
      expect(image.frameId).toBe(slide);
      expect(image.y).toBeGreaterThan(find(`${slide}:r1c1`).y);
      expect(image.y + image.height).toBeLessThanOrEqual(frame.y + frame.height);
    });

    it("keeps the picture as large as config.json says", async () => {
      ctx.getConfig = () => ({ imageMaxSide: 2560 });
      await handleMcpRequest(ctx, "insert_image", { data: "AA", mimeType: "image/png" });
      expect(ctx.loadImage).toHaveBeenCalledWith("AA", "image/png", { maxSide: 2560 });
    });
  });

  describe("insert_video", () => {
    const located = (filePath, relativePath = null) => ({
      status: "ok",
      path: filePath,
      link: `file://${filePath}`,
      url: `excalidraw-video://local${filePath}`,
      relativePath,
    });

    beforeEach(() => {
      ctx.locateVideo = vi.fn(async ({ link }) =>
        located(link.slice("file://".length), "excalidraw-videos/plan/take.mov"),
      );
      ctx.probeVideo = vi.fn(async () => ({ width: 1920, height: 1080, seconds: 41.5 }));
    });

    it("links the video at the given spot as one undo step, and a read lists it", async () => {
      const result = await handleMcpRequest(ctx, "insert_video", {
        path: "/d/excalidraw-videos/plan/take.mov",
        description: "Checkout after the fix",
        x: 30,
        y: 40,
      });
      expect(ctx.locateVideo).toHaveBeenCalledWith({
        link: "file:///d/excalidraw-videos/plan/take.mov",
        drawingPath: "/d/plan.excalidraw",
      });
      const api = apis["tab-1"];
      expect(api.updates).toHaveLength(1);
      expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
      const [video] = api.updates[0].elements;
      // its own shape, shrunk to fit 720 by 720
      expect(video).toMatchObject({
        id: result.id,
        type: "embeddable",
        link: "file:///d/excalidraw-videos/plan/take.mov",
        x: 30,
        y: 40,
        width: 720,
        height: 405,
        customData: {
          video: {
            relativePath: "excalidraw-videos/plan/take.mov",
            description: "Checkout after the fix",
          },
        },
      });
      // nothing of the video is put in the drawing
      expect(api.addFiles).not.toHaveBeenCalled();
      expect(ctx.markAssistantEdit).toHaveBeenCalledWith("tab-1", [result.id]);
      expect(result).toMatchObject({
        tabId: "tab-1",
        path: "/d/excalidraw-videos/plan/take.mov",
        width: 720,
        height: 405,
        pixels: { width: 1920, height: 1080 },
        seconds: 41.5,
        description: "Checkout after the fix",
      });

      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements[0]).toMatchObject({
        id: result.id,
        type: "embeddable",
        video: { path: "/d/excalidraw-videos/plan/take.mov" },
        description: "Checkout after the fix",
      });
      // not yet played, and its file is there
      expect(read.elements[0].video).toEqual({ path: "/d/excalidraw-videos/plan/take.mov" });

      // the user watches to 12.4 s and pauses: a read says where they are
      ctx.playbackOf = (id) => id === result.id && { at: 12.4, length: 41.5, playing: false };
      const paused = await handleMcpRequest(ctx, "read_drawing_json");
      expect(paused.elements[0].video).toEqual({
        path: "/d/excalidraw-videos/plan/take.mov",
        at: 12.4,
        length: 41.5,
        playing: false,
      });

      // the file is deleted afterwards: the next read says so
      ctx.locateVideo.mockResolvedValue({ status: "missing", path: "/d/x.mov" });
      const later = await handleMcpRequest(ctx, "read_drawing_json");
      expect(later.elements[0].video.missing).toBe(true);
      expect(ctx.locateVideo).toHaveBeenLastCalledWith({
        link: "file:///d/excalidraw-videos/plan/take.mov",
        relativePath: "excalidraw-videos/plan/take.mov",
        drawingPath: "/d/plan.excalidraw",
      });
    });

    it("still inserts a video the app can't read the format of, and warns it may not play", async () => {
      ctx.probeVideo = vi.fn(async () => null);
      const result = await handleMcpRequest(ctx, "insert_video", {
        tabId: "tab-2",
        path: "/out/prores.mov",
        width: 320,
      });
      expect(result).toMatchObject({ width: 320, height: 180, playable: false });
      expect(result.note).toMatch(/H\.264/);
      expect(result.pixels).toBeUndefined();
      // an Untitled drawing has no folder to look beside
      expect(ctx.locateVideo).toHaveBeenCalledWith({
        link: "file:///out/prores.mov",
        drawingPath: undefined,
      });
    });

    it("changes nothing for a file that has gone by the time it is linked", async () => {
      ctx.locateVideo = vi.fn(async () => ({ status: "missing", path: "/out/a.mov" }));
      await expect(handleMcpRequest(ctx, "insert_video", { path: "/out/a.mov" })).rejects.toThrow(
        "/out/a.mov is not a video the app can read.",
      );
      await expect(handleMcpRequest(ctx, "insert_video", {})).rejects.toThrow(/No video path/);
      expect(apis["tab-1"].updates).toHaveLength(0);
    });
  });

  describe("view_video_frames", () => {
    let id;

    beforeEach(async () => {
      ctx.locateVideo = vi.fn(async ({ link }) => ({
        status: "ok",
        path: link.slice("file://".length),
        link,
        url: "excalidraw-video://local/d/take.mov",
        relativePath: "take.mov",
      }));
      ctx.probeVideo = vi.fn(async () => ({ width: 1920, height: 1080, seconds: 41.5 }));
      ({ id } = await handleMcpRequest(ctx, "insert_video", { path: "/d/take.mov" }));
      apis["tab-1"].updates.length = 0;
    });

    it("names the video and the moment the user is at, for main to photograph", async () => {
      ctx.playbackOf = () => ({ at: 12.4, length: 41.5, playing: false });
      expect(await handleMcpRequest(ctx, "view_video_frames", { id })).toEqual({
        tabId: "tab-1",
        id,
        userAt: 12.4,
        times: [12.4],
        video: {
          link: "file:///d/take.mov",
          relativePath: "take.mov",
          drawingPath: "/d/plan.excalidraw",
        },
      });
      // looking changes nothing
      expect(apis["tab-1"].updates).toHaveLength(0);
    });

    cases([
      [{ count: 3 }, [11.4, 12.4, 13.4], "one before, one after"],
      [{ count: 4, step: 0.5 }, [11.9, 12.4, 12.9, 13.4], "an even count leans forward"],
      [{ at: 30 }, [30], "a moment the assistant names"],
      [{ at: 0.5, count: 3, step: 1 }, [0, 0.5, 1.5], "never before the start"],
      [{ at: 0, count: 3, step: 0.1 }, [0, 0.1], "no moment twice"],
    ])("takes frames around a moment: %j", async (args, times) => {
      ctx.playbackOf = () => ({ at: 12.4, length: 41.5, playing: true });
      expect((await handleMcpRequest(ctx, "view_video_frames", { id, ...args })).times).toEqual(
        times,
      );
    });

    it("starts at the beginning of a video the user hasn't played", async () => {
      ctx.playbackOf = () => null;
      const result = await handleMcpRequest(ctx, "view_video_frames", { id });
      expect(result.times).toEqual([0]);
      expect(result.userAt).toBeUndefined();
    });

    it("refuses what isn't a video, and counts and steps it can't use", async () => {
      await handleMcpRequest(ctx, "add_elements", {
        elements: [{ id: "box", type: "rectangle", x: 0, y: 0 }],
      });
      await expect(handleMcpRequest(ctx, "view_video_frames", { id: "box" })).rejects.toThrow(
        /"box" is not a video/,
      );
      await expect(handleMcpRequest(ctx, "view_video_frames", { id: "gone" })).rejects.toThrow(
        /not a video/,
      );
      await expect(handleMcpRequest(ctx, "view_video_frames", { id, count: 7 })).rejects.toThrow(
        /from 1 to 6/,
      );
      await expect(handleMcpRequest(ctx, "view_video_frames", { id, step: 0 })).rejects.toThrow(
        /more than 0/,
      );
    });
  });

  describe("plot_graph", () => {
    it("plots functions as one undo step, and read_drawing_json shows the graph's source", async () => {
      const result = await handleMcpRequest(ctx, "plot_graph", {
        functions: [{ expression: "x^2" }, { expression: "2x + 1", color: "#e03131" }],
        xRange: [-3, 3],
        x: 0,
        y: 0,
      });
      const api = apis["tab-1"];
      expect(api.updates).toHaveLength(1);
      expect(api.updates[0].captureUpdate).toBe("IMMEDIATELY");
      const [graph] = api.updates[0].elements;
      expect(graph).toMatchObject({
        id: result.id,
        type: "image",
        x: 0,
        y: 0,
        width: 480,
        height: 320,
      });
      expect(api.addFiles).toHaveBeenCalledTimes(1);
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements[0].graph).toEqual({
        functions: ["x^2", "2x + 1"],
        xRange: [-3, 3],
      });
    });

    it("defaults to x from -10 to 10, takes a size, and replaces a graph in place", async () => {
      const first = await handleMcpRequest(ctx, "plot_graph", {
        functions: [{ expression: "x" }],
        width: 600,
        height: 400,
      });
      expect([first.width, first.height]).toEqual([600, 400]);
      const second = await handleMcpRequest(ctx, "plot_graph", {
        functions: [{ expression: "x^3" }],
        yRange: [-5, 5],
        replace: first.id,
      });
      expect(second.id).toBe(first.id);
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements).toHaveLength(1);
      expect(read.elements[0].graph).toEqual({
        functions: ["x^3"],
        xRange: [-10, 10],
        yRange: [-5, 5],
      });
      expect([second.width, second.height]).toEqual([600, 400]);
    });
  });

  it("explains bad requests", async () => {
    await expect(handleMcpRequest(ctx, "format_disk")).rejects.toThrow(/Unknown method/);
    await expect(handleMcpRequest(ctx, "read_drawing_json", { tabId: "tab-9" })).rejects.toThrow(
      /list_tabs/,
    );
    ctx.addTab = () => null;
    await expect(handleMcpRequest(ctx, "new_tab")).rejects.toThrow(/already has 8 tabs/);
  });

  describe("slides", () => {
    const flow = {
      title: "Ticket flow",
      nodes: [
        { id: "a", label: "Ticket" },
        { id: "b", label: "Report" },
      ],
      edges: [{ from: "a", to: "b" }],
    };

    it("draws a diagram as a slide and names it in the reply, as one undo step", async () => {
      expect(await handleMcpRequest(ctx, "draw_diagram", flow)).toEqual({
        tabId: "tab-1",
        slide: "slide-1",
        ids: "slide-1:<node id>",
        // where it is in the deck: first here
        after: null,
        inView: true,
        // the slide as a picture, so it is seen without another call
        image: "iVBORw0KGgo=",
        mimeType: "image/png",
      });
      expect(ctx.renderDrawing.mock.lastCall[1]).toMatchObject({ maxSide: 1100 });
      expect(ctx.renderDrawing.mock.lastCall[1].elements).toHaveLength(6);
      expect(apis["tab-1"].updates).toHaveLength(1);
      const wordy = { ...flow, replace: "slide-1" };
      wordy.nodes = [{ id: "a", label: "One two three four five six seven" }];
      wordy.edges = [];
      // how much a slide says is the caller's business: no advice comes back
      const reply = await handleMcpRequest(ctx, "draw_diagram", wordy);
      expect(reply.advice).toBeUndefined();
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements.map((e) => e.id)).toEqual(["slide-1", "slide-1:a"]);
    });

    it("draws a table as a slide, and redraws it", async () => {
      const table = {
        title: "Reply A or B",
        columns: ["", "Reply A", "Reply B"],
        rows: [["Cause", "Other account", "Preview only"]],
      };
      expect(await handleMcpRequest(ctx, "draw_table", { ...table, image: false })).toEqual({
        tabId: "tab-1",
        slide: "slide-1",
        ids: "slide-1:r<row>c<column>",
        // where it is in the deck: first here
        after: null,
        inView: true,
      });
      expect(ctx.renderDrawing).not.toHaveBeenCalled();
      const wordy = {
        replace: "slide-1",
        rows: [["One two three four five six seven eight nine"]],
      };
      await handleMcpRequest(ctx, "draw_table", wordy);
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.elements.map((e) => e.id)).toEqual(["slide-1", "slide-1:r1c1"]);
      expect(read.elements[0].label).toBe("Reply A or B");
      await expect(handleMcpRequest(ctx, "draw_table", { rows: [["a"]] })).rejects.toThrow(
        /needs a title/,
      );
    });

    it("deletes a slide by its id, and adds where it is told to", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      // coordinates are kept unless asked otherwise
      const note = await handleMcpRequest(ctx, "add_elements", {
        elements: [{ id: "note", type: "text", x: 5000, y: 7000, text: "Far away" }],
      });
      const read = await handleMcpRequest(ctx, "read_drawing_json", { ids: ["note"] });
      expect(read.elements[0]).toMatchObject({ x: 5000, y: 7000 });
      // and the view does not follow it there
      expect(note.inView).toBe(false);
      expect(apis["tab-1"].scrollToContent).not.toHaveBeenCalled();
      await handleMcpRequest(ctx, "delete_elements", { ids: ["slide-1"] });
      const left = await handleMcpRequest(ctx, "read_drawing_json");
      expect(left.elements.map((e) => e.id)).toEqual(["note"]);
    });

    it("shows and reads one slide, with everything in it", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      await handleMcpRequest(ctx, "draw_diagram", { ...flow, title: "Second" });
      await handleMcpRequest(ctx, "view_drawing_image", { ids: ["slide-2"] });
      const { elements } = ctx.renderDrawing.mock.lastCall[1];
      expect(elements.every((e) => e.id === "slide-2" || e.frameId === "slide-2")).toBe(true);
      // the frame, two boxes with their labels, and the arrow
      expect(elements).toHaveLength(6);
      await expect(handleMcpRequest(ctx, "view_drawing_image", { ids: ["nope"] })).rejects.toThrow(
        /None of those ids/,
      );

      const read = await handleMcpRequest(ctx, "read_drawing_json", { ids: ["slide-2"] });
      expect(read.elements.map((e) => e.id)).toEqual([
        "slide-2",
        "slide-2:a",
        "slide-2:b",
        "slide-2:a-to-b-0",
      ]);
      const found = await handleMcpRequest(ctx, "read_drawing_json", { find: "REPORT" });
      expect(found.elements.map((e) => [e.id, e.frameId])).toEqual([
        ["slide-1:b", "slide-1"],
        ["slide-2:b", "slide-2"],
      ]);
      expect(found.slides).toEqual([
        { id: "slide-1", title: "Ticket flow" },
        { id: "slide-2", title: "Second" },
      ]);
      const outline = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
      expect(outline.elements).toBeUndefined();
      expect(outline.slides.map((s) => s.title)).toEqual(["Ticket flow", "Second"]);
      expect(outline.note).toBeUndefined();
    });

    it("says which slide is picked in the Slides panel, and reads it as the selection", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      await handleMcpRequest(ctx, "draw_diagram", { ...flow, title: "Second" });
      expect((await handleMcpRequest(ctx, "read_drawing_json")).slide).toBeNull();
      apis["tab-1"].getCurrentSlideId = () => "slide-2";
      const read = await handleMcpRequest(ctx, "read_drawing_json", { scope: "selection" });
      expect(read.slide).toEqual({ id: "slide-2", title: "Second" });
      expect(read.selection).toEqual([]);
      expect(read.elements.map((e) => e.id)).toEqual([
        "slide-2",
        "slide-2:a",
        "slide-2:b",
        "slide-2:a-to-b-0",
      ]);
      // something selected on the canvas is what "this" means instead
      apis["tab-1"].updateScene({ appState: { selectedElementIds: { "slide-1:a": true } } });
      const picked = await handleMcpRequest(ctx, "read_drawing_json", { scope: "selection" });
      expect(picked.elements.map((e) => e.id)).toEqual(["slide-1:a"]);
      expect(picked.slide).toEqual({ id: "slide-2", title: "Second" });
      // a slide that has since been deleted is not reported
      apis["tab-1"].getCurrentSlideId = () => "gone";
      expect((await handleMcpRequest(ctx, "read_drawing_json")).slide).toBeNull();
    });

    it("groups slides into sections, and reports the picked slide's section", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      await handleMcpRequest(ctx, "draw_diagram", { ...flow, title: "Second" });
      const steps = apis["tab-1"].updates.filter((u) => u.captureUpdate !== "NEVER").length;
      const reply = await handleMcpRequest(ctx, "update_slides", {
        sections: [{ title: "Story", slides: ["slide-2"] }],
        slides: [{ id: "slide-1", skip: true }],
      });
      expect(reply).toEqual({
        tabId: "tab-1",
        slides: [
          { id: "slide-1", title: flow.title, skipped: true },
          { id: "slide-2", title: "Second", section: "Story" },
        ],
      });
      // one undo step, and nothing shown: the view is the caller's to move
      expect(apis["tab-1"].updates.filter((u) => u.captureUpdate !== "NEVER")).toHaveLength(
        steps + 1,
      );
      apis["tab-1"].getCurrentSlideId = () => "slide-2";
      expect((await handleMcpRequest(ctx, "read_drawing_json")).slide).toEqual({
        id: "slide-2",
        title: "Second",
        section: "Story",
      });
    });
    it("arranges slides as one undo step, keeping the slide in view where it was", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      await handleMcpRequest(ctx, "draw_diagram", { ...flow, title: "Second" });
      const api = apis["tab-1"];
      const slide = async (id) =>
        (await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" })).slides.find(
          (one) => one.id === id,
        );
      // the user is zoomed in on the first slide
      const was = await slide("slide-1");
      api.updateScene({
        appState: { zoom: { value: 2 }, scrollX: 250 - was.x - 10, scrollY: 200 - was.y - 10 },
        captureUpdate: "NEVER",
      });
      const view = api.getAppState();
      api.scrollToContent.mockClear();
      const undoable = () =>
        apis["tab-1"].updates.filter((update) => update.captureUpdate !== "NEVER").length;
      const steps = undoable();
      const reply = await handleMcpRequest(ctx, "arrange_slides", {
        order: ["slide-2"],
        perRow: 1,
      });
      expect(reply).toEqual({
        tabId: "tab-1",
        order: ["slide-2", "slide-1"],
        overlaps: [],
        overflow: [],
      });
      expect(undoable()).toBe(steps + 1);
      const outline = await handleMcpRequest(ctx, "read_drawing_json", { scope: "outline" });
      const [second, first] = outline.slides;
      expect([second.id, first.id]).toEqual(["slide-2", "slide-1"]);
      expect(first.x).toBe(second.x);
      expect(first.y).toBeGreaterThan(second.y + second.height);
      // no zooming out to the whole deck: the view goes with the slide, at the same zoom
      expect(api.scrollToContent).not.toHaveBeenCalled();
      const now = await slide("slide-1");
      expect(now.y).not.toBe(was.y);
      expect(api.getAppState()).toMatchObject({
        zoom: { value: 2 },
        scrollX: view.scrollX - (now.x - was.x),
        scrollY: view.scrollY - (now.y - was.y),
      });
      // arranged the same way again, nothing moves and neither does the view
      const settled = api.getAppState();
      await handleMcpRequest(ctx, "arrange_slides", { order: ["slide-2"], perRow: 1 });
      expect(api.getAppState()).toMatchObject({
        scrollX: settled.scrollX,
        scrollY: settled.scrollY,
      });
    });

    it("gives the outline of a drawing too big to list, and says a far-off view can't be read", async () => {
      await handleMcpRequest(ctx, "draw_diagram", flow);
      await handleMcpRequest(ctx, "add_elements", {
        placement: "exact",
        elements: Array.from({ length: 150 }, (_, i) => ({
          type: "text",
          x: i * 60,
          y: 2000,
          text: "x",
        })),
      });
      await handleMcpRequest(ctx, "add_elements", {
        placement: "exact",
        elements: Array.from({ length: 150 }, (_, i) => ({
          type: "text",
          x: i * 60,
          y: 2100,
          text: "x",
        })),
      });
      const read = await handleMcpRequest(ctx, "read_drawing_json");
      expect(read.scope).toBe("outline");
      expect(read.note).toMatch(/304 elements/);
      expect(read.slides).toHaveLength(1);
      expect(read.unframed.words).toBe(300);

      const far = await handleMcpRequest(ctx, "view_drawing_image");
      expect(far.note).toMatch(/too small to read/);
      expect(far.slides).toEqual([{ id: "slide-1", title: "Ticket flow" }]);
      const near = await handleMcpRequest(ctx, "view_drawing_image", { ids: ["slide-1"] });
      expect(near.note).toBeUndefined();
    });
  });
});
