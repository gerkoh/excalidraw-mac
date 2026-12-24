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
import { MAX_FILE_BYTES } from "../../../shared/tableRows.mjs";
import EditorSheet from "./EditorSheet.jsx";
import TableImport from "./TableImport.jsx";
import "./FormulaDialog.css";

// What the choices are called in the grid. An assistant's tool keeps the short names.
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
// what the grid keeps however far the divider is dragged: its headings and this many rows
const ROWS_KEPT = 3;
const GRID_EDGES_PX = 6;
const DRAG_START_PX = 4;
// how near an edge of the grid a drag makes it scroll, and how far each frame
const SCROLL_EDGE_PX = 36;
const SCROLL_STEP_PX = 10;

// Six dots, the mark of something that can be dragged: upright beside a row, on their side over
// a column.
const GripIcon = ({ across = false }) => (
  <svg
    viewBox={across ? "0 0 14 8" : "0 0 8 14"}
    width={across ? 14 : 8}
    height={across ? 8 : 14}
    aria-hidden="true"
    fill="currentColor"
  >
    {[2, 7, 12].flatMap((far) =>
      [1.5, 6.5].map((near) => (
        <circle key={`${far}:${near}`} cx={across ? far : near} cy={across ? near : far} r="1.2" />
      )),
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

// The table as it will be drawn, a short pause after each change (its fonts are cut down to its
// characters, which takes a moment). It draws only while it is on the page: the sheet leaves it
// out until Show preview is pressed, and nothing is drawn till then.
function TablePreview({ draft }) {
  const [drawn, setDrawn] = useState({});
  useEffect(() => {
    let stale = false;
    const timer = window.setTimeout(async () => {
      try {
        const { rendered } = await draw(draft);
        if (!stale) setDrawn({ rendered });
      } catch (error) {
        if (!stale) setDrawn({ error: error.message });
      }
    }, PREVIEW_DELAY_MS);
    return () => {
      stale = true;
      window.clearTimeout(timer);
    };
  }, [draft]);
  if (drawn.error) return <p role="alert">{drawn.error}</p>;
  if (drawn.rendered) return <img alt="Table preview" src={svgDataURL(drawn.rendered.svg)} />;
  return <p className="formula-dialog-hint">The table appears here.</p>;
}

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
  // why the table couldn't be applied, said beside the buttons whether the preview is shown or not
  const [problem, setProblem] = useState(null);
  const gridRef = useRef(null);
  const focusRef = useRef(null);

  useEffect(() => gridRef.current?.querySelector("tbody input")?.focus(), []);

  // What the sheet needs for everything but the preview, measured as it is laid out: all that
  // isn't the grid, and the grid's headings with a few rows under them, so the data is never
  // squeezed out by the picture of it.
  const roomKept = () => {
    const grid = gridRef.current;
    const sheet = grid?.closest('[role="dialog"]');
    const preview = sheet?.querySelector(".formula-dialog-preview");
    if (!grid || !preview) return 300;
    const tall = (node) => node?.getBoundingClientRect().height ?? 0;
    const rows = [...grid.querySelectorAll("tbody tr")].slice(0, ROWS_KEPT);
    const kept = tall(grid.querySelector("thead")) + rows.reduce((sum, row) => sum + tall(row), 0);
    // and the grid's own edges, when there is anything to keep
    return tall(sheet) - tall(preview) - tall(grid) + kept + (kept && GRID_EDGES_PX);
  };

  // the field to move to once the grid has the row or column it is in
  useEffect(() => {
    if (!focusRef.current) return;
    gridRef.current?.querySelector(focusRef.current)?.focus();
    focusRef.current = null;
  });

  // Moving a row or a column by dragging it: a label follows the pointer, a line shows where
  // it will land, and it moves when let go (Escape leaves it where it was). `drag` is what is
  // drawn; pressRef is the press it began with.
  //
  // What can be dragged, most obvious first: the dots (over a column, in front of a row) and a
  // row's number, in any direction; the empty parts of a row or of a column's heading; and the
  // fields themselves where that can't be taken for editing. A column's name is dragged while
  // it isn't being typed in (a click still puts the cursor in it). A row's field is dragged up
  // or down, since sideways in a field selects its words.
  const [drag, setDrag] = useState(null);
  const pressRef = useRef(null);
  const draggedRef = useRef(false);
  const move = (kind, from, to) => {
    const next = kind === "row" ? moveRow(draft, from, to) : moveColumn(draft, from, to);
    if (next === draft) return false;
    setDraft(next);
    return true;
  };
  // The row or column the pointer is over; off the grid or past its last one, the nearest along
  // the way it moves (a row is looked for up and down only, a column side to side).
  const placeUnder = (kind, { clientX, clientY }) => {
    const grid = gridRef.current;
    const under = document.elementFromPoint?.(clientX, clientY);
    const place = under?.closest?.(kind === "row" ? "tr[data-row]" : "[data-column]");
    if (place && grid?.contains(place)) {
      return Number(kind === "row" ? place.dataset.row : place.dataset.column);
    }
    const places = grid?.querySelectorAll(
      kind === "row" ? "tbody tr[data-row]" : "thead th[data-column]",
    );
    let nearest = null;
    let least = Infinity;
    places?.forEach((each, at) => {
      const box = each.getBoundingClientRect();
      const far =
        kind === "row"
          ? Math.abs(clientY - (box.top + box.height / 2))
          : Math.abs(clientX - (box.left + box.width / 2));
      if (far < least) [nearest, least] = [at, far];
    });
    return nearest;
  };
  // what a press at this place would drag, if anything
  const pressedOn = (target) => {
    const grip = target.closest?.("[data-handle]");
    if (grip) {
      const [kind, at] = grip.dataset.handle.split(":");
      return { kind, from: Number(at), along: "any" };
    }
    const field = target.matches?.('input:not([type="checkbox"])');
    if (!field && target.closest?.("button, select, input, label")) return null;
    const row = target.closest?.("tr[data-row]");
    if (row) return { kind: "row", from: Number(row.dataset.row), along: field ? "down" : "any" };
    const column = target.closest?.("thead [data-column]");
    if (!column || (field && document.activeElement === target)) return null;
    return { kind: "column", from: Number(column.dataset.column), along: "any" };
  };
  const endDrag = () => {
    pressRef.current = null;
    setDrag(null);
  };
  const onGridPointerDown = (event) => {
    draggedRef.current = false;
    const what = event.button ? null : pressedOn(event.target);
    pressRef.current = what && { ...what, over: what.from, x: event.clientX, y: event.clientY };
  };
  const onGridPointerMove = (event) => {
    const press = pressRef.current;
    if (!press) return;
    if (!draggedRef.current) {
      const across = Math.abs(event.clientX - press.x);
      const down = Math.abs(event.clientY - press.y);
      if (Math.hypot(across, down) < DRAG_START_PX) return;
      // sideways in a row's field: its words are being selected
      if (press.along === "down" && down <= across) {
        pressRef.current = null;
        return;
      }
      draggedRef.current = true;
      // the press may have put the cursor in a field and begun a selection: neither is wanted
      if (gridRef.current?.contains(document.activeElement)) document.activeElement.blur();
      window.getSelection?.()?.removeAllRanges();
      try {
        gridRef.current?.setPointerCapture?.(event.pointerId);
      } catch {
        // not a pointer the browser is tracking: the moves still reach the grid
      }
    }
    press.at = { clientX: event.clientX, clientY: event.clientY };
    press.over = placeUnder(press.kind, press.at) ?? press.over;
    setDrag({
      kind: press.kind,
      from: press.from,
      over: press.over,
      x: event.clientX,
      y: event.clientY,
    });
  };
  const onGridPointerUp = (event) => {
    const press = pressRef.current;
    endDrag();
    if (!press || !draggedRef.current) return;
    // where it is let go decides, should the last move not have been reported
    move(press.kind, press.from, placeUnder(press.kind, event) ?? press.over);
  };
  // the click that ends a drag isn't one: nothing under it is pressed
  const onGridClickCapture = (event) => {
    if (!draggedRef.current) return;
    draggedRef.current = false;
    event.preventDefault();
    event.stopPropagation();
  };
  // Escape while dragging puts it back, and doesn't close the editor
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      endDrag();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [dragging]);
  // Held near an edge of the grid while dragging, the grid scrolls on under the pointer, so a
  // row or a column can be taken further than what is in sight.
  useEffect(() => {
    if (!dragging) return undefined;
    let frame = null;
    const pull = (at, start, end) => {
      if (at < start + SCROLL_EDGE_PX) return -SCROLL_STEP_PX;
      return at > end - SCROLL_EDGE_PX ? SCROLL_STEP_PX : 0;
    };
    const scroll = () => {
      frame = window.requestAnimationFrame(scroll);
      const press = pressRef.current;
      const grid = gridRef.current;
      if (!press?.at || !grid?.scrollBy) return;
      const box = grid.getBoundingClientRect();
      // rows scroll under the headings, which stay where they are
      const top = box.top + (grid.querySelector("thead")?.offsetHeight ?? 0);
      const across = press.kind === "column" ? pull(press.at.clientX, box.left, box.right) : 0;
      const down = press.kind === "row" ? pull(press.at.clientY, top, box.bottom) : 0;
      const before = grid.scrollLeft + grid.scrollTop;
      if (across || down) grid.scrollBy(across, down);
      if (grid.scrollLeft + grid.scrollTop === before) return;
      const over = placeUnder(press.kind, press.at) ?? press.over;
      if (over === press.over) return;
      press.over = over;
      setDrag((current) => current && { ...current, over });
    };
    frame = window.requestAnimationFrame(scroll);
    return () => window.cancelAnimationFrame(frame);
  }, [dragging]);
  // the same from the keyboard, the focus going with what moved
  const moveByKey = (kind, from, to, label = "Move") => {
    if (!move(kind, from, to)) return;
    focusRef.current = `[aria-label="${label} ${kind} ${to + 1}"]`;
  };
  // what a row or a column looks like while one is dragged: itself faded, a line where it lands
  const dragClass = (kind, at) => {
    if (drag?.kind !== kind) return "";
    if (at === drag.from) return " table-dialog-dragging";
    if (at !== drag.over) return "";
    return at < drag.from ? " table-dialog-drop-before" : " table-dialog-drop-after";
  };

  // Rows from a file (CSV, TSV, JSON): the file picked is read, and its choices take the
  // grid's place until they are made or given up (see TableImport).
  const [incoming, setIncoming] = useState(null);
  const fileRef = useRef(null);
  // back from the choices, the keyboard goes to the grid again
  const leaveImport = () => {
    setIncoming(null);
    focusRef.current = "tbody input";
  };
  const onFilePicked = async (event) => {
    const [file] = event.target.files ?? [];
    // so the same file can be picked again after a change to it
    event.target.value = "";
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) {
      setProblem({ draft, message: `${file.name} is too large to bring in (over 10 MB).` });
      return;
    }
    try {
      const text = await new Promise((resolve, reject) => {
        const reader = new window.FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = () => reject(reader.error ?? new Error("unreadable"));
        reader.readAsText(file);
      });
      setIncoming({ name: file.name, text });
    } catch {
      setProblem({ draft, message: `${file.name} couldn't be read.` });
    }
  };
  // The rows brought in become the table: its columns and rows are replaced in one step, and
  // what the user had set for the table as a whole (its caption, row numbers) stays.
  const bringIn = (table) => {
    const brought = toDraft(normalizeTable(table));
    setDraft({
      ...brought,
      kind: draft.kind,
      title: draft.title.trim() ? draft.title : brought.title,
      note: draft.note,
      index: draft.index,
      ...(draft.fontSize !== undefined && { fontSize: draft.fontSize }),
    });
    leaveImport();
  };

  const submit = async () => {
    if (incoming) return;
    try {
      const { table, rendered } = await draw(draft);
      onSubmit(table, rendered);
    } catch (error) {
      setProblem({ draft, message: error.message });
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
      preview={<TablePreview draft={draft} />}
      submitLabel={editing ? "Apply" : "Insert"}
      canSubmit={!incoming}
      onSubmit={submit}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      minRest={roomKept}
      previewOptional
      // while a file's rows are being chosen, ⌘Z belongs to the fields typed in there
      undo={incoming ? undefined : undo}
      redo={incoming ? undefined : redo}
    >
      <input
        ref={fileRef}
        type="file"
        hidden
        aria-label="File to bring rows in from"
        accept=".csv,.tsv,.txt,.json,.jsonl,.ndjson,text/csv,text/tab-separated-values,application/json"
        onChange={onFilePicked}
      />
      {incoming && <TableImport file={incoming} onImport={bringIn} onCancel={leaveImport} />}
      {!incoming && (
        <>
          <div
            className={`table-dialog-grid${drag ? " table-dialog-moving" : ""}`}
            ref={gridRef}
            onPointerDown={onGridPointerDown}
            onPointerMove={onGridPointerMove}
            onPointerUp={onGridPointerUp}
            onPointerCancel={endDrag}
            onClickCapture={onGridClickCapture}
          >
            {drag && (
              <div className="table-dialog-ghost" style={{ left: drag.x + 14, top: drag.y + 14 }}>
                {drag.kind === "row"
                  ? `Row ${drag.from + 1}`
                  : draft.columns[drag.from].name || `Column ${drag.from + 1}`}
              </div>
            )}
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
                      <button
                        type="button"
                        className="table-dialog-grip table-dialog-grip-column"
                        data-handle={`column:${at}`}
                        aria-label={`Move column ${at + 1}`}
                        title="Drag to move this column (or press ← →)"
                        onKeyDown={(event) => {
                          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                          event.preventDefault();
                          moveByKey("column", at, at + (event.key === "ArrowLeft" ? -1 : 1));
                        }}
                      >
                        <GripIcon across />
                      </button>
                      <div className="table-dialog-heading">
                        <input
                          title="Click to rename. Drag to move this column."
                          aria-label={`Column ${at + 1} name`}
                          value={column.name}
                          onChange={(event) =>
                            setDraft(
                              setColumn(draft, at, { name: event.target.value }),
                              `name ${at}`,
                            )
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
                      <div className="table-dialog-rowhead">
                        <button
                          type="button"
                          className="table-dialog-grip"
                          data-handle={`row:${at}`}
                          aria-label={`Move row ${at + 1}`}
                          title="Drag to move this row (or press ↑ ↓)"
                          onKeyDown={(event) => {
                            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
                            event.preventDefault();
                            moveByKey("row", at, at + (event.key === "ArrowUp" ? -1 : 1));
                          }}
                        >
                          <GripIcon />
                        </button>
                        <button
                          type="button"
                          aria-label={`Highlight row ${at + 1}`}
                          aria-pressed={row.highlight}
                          title="Click to highlight this row. Drag to move it (or press ⌥↑ ⌥↓)."
                          data-handle={`row:${at}`}
                          onClick={() => setDraft(toggleHighlight(draft, at))}
                          onKeyDown={(event) => {
                            if (
                              !event.altKey ||
                              (event.key !== "ArrowUp" && event.key !== "ArrowDown")
                            )
                              return;
                            event.preventDefault();
                            moveByKey(
                              "row",
                              at,
                              at + (event.key === "ArrowUp" ? -1 : 1),
                              "Highlight",
                            );
                          }}
                        >
                          {at + 1}
                        </button>
                      </div>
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
            <button
              type="button"
              disabled={!canAddRow(draft)}
              onClick={() => setDraft(addRow(draft))}
            >
              Add row
            </button>
            <button type="button" onClick={() => fileRef.current?.click()}>
              Rows from a file…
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
            {problem?.draft === draft && (
              <p role="alert" className="table-dialog-problem">
                {problem.message}
              </p>
            )}
          </div>
        </>
      )}
    </EditorSheet>
  );
}
