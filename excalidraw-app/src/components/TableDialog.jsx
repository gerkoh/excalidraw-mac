import { useEffect, useRef, useState } from "react";
import {
  CALCULATIONS,
  COLUMN_TYPES,
  TABLE_KINDS,
  normalizeTable,
  renderTable,
  tableText,
} from "../table/dataTable.js";
import { tableFontCss } from "../table/tableFonts.js";
import {
  addColumn,
  addRow,
  blankDraft,
  canAddColumn,
  canAddRow,
  clipboardCells,
  fromDraft,
  pasteCells,
  removeColumn,
  removeRow,
  setCell,
  setColumn,
  setFooter,
  setFooterCell,
  toDraft,
  toggleHighlight,
} from "../table/tableEdit.js";
import useDraftHistory from "../table/useDraftHistory.js";
import "./FormulaDialog.css";

// What the choices are called in the grid. Claude's tool keeps the short names.
const TYPE_LABELS = {
  text: "Words",
  code: "Code or ID",
  number: "Number",
  badge: "Coloured label",
  check: "Checkbox",
};
const TYPE_HINT =
  "How this column's cells are drawn. Words wrap onto lines; Code or ID uses the typewriter " +
  "font; Number is right-aligned; Coloured label is a pill, the same value always the same " +
  "colour; Checkbox is a ticked or empty box.";
const CALCULATION_LABELS = {
  count: "Count",
  unique: "Count different",
  sum: "Sum",
  average: "Average",
  min: "Lowest",
  max: "Highest",
  checked: "Number ticked",
};
const CALCULATION_HINT = "A result shown under this column, worked out from its cells.";

// whether the grid last filled the window: a table worth enlarging once is large next time too
const EXPANDED_KEY = "tableDialogExpanded";
const wasExpanded = () => window.localStorage?.getItem(EXPANDED_KEY) === "true";

// how tall the preview was last dragged to; null until it has been, when the sheet decides
const PREVIEW_HEIGHT_KEY = "tableDialogPreviewHeight";
const lastPreviewHeight = () => {
  const saved = Number(window.localStorage?.getItem(PREVIEW_HEIGHT_KEY));
  return Number.isFinite(saved) && saved > 0 ? saved : null;
};
const MIN_PREVIEW_HEIGHT = 60;
// what the grid keeps however far the divider is dragged
const MIN_GRID_ROOM = 300;
const KEY_STEP = 24;

