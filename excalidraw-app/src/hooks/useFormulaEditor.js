import { useCallback, useEffect, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { renderLatex } from "../math/latex.js";
import {
  insertCode,
  insertDataTable,
  insertFormula,
  insertGraph,
  isCodeBlock,
  isDataTable,
  isGraph,
  mathImageAt,
  replaceCode,
  replaceDataTable,
  replaceFormula,
  replaceGraph,
} from "../math/formulaScene.js";

// The formula, graph, code block and table dialogs for one tab. Edit → Insert Formula… (⌘⇧M),
// Insert Graph…, Insert Code Block… and Insert General Table… open them empty; double-clicking a
// formula, graph, code block or table opens its dialog with what it was drawn from. Each insert
// or edit is one undo step.
// `dialog` is null when closed, else
//   { kind: "formula", initialLatex, color, id? }, { kind: "graph", plot, id? },
//   { kind: "code", code, id? } or { kind: "table", table, id? }
// (id: the picture being edited; plot, code or table null for a new one).
export default function useFormulaEditor({ api, active }) {
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    if (!active || !api) return undefined;
    const unsubscribes = [
      window.electronAPI.onMenuInsertFormula(() => {
        const color = api.getAppState().currentItemStrokeColor;
        setDialog({ kind: "formula", initialLatex: "", color });
      }),
      window.electronAPI.onMenuInsertGraph(() => setDialog({ kind: "graph", plot: null })),
      window.electronAPI.onMenuInsertCode(() => setDialog({ kind: "code", code: null })),
      window.electronAPI.onMenuInsertTable(() => setDialog({ kind: "table", table: null })),
    ];
    return () => unsubscribes.forEach((unsubscribe) => unsubscribe?.());
  }, [active, api]);

  // Capture phase, so a double-click opens these instead of Excalidraw's image cropper.
  const onDoubleClickCapture = useCallback(
    (event) => {
      // only on the drawing itself, not on toolbars or menus floating over a picture
      if (!api || event.target?.tagName !== "CANVAS") return;
      const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
      const x = (event.clientX - offsetLeft) / zoom.value - scrollX;
      const y = (event.clientY - offsetTop) / zoom.value - scrollY;
      const picture = mathImageAt(api.getSceneElementsIncludingDeleted(), x, y);
      if (!picture) return;
      event.preventDefault();
      event.stopPropagation();
      if (isGraph(picture)) {
        setDialog({ kind: "graph", plot: picture.customData.plot, id: picture.id });
      } else if (isDataTable(picture)) {
        setDialog({ kind: "table", table: picture.customData.table, id: picture.id });
      } else if (isCodeBlock(picture)) {
        setDialog({ kind: "code", code: picture.customData.code, id: picture.id });
      } else {
        const { latex, color = "#1e1e1e" } = picture.customData;
        setDialog({ kind: "formula", initialLatex: latex, color, id: picture.id });
      }
    },
    [api],
  );

  // value: the LaTeX for a formula, the plot for a graph, { source, language } for code,
  // the table for a table;
  // rendered: what the dialog previewed
  const submit = useCallback(
    async (value, rendered) => {
      if (!api || !dialog) return;
      const elements = api.getSceneElementsIncludingDeleted();
      const appState = api.getAppState();
      let result;
      if (dialog.kind === "table" && dialog.id) {
        // the table as first drawn, to keep any scaling the user gave it (only its size is
        // used, so it is drawn without its fonts)
        const { renderTable } = await import("../table/dataTable.js");
        const previous = renderTable(dialog.table);
        result = replaceDataTable(elements, dialog.id, value, { next: rendered, previous });
      } else if (dialog.kind === "table") {
        result = insertDataTable(elements, appState, value, rendered);
      } else if (dialog.kind === "code" && dialog.id) {
        // the block as first drawn, to keep any scaling the user gave it
        const { renderCode } = await import("../code/codeBlock.js");
        const previous = renderCode(dialog.code.source, { language: dialog.code.language });
        result = replaceCode(elements, dialog.id, value, { next: rendered, previous });
      } else if (dialog.kind === "code") {
        result = insertCode(elements, appState, value, rendered);
      } else if (dialog.kind === "graph" && dialog.id) {
        // redrawn at its current size, so labels stay sharp and the shape doesn't change
        const { width, height } = elements.find((element) => element.id === dialog.id);
        const { renderPlot } = await import("../math/plot.js");
        const next = renderPlot({ ...value, width, height });
        result = replaceGraph(elements, dialog.id, value, { next, previous: next });
      } else if (dialog.kind === "graph") {
        result = insertGraph(elements, appState, value, rendered);
      } else if (dialog.id) {
        // the formula as first drawn, to keep any scaling the user gave it
        const previous = await renderLatex(dialog.initialLatex, { color: dialog.color });
        result = replaceFormula(elements, dialog.id, value, { next: rendered, previous });
      } else {
        result = insertFormula(elements, appState, value, rendered, dialog.color);
      }
      api.addFiles([result.file]);
      api.updateScene({
        elements: result.elements,
        ...(result.selectedElementIds && {
          appState: { selectedElementIds: result.selectedElementIds },
        }),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      setDialog(null);
    },
    [api, dialog],
  );

  const cancel = useCallback(() => setDialog(null), []);

  return { dialog, submit, cancel, onDoubleClickCapture };
}
