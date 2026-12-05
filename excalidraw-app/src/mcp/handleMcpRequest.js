import { CaptureUpdateAction, exportToBlob } from "@excalidraw/excalidraw";
import { tabLabel } from "../tabs/tabModel";
import {
  addElements,
  deleteElements,
  layoutDiagram,
  summarizeElements,
  updateElements,
} from "./sceneOps";

// Runs one request from Claude (relayed by main over IPC) against this window's tabs.
// Tab ids here are this window's own ("tab-3"); main adds the window prefix.
//
// ctx: {
//   getSession(): { tabs, activeId }
//   waitForApi(tabId): Promise<ExcalidrawImperativeAPI>   resolves once the tab's canvas is ready
//   addTab(): string | null                               new tab id, or null at the tab cap
//   openPath(filePath): Promise<string | null>            id of the tab showing that file
//   markClaudeEdit(tabId): void                           flashes the "Claude" marker on the tab
//   exportPng?(api): Promise<string>                      base64 PNG (injectable for tests)
// }

const describeTab = (tab, activeId) => ({
  tabId: tab.id,
  name: tabLabel(tab.filePath ?? tab.initialFilePath),
  filePath: tab.filePath ?? tab.initialFilePath ?? null,
  unsaved: Boolean(tab.dirty),
  active: tab.id === activeId,
});

const resolveTab = (ctx, tabId) => {
  const session = ctx.getSession();
  if (!session) throw new Error("This window is still loading.");
  const id = tabId ?? session.activeId;
  const tab = session.tabs.find((candidate) => candidate.id === id);
  if (!tab) throw new Error(`No tab with id "${tabId}". Call list_tabs for the open tabs.`);
  return { tab, session };
};

const blobToBase64 = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1]);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });

const defaultExportPng = async (api) => {
  const elements = api.getSceneElements();
  if (elements.length === 0) throw new Error("The drawing is empty.");
  const blob = await exportToBlob({
    elements,
    appState: { ...api.getAppState(), exportBackground: true, exportWithDarkMode: false },
    files: api.getFiles(),
    mimeType: "image/png",
    maxWidthOrHeight: 1600,
    exportPadding: 24,
  });
  return blobToBase64(blob);
};

// One undoable step, so ⌘Z takes back exactly what Claude did in this call.
const applyScene = (api, elements) => {
  api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
};

const editTab = async (ctx, tabId, edit) => {
  const { tab } = resolveTab(ctx, tabId);
  const api = await ctx.waitForApi(tab.id);
  const result = edit(api.getSceneElementsIncludingDeleted());
  applyScene(api, result.elements);
  ctx.markClaudeEdit(tab.id);
  return { api, tab, result };
};

const showAdded = (api, added) => {
  const shapes = added.filter((element) => !element.containerId);
  if (shapes.length === 0) return;
  api.scrollToContent(shapes, { fitToViewport: true, viewportZoomFactor: 0.85, animate: true });
};

const handlers = {
  list_tabs: async (ctx) => {
    const session = ctx.getSession();
    if (!session) return { tabs: [] };
    return { tabs: session.tabs.map((tab) => describeTab(tab, session.activeId)) };
  },

  read_drawing: async (ctx, { tabId } = {}) => {
    const { tab, session } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    return {
      ...describeTab(tab, session.activeId),
      elements: summarizeElements(api.getSceneElementsIncludingDeleted()),
    };
  },

  view_drawing: async (ctx, { tabId } = {}) => {
    const { tab } = resolveTab(ctx, tabId);
    const api = await ctx.waitForApi(tab.id);
    const png = await (ctx.exportPng ?? defaultExportPng)(api);
    return { tabId: tab.id, image: png, mimeType: "image/png" };
  },

  add_elements: async (ctx, { tabId, elements, placement } = {}) => {
    const { api, tab, result } = await editTab(ctx, tabId, (scene) =>
      addElements(scene, elements, { placement }),
    );
    showAdded(api, result.added);
    return { tabId: tab.id, addedIds: result.added.map((element) => element.id) };
  },

  draw_diagram: async (ctx, { tabId, nodes, edges, direction } = {}) => {
    const specs = layoutDiagram({ nodes, edges, direction });
    const { api, tab, result } = await editTab(ctx, tabId, (scene) => addElements(scene, specs));
    showAdded(api, result.added);
    return { tabId: tab.id, addedIds: result.added.map((element) => element.id) };
  },

  update_elements: async (ctx, { tabId, updates } = {}) => {
    if (!Array.isArray(updates) || updates.length === 0) throw new Error("No updates given.");
    const { tab } = await editTab(ctx, tabId, (scene) => ({
      elements: updateElements(scene, updates),
    }));
    return { tabId: tab.id, updatedIds: updates.map((update) => update.id) };
  },

  delete_elements: async (ctx, { tabId, ids } = {}) => {
    if (!Array.isArray(ids) || ids.length === 0) throw new Error("No element ids given.");
    const { tab } = await editTab(ctx, tabId, (scene) => ({
      elements: deleteElements(scene, ids),
    }));
    return { tabId: tab.id, deletedIds: ids };
  },

  new_tab: async (ctx) => {
    const tabId = ctx.addTab();
    if (!tabId) throw new Error("This window already has the most tabs it can hold.");
    ctx.markClaudeEdit(tabId);
    return { tabId };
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
