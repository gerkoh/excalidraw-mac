import { useEffect, useMemo, useRef, useState } from "react";
import { renderPlot } from "../math/plot.js";
import "./FormulaDialog.css";

const svgDataURL = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const asText = (value) => (value === undefined ? "" : String(value));

// The plot the fields describe, or the reason they don't describe one yet.
const readFields = ({ functionsText, xFrom, xTo, yFrom, yTo }, previousColors) => {
  const lines = functionsText
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (lines.length === 0) return { empty: true };
  const functions = lines.map((expression, index) =>
    previousColors[index] ? { expression, color: previousColors[index] } : { expression },
  );
  const plot = { functions, xRange: [Number(xFrom), Number(xTo)] };
  if (xFrom.trim() === "" || xTo.trim() === "") return { error: "Give both ends of the x range." };
  if ((yFrom.trim() === "") !== (yTo.trim() === "")) {
    return { error: "Give both ends of the y range, or leave both empty to fit the curves." };
  }
  if (yFrom.trim() !== "") plot.yRange = [Number(yFrom), Number(yTo)];
  return { plot };
};

// Type functions of x, one per line, see them plotted, insert the graph (or apply an edit).
// ⌘Enter applies, Escape cancels.
export default function GraphDialog({ theme, initialPlot = null, onSubmit, onCancel }) {
  const editing = initialPlot !== null;
  const [fields, setFields] = useState(() => ({
    functionsText: initialPlot?.functions.map((fn) => fn.expression).join("\n") ?? "",
    xFrom: asText(initialPlot?.xRange[0] ?? -10),
    xTo: asText(initialPlot?.xRange[1] ?? 10),
    yFrom: asText(initialPlot?.yRange?.[0]),
    yTo: asText(initialPlot?.yRange?.[1]),
  }));
  const inputRef = useRef(null);
  useEffect(() => inputRef.current?.focus(), []);

  const previousColors = useMemo(
    () => initialPlot?.functions.map((fn) => fn.color) ?? [],
    [initialPlot],
  );
  // plotting is quick (a few hundred points per curve), so it follows every keystroke
  const preview = useMemo(() => {
    const read = readFields(fields, previousColors);
    if (!read.plot) return read;
    try {
      return { plot: read.plot, rendered: renderPlot(read.plot) };
    } catch (error) {
      return { error: error.message };
    }
  }, [fields, previousColors]);

  const set = (name) => (event) =>
    setFields((current) => ({ ...current, [name]: event.target.value }));
  const submit = () => {
    if (preview.rendered) onSubmit(preview.plot, preview.rendered);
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

  const range = (label, name) => (
    <label className="formula-dialog-range">
      {label}
      <input type="number" aria-label={label} value={fields[name]} onChange={set(name)} />
    </label>
  );

  return (
    <div className={`formula-dialog-backdrop theme-${theme}`} onPointerDown={onCancel}>
      <div
        className="formula-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="graph-dialog-title"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 id="graph-dialog-title">{editing ? "Edit Graph" : "Insert Graph"}</h2>
        <textarea
          ref={inputRef}
          aria-label="Functions"
          spellCheck={false}
          placeholder={"One function of x per line, e.g.\nx^2 - 2\nsin(2x)"}
          value={fields.functionsText}
          onChange={set("functionsText")}
        />
        <div className="formula-dialog-ranges">
          {range("x from", "xFrom")}
          {range("x to", "xTo")}
          {range("y from", "yFrom")}
          {range("y to", "yTo")}
        </div>
        <div className="formula-dialog-preview">
          {preview.error ? (
            <p role="alert">{preview.error}</p>
          ) : preview.rendered ? (
            <img alt="Graph preview" src={svgDataURL(preview.rendered.svg)} />
          ) : (
            <p className="formula-dialog-hint">
              The graph appears here as you type. Leave the y range empty to fit the curves.
            </p>
          )}
        </div>
        <div className="formula-dialog-buttons">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!preview.rendered} onClick={submit}>
            {editing ? "Apply" : "Insert"}
          </button>
        </div>
      </div>
    </div>
  );
}
