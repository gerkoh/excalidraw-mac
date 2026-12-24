import { useEffect, useMemo, useRef } from "react";
import { renderPlot } from "../math/plot.js";
import useUndoCaret from "../hooks/useUndoCaret.js";
import useDraftHistory from "../table/useDraftHistory.js";
import EditorSheet from "./EditorSheet.jsx";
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
// ⌘Enter applies, Escape cancels, ⌘Z takes back a change in any of the fields and ⇧⌘Z or ⌘Y
// does it again.
export default function GraphDialog({ theme, initialPlot = null, onSubmit, onCancel }) {
  const editing = initialPlot !== null;
  const history = useDraftHistory({
    functionsText: initialPlot?.functions.map((fn) => fn.expression).join("\n") ?? "",
    xFrom: asText(initialPlot?.xRange[0] ?? -10),
    xTo: asText(initialPlot?.xRange[1] ?? 10),
    yFrom: asText(initialPlot?.yRange?.[0]),
    yTo: asText(initialPlot?.yRange?.[1]),
  });
  const { value: fields, set: setFields } = history;
  const inputRef = useRef(null);
  const markCaret = useUndoCaret(inputRef, fields.functionsText);
  const undo = () => {
    markCaret();
    history.undo();
  };
  const redo = () => {
    markCaret();
    history.redo();
  };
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

  const set = (name) => (event) => setFields({ ...fields, [name]: event.target.value }, name);
  const submit = () => {
    if (preview.rendered) onSubmit(preview.plot, preview.rendered);
  };
  const range = (label, name) => (
    <label className="formula-dialog-range">
      {label}
      <input type="number" aria-label={label} value={fields[name]} onChange={set(name)} />
    </label>
  );

  return (
    <EditorSheet
      name="graph"
      theme={theme}
      className="graph-dialog"
      title={editing ? "Edit Graph" : "Insert Graph"}
      grow="preview"
      minRest={320}
      preview={
        preview.error ? (
          <p role="alert">{preview.error}</p>
        ) : preview.rendered ? (
          <img alt="Graph preview" src={svgDataURL(preview.rendered.svg)} />
        ) : (
          <p className="formula-dialog-hint">
            The graph appears here as you type. Leave the y range empty to fit the curves.
          </p>
        )
      }
      submitLabel={editing ? "Apply" : "Insert"}
      canSubmit={Boolean(preview.rendered)}
      onSubmit={submit}
      onCancel={onCancel}
      undo={undo}
      redo={redo}
    >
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
    </EditorSheet>
  );
}