// Two arrows pointing apart (enlarge) or together (back to the small sheet).
const ExpandIcon = ({ expanded }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path
      d={
        expanded
          ? "M9.5 2.5v4h4M13.5 2.5l-4 4M6.5 13.5v-4h-4M2.5 13.5l4-4"
          : "M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5l4.5-4.5"
      }
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

const svgDataURL = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const PREVIEW_DELAY_MS = 200;

// The table as a picture, with the drawing's fonts in it.
const draw = async (draft) => {
  const table = normalizeTable(fromDraft(draft));
  const fontCss = await tableFontCss(tableText(table));
  return { table, rendered: renderTable(table, { fontCss }) };
};

// A grid to fill in or change a table: a field per cell, a type and a calculation per column,
// rows and columns added and removed, rows marked, an optional footer row. Cells copied from a
// spreadsheet paste into the grid from the field they are pasted into. Return goes down a row,
// ⌘Enter applies, Escape cancels. The button in the corner makes the sheet fill the window (the
// tab's own area, not the screen), for a table too large for the small grid.
export default function TableDialog({ theme, initialTable = null, onSubmit, onCancel }) {
  const editing = initialTable !== null;
  // every change is a step ⌘Z takes back; typing in one field is one step (see useDraftHistory)
  const history = useDraftHistory(editing ? toDraft(initialTable) : blankDraft());
  const { value: draft, set: setDraft, undo, redo } = history;
  const kind = TABLE_KINDS[draft.kind] ?? TABLE_KINDS.general;
  const [preview, setPreview] = useState({});
  const [expanded, setExpanded] = useState(wasExpanded);
  const toggleExpanded = () => {
    window.localStorage?.setItem(EXPANDED_KEY, String(!expanded));
    setExpanded(!expanded);
  };
  const [previewHeight, setPreviewHeight] = useState(lastPreviewHeight);
  const sheetRef = useRef(null);
  const previewRef = useRef(null);
  const dragRef = useRef(null);
  const gridRef = useRef(null);
  const focusRef = useRef(null);

  useEffect(() => gridRef.current?.querySelector("tbody input")?.focus(), []);

  // the field to move to once the grid has the row or column it is in
  useEffect(() => {
    if (!focusRef.current) return;
    gridRef.current?.querySelector(`[data-cell="${focusRef.current}"]`)?.focus();
    focusRef.current = null;
  });

  // the preview follows the typing after a short pause: its fonts are cut to its characters
  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const { rendered } = await draw(draft);
        if (!stale) setPreview({ rendered });
      } catch (error) {
        if (!stale) setPreview({ error: error.message });
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [draft]);

  // ⌘Z and ⇧⌘Z belong to the grid while it is open, wherever the focus is: caught before a
  // field's own undo (which knows nothing of rows added or removed) and before the drawing's.
  useEffect(() => {
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "y" || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, redo]);

  const submit = async () => {
    try {
      const { table, rendered } = await draw(draft);
      onSubmit(table, rendered);
    } catch (error) {
      setPreview({ error: error.message });
    }
  };

  // The divider between the grid and the preview: dragged up the preview grows and the grid
  // gives way, dragged down the other way round. A double-click hands the heights back.
  const resizePreview = (height) => {
    const room = (sheetRef.current?.getBoundingClientRect().height ?? 0) - MIN_GRID_ROOM;
    const next = Math.round(Math.max(MIN_PREVIEW_HEIGHT, Math.min(height, room)));
    setPreviewHeight(next);
    window.localStorage?.setItem(PREVIEW_HEIGHT_KEY, String(next));
  };
  const previewHeightNow = () => previewRef.current?.getBoundingClientRect().height ?? 0;
  const onDividerDown = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { y: event.clientY, height: previewHeightNow() };
  };
  const onDividerMove = (event) => {
    if (!dragRef.current) return;
    resizePreview(dragRef.current.height - (event.clientY - dragRef.current.y));
  };
  const onDividerUp = () => {
    dragRef.current = null;
  };
  const onDividerKey = (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    resizePreview(previewHeightNow() + (event.key === "ArrowUp" ? KEY_STEP : -KEY_STEP));
  };
  const resetPreviewHeight = () => {
    setPreviewHeight(null);
    window.localStorage?.removeItem(PREVIEW_HEIGHT_KEY);
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    } else if (event.key === "Enter" && event.target.dataset?.cell) {
      // down a row, adding one after the last
      event.preventDefault();
      const [row, column] = event.target.dataset.cell.split(":").map(Number);
      if (row === draft.rows.length - 1) {
        if (!canAddRow(draft)) return;
        setDraft(addRow(draft));
      }
      focusRef.current = `${row + 1}:${column}`;
      gridRef.current?.querySelector(`[data-cell="${row + 1}:${column}"]`)?.focus();
    }
  };

  const onPaste = (row, column) => (event) => {
    const cells = clipboardCells(event.clipboardData.getData("text/plain"));
    if (!cells) return;
    event.preventDefault();
    setDraft(pasteCells(draft, row, column, cells));
  };

  return (
    <div
      className={`formula-dialog-backdrop theme-${theme}${expanded ? " table-dialog-full" : ""}`}
      onPointerDown={onCancel}
    >
      <div
        className="formula-dialog table-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="table-dialog-title"
        ref={sheetRef}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="code-dialog-header">
          <h2 id="table-dialog-title">
            {editing ? "Edit" : "Insert"} {kind.label}
          </h2>
          <input
            className="table-dialog-caption"
            aria-label="Caption"
            placeholder="Caption (optional)"
            value={draft.title}
            onChange={(event) => setDraft({ ...draft, title: event.target.value }, "caption")}
          />
          <button
            type="button"
            className="table-dialog-expand"
            aria-label={expanded ? "Make the editor smaller" : "Fill the window"}
            aria-pressed={expanded}
            title={expanded ? "Make the editor smaller" : "Fill the window"}
            onClick={toggleExpanded}
          >
            <ExpandIcon expanded={expanded} />
          </button>
          <button
            type="button"
            className="table-dialog-expand table-dialog-close"
            aria-label="Close"
            title="Close without applying (Esc)"
            onClick={onCancel}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M3.5 3.5l9 9M12.5 3.5l-9 9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        <div className="table-dialog-grid" ref={gridRef}>
          <table>
            <thead>
              <tr>
                <th />
                {draft.columns.map((column, at) => (
                  <th key={at}>
                    <div className="table-dialog-heading">
                      <input
                        aria-label={`Column ${at + 1} name`}
                        value={column.name}
                        onChange={(event) =>
                          setDraft(setColumn(draft, at, { name: event.target.value }), `name ${at}`)
                        }
                      />
                      <button
                        type="button"
                        aria-label={`Delete column ${at + 1}`}
                        disabled={draft.columns.length <= 1}
                        onClick={() => setDraft(removeColumn(draft, at))}
                      >
                        ×
                      </button>
                    </div>
                    <label className="table-dialog-setting" title={TYPE_HINT}>
                      <span>Drawn as</span>
                      <select
                        aria-label={`Column ${at + 1} type`}
                        value={column.type}
                        onChange={(event) =>
                          setDraft(setColumn(draft, at, { type: event.target.value }))
                        }
                      >
                        {COLUMN_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {TYPE_LABELS[type]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="table-dialog-setting" title={CALCULATION_HINT}>
                      <span>Under it</span>
                      <select
                        aria-label={`Column ${at + 1} calculation`}
                        value={column.calculate ?? ""}
                        onChange={(event) =>
                          setDraft(
                            setColumn(draft, at, { calculate: event.target.value || undefined }),
                          )
                        }
                      >
                        <option value="">Nothing</option>
                        {CALCULATIONS.map((how) => (
                          <option key={how} value={how}>
                            {CALCULATION_LABELS[how]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </th>
                ))}
                <th>
                  <button
                    type="button"
                    aria-label="Add column"
                    disabled={!canAddColumn(draft)}
                    onClick={() => setDraft(addColumn(draft))}
                  >
                    +
                  </button>
                </th>
              </tr>
            </thead>
            <tbody>
              {draft.rows.map((row, at) => (
                <tr key={at} className={row.highlight ? "table-dialog-marked" : undefined}>
                  <th>
                    <button
                      type="button"
                      aria-label={`Highlight row ${at + 1}`}
                      aria-pressed={row.highlight}
                      title="Highlight this row"
                      onClick={() => setDraft(toggleHighlight(draft, at))}
                    >
                      {at + 1}
                    </button>
                  </th>
                  {row.cells.map((cell, column) => (
                    <td key={column}>
                      {draft.columns[column].type === "check" ? (
                        <input
                          type="checkbox"
                          aria-label={`Row ${at + 1}, ${draft.columns[column].name}`}
                          checked={cell}
                          onChange={(event) =>
                            setDraft(setCell(draft, at, column, event.target.checked))
                          }
                        />
                      ) : (
                        <input
                          aria-label={`Row ${at + 1}, ${draft.columns[column].name}`}
                          data-cell={`${at}:${column}`}
                          value={cell}
                          onChange={(event) =>
                            setDraft(
                              setCell(draft, at, column, event.target.value),
                              `cell ${at}:${column}`,
                            )
                          }
                          onPaste={onPaste(at, column)}
                        />
                      )}
                    </td>
                  ))}
                  <td>
                    <button
                      type="button"
                      aria-label={`Delete row ${at + 1}`}
                      disabled={draft.rows.length <= 1}
                      onClick={() => setDraft(removeRow(draft, at))}
                    >
                      ×
                    </button>
                  </td>
                </tr>
              ))}
              {draft.footer && (
                <tr className="table-dialog-footer">
                  <th title="A last row in your own words. Untick Footer row to remove it.">
                    Footer
                  </th>
                  {draft.footer.map((cell, column) => (
                    <td key={column}>
                      <input
                        aria-label={`Footer, ${draft.columns[column].name}`}
                        value={cell}
                        onChange={(event) =>
                          setDraft(
                            setFooterCell(draft, column, event.target.value),
                            `footer ${column}`,
                          )
                        }
                      />
                    </td>
                  ))}
                  <td />
                </tr>
              )}
            </tbody>
          </table>
        </div>
        <div className="table-dialog-options">
          <button
            type="button"
            disabled={!canAddRow(draft)}
            onClick={() => setDraft(addRow(draft))}
          >
            Add row
          </button>
          <label>
            <input
              type="checkbox"
              checked={Boolean(draft.footer)}
              onChange={(event) => setDraft(setFooter(draft, event.target.checked))}
            />
            Footer row
          </label>
          <label>
            <input
              type="checkbox"
              checked={draft.index}
              onChange={(event) => setDraft({ ...draft, index: event.target.checked })}
            />
            Row numbers
          </label>
          <span className="formula-dialog-hint">
            "Under it" adds a row of results (a count, a sum) below the table. ⌘Z undoes a change
            here. Click a row's number to highlight it. Cells copied from a spreadsheet can be
            pasted in.
          </span>
        </div>
        <div
          className="table-dialog-divider"
          role="separator"
          aria-orientation="horizontal"
          aria-label="Drag to resize the grid and the preview"
          title="Drag to give the grid or the preview more room. Double-click to reset."
          tabIndex={0}
          onPointerDown={onDividerDown}
          onPointerMove={onDividerMove}
          onPointerUp={onDividerUp}
          onPointerCancel={onDividerUp}
          onDoubleClick={resetPreviewHeight}
          onKeyDown={onDividerKey}
        />
        <div
          ref={previewRef}
          className={`formula-dialog-preview${previewHeight ? " table-dialog-sized" : ""}`}
          style={previewHeight ? { height: previewHeight } : undefined}
        >
          {preview.error ? (
            <p role="alert">{preview.error}</p>
          ) : preview.rendered ? (
            <img alt="Table preview" src={svgDataURL(preview.rendered.svg)} />
          ) : (
            <p className="formula-dialog-hint">The table appears here.</p>
          )}
        </div>
        <div className="formula-dialog-buttons">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" onClick={submit}>
            {editing ? "Apply" : "Insert"}
          </button>
        </div>
      </div>
    </div>
  );
}
