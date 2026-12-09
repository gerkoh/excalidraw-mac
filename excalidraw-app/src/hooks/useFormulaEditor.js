import { useCallback, useEffect, useState } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { renderLatex } from "../math/latex.js";
import { formulaAt, insertFormula, replaceFormula } from "../math/formulaScene.js";

// The formula dialog for one tab: Edit → Insert Formula… (⌘⇧M) opens it empty, double-clicking
// a formula opens it with that formula's LaTeX. Each insert or edit is one undo step.
// `dialog` is null when closed, else { initialLatex, color, id? } (id: the formula being edited).
export default function useFormulaEditor({ api, active }) {
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    if (!active || !api) return undefined;
    return window.electronAPI.onMenuInsertFormula(() => {
      setDialog({ initialLatex: "", color: api.getAppState().currentItemStrokeColor });
    });
  }, [active, api]);

  // Capture phase, so a formula's double-click opens this instead of Excalidraw's image cropper.
  const onDoubleClickCapture = useCallback(
    (event) => {
      // only on the drawing itself, not on toolbars or menus floating over a formula
      if (!api || event.target?.tagName !== "CANVAS") return;
      const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
      const x = (event.clientX - offsetLeft) / zoom.value - scrollX;
      const y = (event.clientY - offsetTop) / zoom.value - scrollY;
      const formula = formulaAt(api.getSceneElementsIncludingDeleted(), x, y);
      if (!formula) return;
      event.preventDefault();
      event.stopPropagation();
      const { latex, color = "#1e1e1e" } = formula.customData;
      setDialog({ initialLatex: latex, color, id: formula.id });
    },
    [api],
  );

  const submit = useCallback(
    async (latex, rendered) => {
      const current = dialog;
      if (!api || !current) return;
      const elements = api.getSceneElementsIncludingDeleted();
      let result;
      let appState;
      if (current.id) {
        // the formula as first drawn, to keep any scaling the user gave it
        const previous = await renderLatex(current.initialLatex, { color: current.color });
        result = replaceFormula(elements, current.id, latex, { next: rendered, previous });
      } else {
        result = insertFormula(elements, api.getAppState(), latex, rendered, current.color);
        appState = { selectedElementIds: result.selectedElementIds };
      }
      api.addFiles([result.file]);
      api.updateScene({
        elements: result.elements,
        ...(appState && { appState }),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      setDialog(null);
    },
    [api, dialog],
  );

  const cancel = useCallback(() => setDialog(null), []);

  return { dialog, submit, cancel, onDoubleClickCapture };
}
