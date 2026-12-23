import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, renderHook } from "@testing-library/react";
// a table is measured with the browser's canvas, which jsdom lacks
import "../test/excalidrawTextStubs";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import useFormulaEditor from "./useFormulaEditor";
import { renderLatex } from "../math/latex.js";
import { insertFormula, insertGraph } from "../math/formulaScene.js";
import { renderPlot } from "../math/plot.js";
import { renderCode } from "../code/codeBlock.js";
import { insertCode, insertDataTable } from "../math/formulaScene.js";
import { normalizeTable, renderTable } from "../table/dataTable.js";

let menuHandler;
let graphMenuHandler;
let codeMenuHandler;
let tableMenuHandler;
beforeEach(() => {
  tableMenuHandler = undefined;
  menuHandler = undefined;
  graphMenuHandler = undefined;
  codeMenuHandler = undefined;
  window.electronAPI = {
    onMenuInsertFormula: vi.fn((callback) => {
      menuHandler = callback;
      return () => {
        menuHandler = undefined;
      };
    }),
    onMenuInsertGraph: vi.fn((callback) => {
      graphMenuHandler = callback;
      return () => {
        graphMenuHandler = undefined;
      };
    }),
    onMenuInsertCode: vi.fn((callback) => {
      codeMenuHandler = callback;
      return () => {
        codeMenuHandler = undefined;
      };
    }),
    onMenuInsertTable: vi.fn((callback) => {
      tableMenuHandler = callback;
      return () => {
        tableMenuHandler = undefined;
      };
    }),
  };
});
afterEach(cleanup);

// the editor API the hook uses, holding a scene
const fakeApi = (elements = []) => {
  const api = {
    elements,
    appState: {
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
      width: 1000,
      height: 800,
      offsetLeft: 0,
      offsetTop: 40,
      currentItemStrokeColor: "#2f9e44",
    },
    getSceneElementsIncludingDeleted: () => api.elements,
    getAppState: () => api.appState,
    addFiles: vi.fn(),
    updateScene: vi.fn(({ elements: next }) => {
      if (next) api.elements = next;
    }),
  };
  return api;
};

const doubleClick = (clientX, clientY, target = { tagName: "CANVAS" }) => ({
  clientX,
  clientY,
  target,
  preventDefault: vi.fn(),
  stopPropagation: vi.fn(),
});

