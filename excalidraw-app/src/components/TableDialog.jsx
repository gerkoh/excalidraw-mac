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
  moveColumn,
  moveRow,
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
import EditorSheet from "./EditorSheet.jsx";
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

// how far the pointer goes before a press on a handle is a drag and not a click
const DRAG_START_PX = 4;

// Six dots: the grip a column is dragged by.
const GripIcon = () => (
  <svg viewBox="0 0 8 14" width="8" height="14" aria-hidden="true" fill="currentColor">
    {[2, 7, 12].flatMap((y) =>
      [1.5, 6.5].map((x) => <circle key={`${x}:${y}`} cx={x} cy={y} r="1.2" />),
    )}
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
// ⌘Enter applies, Escape cancels. The sheet it opens in (EditorSheet) fills the window, is
// closed and sized, and has ⌘Z and ⇧⌘Z go through the changes made here.
export default function TableDialog({ theme, initialTable = null, onSubmit, onCancel }) {
  const editing = initialTable !== null;
  // every change is a step ⌘Z takes back; typing in one field is one step (see useDraftHistory)
  const history = useDraftHistory(editing ? toDraft(initialTable) : blankDraft());
  const { value: draft, set: setDraft, undo, redo } = history;
  const kind = TABLE_KINDS[draft.kind] ?? TABLE_KINDS.general;
  const [preview, setPreview] = useState({});
  const gridRef = useRef(null);
  const focusRef = useRef(null);

  useEffect(() => gridRef.current?.querySelector("tbody input")?.focus(), []);

  // the field to move to once the grid has the row or column it is in
  useEffect(() => {
    if (!focusRef.current) return;
    gridRef.current?.querySelector(focusRef.current)?.focus();
    focusRef.current = null;
  });

  // Moving a row or a column by dragging its handle: a line shows where it will land, and it
  // moves when let go. `drag` is what is drawn; dragRef is the press it began with.
  const [drag, setDrag] = useState(null);
  const dragRef = useRef(null);
  const draggedRef = useRef(false);
  const move = (kind, from, to) => {
    const next = kind === "row" ? moveRow(draft, from, to) : moveColumn(draft, from, to);
    if (next === draft) return false;
    setDraft(next);
    return true;
  };
  const placeUnder = (kind, event) => {
    const under = document.elementFromPoint?.(event.clientX, event.clientY);
    const place = under?.closest?.(kind === "row" ? "tr[data-row]" : "[data-column]");
    if (!place || !gridRef.current?.contains(place)) return null;
    return Number(kind === "row" ? place.dataset.row : place.dataset.column);
  };
  const handle = (kind, from) => ({
    onPointerDown: (event) => {
      if (event.button) return;
      draggedRef.current = false;
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragRef.current = { kind, from, over: from, x: event.clientX, y: event.clientY };
    },
    onPointerMove: (event) => {
      const press = dragRef.current;
      if (!press) return;
      const far = Math.hypot(event.clientX - press.x, event.clientY - press.y) >= DRAG_START_PX;
      if (!draggedRef.current && !far) return;
      draggedRef.current = true;
      press.over = placeUnder(kind, event) ?? press.over;
      setDrag({ kind, from: press.from, over: press.over });
    },
    onPointerUp: () => {
      const press = dragRef.current;
      dragRef.current = null;
      setDrag(null);
      if (press && draggedRef.current) move(kind, press.from, press.over);
    },
    onPointerCancel: () => {
      dragRef.current = null;
      setDrag(null);
    },
  });
  // the same from the keyboard, the focus going with what moved
  const moveByKey = (kind, from, to) => {
    if (!move(kind, from, to)) return;
    focusRef.current = `[data-handle="${kind}:${to}"]`;
  };
  // what a row or a column looks like while one is dragged: itself faded, a line where it lands
  const dragClass = (kind, at) => {
    if (drag?.kind !== kind) return "";
    if (at === drag.from) return " table-dialog-dragging";
    if (at !== drag.over) return "";
    return at < drag.from ? " table-dialog-drop-before" : " table-dialog-drop-after";
  };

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

  const submit = async () => {
    try {
      const { table, rendered } = await draw(draft);
      onSubmit(table, rendered);
    } catch (error) {
      setPreview({ error: error.message });
    }
  };

  // Return goes down a row, adding one after the last
  const onKeyDown = (event) => {
    if (event.key !== "Enter" || !event.target.dataset?.cell) return;
    event.preventDefault();
    const [row, column] = event.target.dataset.cell.split(":").map(Number);
    if (row === draft.rows.length - 1) {
      if (!canAddRow(draft)) return;
      setDraft(addRow(draft));
    }
    focusRef.current = `[data-cell="${row + 1}:${column}"]`;
    gridRef.current?.querySelector(`[data-cell="${row + 1}:${column}"]`)?.focus();
  };

  const onPaste = (row, column) => (event) => {
    const cells = clipboardCells(event.clipboardData.getData("text/plain"));
    if (!cells) return;
    event.preventDefault();
    setDraft(pasteCells(draft, row, column, cells));
  };

  return (
    <EditorSheet
      name="table"
      theme={theme}
      className="table-dialog"
      title={`${editing ? "Edit" : "Insert"} ${kind.label}`}
      header={
        <input
          className="table-dialog-caption"
          aria-label="Caption"
          placeholder="Caption (optional)"
          value={draft.title}
          onChange={(event) => setDraft({ ...draft, title: event.target.value }, "caption")}
        />
      }
      preview={
        preview.error ? (
          <p role="alert">{preview.error}</p>
        ) : preview.rendered ? (
          <img alt="Table preview" src={svgDataURL(preview.rendered.svg)} />
        ) : (
          <p className="formula-dialog-hint">The table appears here.</p>
        )
      }
      submitLabel={editing ? "Apply" : "Insert"}
      onSubmit={submit}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      undo={undo}
      redo={redo}
    >
      <div className="table-dialog-grid" ref={gridRef}>
        <table>
          <thead>
            <tr>
              <th />
              {draft.columns.map((column, at) => (
                <th
                  key={at}
                  data-column={at}
                  className={dragClass("column", at).trim() || undefined}
                >
                  <div className="table-dialog-heading">
                    <button
                      type="button"
                      className="table-dialog-grip"
                      data-handle={`column:${at}`}
                      aria-label={`Move column ${at + 1}`}
                      title="Drag to move this column (or press ← →)"
                      onKeyDown={(event) => {
                        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                        event.preventDefault();
                        moveByKey("column", at, at + (event.key === "ArrowLeft" ? -1 : 1));
                      }}
                      {...handle("column", at)}
                    >
                      <GripIcon />
                    </button>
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
              <tr
                key={at}
                data-row={at}
                className={
                  `${row.highlight ? "table-dialog-marked" : ""}${dragClass("row", at)}`.trim() ||
                  undefined
                }
              >
                <th>
                  <button
                    type="button"
                    aria-label={`Highlight row ${at + 1}`}
                    aria-pressed={row.highlight}
                    title="Click to highlight this row. Drag to move it (or press ⌥↑ ⌥↓)."
                    data-handle={`row:${at}`}
                    onClick={() => {
                      // the click that ends a drag isn't one
                      if (draggedRef.current) draggedRef.current = false;
                      else setDraft(toggleHighlight(draft, at));
                    }}
                    onKeyDown={(event) => {
                      if (!event.altKey || (event.key !== "ArrowUp" && event.key !== "ArrowDown"))
                        return;
                      event.preventDefault();
                      moveByKey("row", at, at + (event.key === "ArrowUp" ? -1 : 1));
                    }}
                    {...handle("row", at)}
                  >
                    {at + 1}
                  </button>
                </th>
                {row.cells.map((cell, column) => (
                  <td
                    key={column}
                    data-column={column}
                    className={dragClass("column", column).trim() || undefined}
                  >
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
                  <td
                    key={column}
                    data-column={column}
                    className={dragClass("column", column).trim() || undefined}
                  >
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
        <button type="button" disabled={!canAddRow(draft)} onClick={() => setDraft(addRow(draft))}>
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
          "Under it" adds a row of results (a count, a sum) below the table. ⌘Z undoes a change here
          and ⇧⌘Z or ⌘Y redoes it. Click a row's number to highlight it, or drag it to move the row;
          drag the dots beside a column's name to move the column. Cells copied from a spreadsheet
          can be pasted in.
        </span>
      </div>
    </EditorSheet>
  );
}
