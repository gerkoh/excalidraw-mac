import { beforeEach, describe, expect, it, vi } from "vitest";
import "../test/excalidrawTextStubs";

const { handleMcpRequest } = await import("./handleMcpRequest");

// A stand-in for one tab's Excalidraw editor: keeps the scene and records updates.
const fakeApi = () => {
  let scene = [];
  return {
    updates: [],
    getSceneElementsIncludingDeleted: () => scene,
    getSceneElements: () => scene.filter((element) => !element.isDeleted),
    getAppState: () => ({ width: 1000, height: 800, isLoading: false }),
    updateScene(update) {
      this.updates.push(update);
      scene = update.elements;
    },
    scrollToContent: vi.fn(),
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
    openPath: vi.fn(async () => "tab-4"),
    markClaudeEdit: vi.fn(),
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
    expect(api.scrollToContent).toHaveBeenCalled();
    expect(ctx.markClaudeEdit).toHaveBeenCalledWith("tab-1");
    // the drawing font loads, with the request's text, before anything is measured
    expect(ctx.loadFonts).toHaveBeenCalledWith(expect.stringContaining("Browser"));
    expect(apis["tab-2"].updates).toHaveLength(0);
  });

  it("targets a hidden tab by id and reads it back", async () => {
    await handleMcpRequest(ctx, "add_elements", {
      tabId: "tab-2",
      elements: [{ id: "note", type: "text", x: 0, y: 0, text: "hello" }],
    });
    const read = await handleMcpRequest(ctx, "read_drawing", { tabId: "tab-2" });
    expect(read.active).toBe(false);
    expect(read.elements).toEqual([expect.objectContaining({ id: "note", text: "hello" })]);
  });

  it("updates and deletes elements", async () => {
    await handleMcpRequest(ctx, "add_elements", {
      elements: [{ id: "box", type: "rectangle", x: 0, y: 0, width: 100, height: 50 }],
    });
    await handleMcpRequest(ctx, "update_elements", { updates: [{ id: "box", x: 40 }] });
    expect((await handleMcpRequest(ctx, "read_drawing")).elements[0].x).toBe(40);
    await handleMcpRequest(ctx, "delete_elements", { ids: ["box"] });
    expect((await handleMcpRequest(ctx, "read_drawing")).elements).toEqual([]);
  });

  it("opens tabs and files through the app, and exports a PNG", async () => {
    expect(await handleMcpRequest(ctx, "new_tab")).toEqual({ tabId: "tab-3" });
    expect(await handleMcpRequest(ctx, "open_file", { filePath: "/d/x.excalidraw" })).toEqual({
      tabId: "tab-4",
    });
    expect(ctx.openPath).toHaveBeenCalledWith("/d/x.excalidraw");
    expect(await handleMcpRequest(ctx, "view_drawing")).toEqual({
      tabId: "tab-1",
      image: "iVBORw0KGgo=",
      mimeType: "image/png",
    });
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
    });
    // an untitled drawing has nowhere to put the image yet
    await expect(handleMcpRequest(ctx, "export_image", { tabId: "tab-2" })).rejects.toThrow(
      /Save this drawing first/,
    );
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

  it("explains bad requests", async () => {
    await expect(handleMcpRequest(ctx, "format_disk")).rejects.toThrow(/Unknown method/);
    await expect(handleMcpRequest(ctx, "read_drawing", { tabId: "tab-9" })).rejects.toThrow(
      /list_tabs/,
    );
    ctx.addTab = () => null;
    await expect(handleMcpRequest(ctx, "new_tab")).rejects.toThrow(/most tabs/);
  });
});