describe("useFormulaEditor", () => {
  it("Insert Formula… opens the dialog in the current stroke colour, and inserting adds it", async () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => menuHandler());
    expect(result.current.dialog).toEqual({ kind: "formula", initialLatex: "", color: "#2f9e44" });

    const rendered = await renderLatex("x^2", { color: "#2f9e44" });
    await act(() => result.current.submit("x^2", rendered));

    expect(result.current.dialog).toBe(null);
    const [file] = api.addFiles.mock.calls[0][0];
    const update = api.updateScene.mock.calls[0][0];
    const [formula] = update.elements;
    expect(formula.customData).toEqual({ latex: "x^2", color: "#2f9e44" });
    expect(formula.fileId).toBe(file.id);
    expect(update.appState.selectedElementIds).toEqual({ [formula.id]: true });
    // one undo step
    expect(update.captureUpdate).toBe(CaptureUpdateAction.IMMEDIATELY);
  });

  it("only the tab on screen answers the menu", () => {
    renderHook(() => useFormulaEditor({ api: fakeApi(), active: false }));
    expect(menuHandler).toBeUndefined();
  });

  it("double-clicking a formula edits it, and applying swaps it in place", async () => {
    const rendered = await renderLatex("a+b", { color: "#e03131" });
    const placed = insertFormula([], fakeApi().appState, "a+b", rendered, "#e03131");
    const api = fakeApi(placed.elements);
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));

    // the formula's middle on screen: the canvas starts 40 px down (offsetTop)
    const event = doubleClick(500, 400 + 40);
    act(() => result.current.onDoubleClickCapture(event));
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(result.current.dialog).toEqual({
      kind: "formula",
      initialLatex: "a+b",
      color: "#e03131",
      id: placed.element.id,
    });

    const next = await renderLatex("a+b+c", { color: "#e03131" });
    await act(() => result.current.submit("a+b+c", next));
    const [updated] = api.updateScene.mock.calls[0][0].elements;
    expect(updated.id).toBe(placed.element.id);
    expect(updated.customData.latex).toBe("a+b+c");
    expect(updated.fileId).not.toBe(placed.element.fileId);
    expect(updated.width).toBeCloseTo(next.width);
  });

  it("a double-click on a toolbar over a formula is left alone", async () => {
    const rendered = await renderLatex("a", { color: "#1e1e1e" });
    const placed = insertFormula([], fakeApi().appState, "a", rendered, "#1e1e1e");
    const api = fakeApi(placed.elements);
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    const event = doubleClick(500, 440, { tagName: "BUTTON" });
    act(() => result.current.onDoubleClickCapture(event));
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(result.current.dialog).toBe(null);
  });

  it("double-clicking anything else is left to Excalidraw", () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    const event = doubleClick(10, 10);
    act(() => result.current.onDoubleClickCapture(event));
    expect(event.stopPropagation).not.toHaveBeenCalled();
    expect(result.current.dialog).toBe(null);
  });

  it("cancel closes the dialog without touching the drawing", () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => menuHandler());
    act(() => result.current.cancel());
    expect(result.current.dialog).toBe(null);
    expect(api.updateScene).not.toHaveBeenCalled();
  });

  it("Insert Graph… opens the graph dialog, and inserting adds the graph", async () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => graphMenuHandler());
    expect(result.current.dialog).toEqual({ kind: "graph", plot: null });

    const plot = { functions: [{ expression: "x^2" }], xRange: [-5, 5] };
    await act(() => result.current.submit(plot, renderPlot(plot)));
    const [graph] = api.updateScene.mock.calls[0][0].elements;
    expect(graph.customData).toEqual({ plot });
    expect(result.current.dialog).toBe(null);
  });

  it("double-clicking a graph opens it in the graph dialog, and applying redraws it", async () => {
    const plot = { functions: [{ expression: "x" }], xRange: [-5, 5] };
    const placed = insertGraph([], fakeApi().appState, plot, renderPlot(plot));
    const api = fakeApi(placed.elements);
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => result.current.onDoubleClickCapture(doubleClick(500, 440)));
    expect(result.current.dialog).toEqual({ kind: "graph", plot, id: placed.element.id });

    const next = { ...plot, functions: [{ expression: "x^3" }] };
    await act(() => result.current.submit(next, renderPlot(next)));
    const [updated] = api.updateScene.mock.calls[0][0].elements;
    expect(updated.id).toBe(placed.element.id);
    expect(updated.customData.plot).toEqual(next);
  });

  it("Insert Code Block… opens the code dialog, and inserting adds the block", async () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => codeMenuHandler());
    expect(result.current.dialog).toEqual({ kind: "code", code: null });

    const code = { source: "int x = 1;", language: "cpp" };
    await act(() => result.current.submit(code, renderCode(code.source, code)));
    const update = api.updateScene.mock.calls[0][0];
    const [block] = update.elements;
    expect(block.customData).toEqual({ code });
    expect(update.appState.selectedElementIds).toEqual({ [block.id]: true });
    expect(update.captureUpdate).toBe(CaptureUpdateAction.IMMEDIATELY);
    expect(result.current.dialog).toBe(null);
  });

  it("double-clicking a code block edits it, keeping the size the user gave it", async () => {
    const code = { source: "int x = 1;", language: "cpp" };
    const first = renderCode(code.source, code);
    const placed = insertCode([], fakeApi().appState, code, first);
    const doubled = { ...placed.element, width: first.width * 2, height: first.height * 2 };
    const api = fakeApi([doubled]);
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => result.current.onDoubleClickCapture(doubleClick(500, 440)));
    expect(result.current.dialog).toEqual({ kind: "code", code, id: placed.element.id });

    const next = { source: "# Notes\n- one", language: "markdown" };
    const rendered = renderCode(next.source, next);
    await act(() => result.current.submit(next, rendered));
    const [updated] = api.updateScene.mock.calls[0][0].elements;
    expect(updated.id).toBe(placed.element.id);
    expect(updated.customData.code).toEqual(next);
    expect(updated.width).toBeCloseTo(rendered.width * 2);
  });

  // every character 10px wide
  const measure = (text) => text.length * 10;
  const accounts = normalizeTable({
    columns: [{ name: "Account", type: "code" }, { name: "Member" }],
    rows: [
      ["u-305", true],
      ["u-104", false],
    ],
  });

  it("Insert General Table… opens the table dialog, and inserting adds the table", async () => {
    const api = fakeApi();
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => tableMenuHandler());
    expect(result.current.dialog).toEqual({ kind: "table", table: null });

    await act(() => result.current.submit(accounts, renderTable(accounts, { measure })));
    const update = api.updateScene.mock.calls[0][0];
    const [picture] = update.elements;
    expect(picture.customData).toEqual({ table: accounts });
    expect(update.appState.selectedElementIds).toEqual({ [picture.id]: true });
    expect(update.captureUpdate).toBe(CaptureUpdateAction.IMMEDIATELY);
    expect(result.current.dialog).toBe(null);
  });

  it("double-clicking a table edits it, keeping the size the user gave it", async () => {
    const first = renderTable(accounts, { measure });
    const placed = insertDataTable([], fakeApi().appState, accounts, first);
    const doubled = { ...placed.element, width: first.width * 2, height: first.height * 2 };
    const api = fakeApi([doubled]);
    const { result } = renderHook(() => useFormulaEditor({ api, active: true }));
    act(() => result.current.onDoubleClickCapture(doubleClick(500, 440)));
    expect(result.current.dialog).toEqual({
      kind: "table",
      table: accounts,
      id: placed.element.id,
    });

    const next = normalizeTable({ ...accounts, rows: [...accounts.rows, ["u-219", false]] });
    const rendered = renderTable(next, { measure });
    await act(() => result.current.submit(next, rendered));
    const [updated] = api.updateScene.mock.calls[0][0].elements;
    expect(updated.id).toBe(placed.element.id);
    expect(updated.customData.table).toEqual(next);
    expect(updated.width).toBeCloseTo(rendered.width * 2);
    expect(updated.height).toBeCloseTo(rendered.height * 2);
  });
});
