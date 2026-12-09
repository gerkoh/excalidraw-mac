import { useEffect, useRef, useState } from "react";
import { renderLatex } from "../math/latex.js";
import "./FormulaDialog.css";

const PREVIEW_DELAY_MS = 150;

const svgDataURL = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

// Type LaTeX, see it drawn, insert it (or apply an edit). ⌘Enter applies, Escape cancels.
export default function FormulaDialog({
  theme,
  color,
  initialLatex = "",
  render = renderLatex,
  onSubmit,
  onCancel,
}) {
  const editing = initialLatex !== "";
  const [latex, setLatex] = useState(initialLatex);
  // { latex, rendered } or { latex, error }, for the text last drawn
  const [preview, setPreview] = useState(null);
  const inputRef = useRef(null);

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

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    }
  };

  return (
    <div className={`formula-dialog-backdrop theme-${theme}`} onPointerDown={onCancel}>
      <div
        className="formula-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="formula-dialog-title"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 id="formula-dialog-title">{editing ? "Edit Formula" : "Insert Formula"}</h2>
        <textarea
          ref={inputRef}
          aria-label="LaTeX"
          spellCheck={false}
          placeholder="e.g. \frac{a}{b} + \sqrt{x^2 + 1}"
          value={latex}
          onChange={(event) => setLatex(event.target.value)}
        />
        <div className="formula-dialog-preview">
          {current?.error ? (
            <p role="alert">{current.error}</p>
          ) : ready ? (
            <img alt="Formula preview" src={svgDataURL(ready.svg)} />
          ) : (
            <p className="formula-dialog-hint">The formula appears here as you type.</p>
          )}
        </div>
        <div className="formula-dialog-buttons">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!ready} onClick={submit}>
            {editing ? "Apply" : "Insert"}
          </button>
        </div>
      </div>
    </div>
  );
}
