import { useEffect, useRef, useState } from "react";
import { renderLatex } from "../math/latex.js";
import useUndoCaret from "../hooks/useUndoCaret.js";
import useDraftHistory from "../table/useDraftHistory.js";
import EditorSheet from "./EditorSheet.jsx";
import "./FormulaDialog.css";

const PREVIEW_DELAY_MS = 150;

const svgDataURL = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// Type LaTeX, see it drawn, insert it (or apply an edit). ⌘Enter applies, Escape cancels, ⌘Z
// takes back what was typed and ⇧⌘Z or ⌘Y puts it back.
export default function FormulaDialog({
  theme,
  color,
  initialLatex = "",
  render = renderLatex,
  onSubmit,
  onCancel,
}) {
  const editing = initialLatex !== "";
  const history = useDraftHistory(initialLatex);
  const { value: latex, set: setLatex } = history;
  // { latex, rendered } or { latex, error }, for the text last drawn
  const [preview, setPreview] = useState(null);
  const inputRef = useRef(null);
  const markCaret = useUndoCaret(inputRef, latex);
  const undo = () => {
    markCaret();
    history.undo();
  };
  const redo = () => {
    markCaret();
    history.redo();
  };

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    if (latex.trim() === "") return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const rendered = await render(latex, { color });
        if (!cancelled) setPreview({ latex, rendered });
      } catch (error) {
        if (!cancelled) setPreview({ latex, error: error.message });
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [latex, color, render]);

  // only what has been drawn for exactly this text counts (empty text shows the hint)
  const current = latex.trim() !== "" && preview?.latex === latex ? preview : null;
  const ready = current?.rendered ?? null;
  const submit = () => {
    if (ready) onSubmit(latex, ready);
  };

  return (
    <EditorSheet
      name="formula"
      theme={theme}
      title={editing ? "Edit Formula" : "Insert Formula"}
      grow="preview"
      minRest={240}
      preview={
        current?.error ? (
          <p role="alert">{current.error}</p>
        ) : ready ? (
          <img alt="Formula preview" src={svgDataURL(ready.svg)} />
        ) : (
          <p className="formula-dialog-hint">The formula appears here as you type.</p>
        )
      }
      submitLabel={editing ? "Apply" : "Insert"}
      canSubmit={Boolean(ready)}
      onSubmit={submit}
      onCancel={onCancel}
      undo={undo}
      redo={redo}
    >
      <textarea
        ref={inputRef}
        aria-label="LaTeX"
        spellCheck={false}
        placeholder="e.g. \frac{a}{b} + \sqrt{x^2 + 1}"
        value={latex}
        onChange={(event) => setLatex(event.target.value, "latex")}
      />
    </EditorSheet>
  );
}
