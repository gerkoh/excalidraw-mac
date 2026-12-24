import { DEFAULT_TABLE_KIND, MAX_TABLE_COLUMNS, MAX_TABLE_ROWS, isChecked } from "./dataTable.js";

// A table while the user edits it in the table dialog: every cell is the words in its field
// (or a tick), and each row remembers the cells it came with, so a cell that wasn't touched
// goes back as it was (a number stays a number). Pure, so it is tested without the dialog.
//
// draft: { kind, title, note, columns: [{ name, type, calculate?, ... }],
//          rows: [{ cells: [string | boolean], was?: [cell], highlight: boolean }],
//          footer: [string] | null, index, totalRows?, fontSize? }

const asWords = (cell) => {
  if (cell === null || cell === undefined) return "";
  if (typeof cell === "boolean") return cell ? "Yes" : "No";
  return String(cell);
};
const asField = (column, cell) => (column.type === "check" ? isChecked(cell) : asWords(cell));
const blankFor = (column) => (column.type === "check" ? false : "");

// A new table: two columns and two empty rows.
export const blankDraft = (kind = DEFAULT_TABLE_KIND) => ({
  kind,
  title: "",
  note: "",
  columns: [
    { name: "Column 1", type: "text" },
    { name: "Column 2", type: "text" },
  ],
  rows: [
    { cells: ["", ""], highlight: false },
    { cells: ["", ""], highlight: false },
  ],
  footer: null,
  index: false,
});

// table: as normalizeTable returns it (what a table picture keeps)
export const toDraft = (table) => ({
  kind: table.kind ?? DEFAULT_TABLE_KIND,
  title: table.title ?? "",
  note: table.note ?? "",
  columns: table.columns.map((column) => ({ ...column })),
  rows: table.rows.map((row, index) => ({
    cells: row.map((cell, at) => asField(table.columns[at], cell)),
    was: row,
    highlight: table.highlight?.includes(index + 1) ?? false,
  })),
  footer: table.footer ? [...table.footer] : null,
  index: Boolean(table.index),
  ...(table.totalRows !== undefined && { totalRows: table.totalRows }),
  ...(table.firstRow !== undefined && { firstRow: table.firstRow }),
  ...(table.fontSize !== undefined && { fontSize: table.fontSize }),
});

const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/;

// The draft as a table to check and draw (give it to normalizeTable).
export const fromDraft = (draft) => ({
  kind: draft.kind,
  ...(draft.title.trim() && { title: draft.title.trim() }),
  ...(draft.note.trim() && { note: draft.note.trim() }),
  columns: draft.columns,
  rows: draft.rows.map((row) =>
    row.cells.map((field, at) => {
      const column = draft.columns[at];
      const was = row.was?.[at];
      if (row.was && asField(column, was) === field && typeof was !== "undefined") return was;
      if (column.type === "check") return Boolean(field);
      if (column.type === "number" && PLAIN_NUMBER.test(field.trim())) return Number(field);
      return field;
    }),
  ),
  highlight: draft.rows.flatMap((row, index) => (row.highlight ? [index + 1] : [])),
  ...(draft.footer && { footer: draft.footer }),
  ...(draft.index && { index: true }),
  // rows added past the count the table came with: the count no longer says anything
  ...(draft.totalRows > draft.rows.length && { totalRows: draft.totalRows }),
  ...(draft.totalRows > draft.rows.length &&
    draft.firstRow >= 1 &&
    draft.firstRow + draft.rows.length - 1 <= draft.totalRows && { firstRow: draft.firstRow }),
  ...(draft.fontSize !== undefined && { fontSize: draft.fontSize }),
});

const withRow = (draft, index, change) => ({
  ...draft,
  rows: draft.rows.map((row, at) => (at === index ? change(row) : row)),
});

export const setCell = (draft, row, column, value) =>
  withRow(draft, row, (current) => ({
    ...current,
    cells: current.cells.map((cell, at) => (at === column ? value : cell)),
  }));

export const toggleHighlight = (draft, row) =>
  withRow(draft, row, (current) => ({ ...current, highlight: !current.highlight }));

export const canAddRow = (draft) => draft.rows.length < MAX_TABLE_ROWS;
export const canAddColumn = (draft) => draft.columns.length < MAX_TABLE_COLUMNS;

// A new empty row after `after` (at the end when left out).
export const addRow = (draft, after = draft.rows.length - 1) => {
  if (!canAddRow(draft)) return draft;
  const row = { cells: draft.columns.map(blankFor), highlight: false };
  return {
    ...draft,
    rows: [...draft.rows.slice(0, after + 1), row, ...draft.rows.slice(after + 1)],
  };
};

// A table keeps at least one row and one column.
export const removeRow = (draft, index) =>
  draft.rows.length <= 1 ? draft : { ...draft, rows: draft.rows.filter((_, at) => at !== index) };

export const addColumn = (draft) => {
  if (!canAddColumn(draft)) return draft;
  const column = { name: `Column ${draft.columns.length + 1}`, type: "text" };
  return {
    ...draft,
    columns: [...draft.columns, column],
    rows: draft.rows.map((row) => ({
      ...row,
      cells: [...row.cells, ""],
      ...(row.was && { was: [...row.was, ""] }),
    })),
    ...(draft.footer && { footer: [...draft.footer, ""] }),
  };
};

export const removeColumn = (draft, index) => {
  if (draft.columns.length <= 1) return draft;
  const without = (list) => list.filter((_, at) => at !== index);
  return {
    ...draft,
    columns: without(draft.columns),
    rows: draft.rows.map((row) => ({
      ...row,
      cells: without(row.cells),
      ...(row.was && { was: without(row.was) }),
    })),
    ...(draft.footer && { footer: without(draft.footer) }),
  };
};

const moved = (list, from, to) => {
  const next = [...list];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
};
const within = (list, ...places) =>
  places.every((at) => Number.isInteger(at) && at >= 0 && at < list.length);

// The row at `from` taken out and put back at `to`, the rows between closing up.
export const moveRow = (draft, from, to) =>
  from === to || !within(draft.rows, from, to)
    ? draft
    : { ...draft, rows: moved(draft.rows, from, to) };

// The same for a column, with its cells in every row and in the footer.
export const moveColumn = (draft, from, to) => {
  if (from === to || !within(draft.columns, from, to)) return draft;
  return {
    ...draft,
    columns: moved(draft.columns, from, to),
    rows: draft.rows.map((row) => ({
      ...row,
      cells: moved(row.cells, from, to),
      ...(row.was && { was: moved(row.was, from, to) }),
    })),
    ...(draft.footer && { footer: moved(draft.footer, from, to) }),
  };
};

export const setColumn = (draft, index, change) => {
  const before = draft.columns[index];
  const after = { ...before, ...change };
  for (const key of Object.keys(after)) if (after[key] === undefined) delete after[key];
  const retyped = (before.type === "check") !== (after.type === "check");
  return {
    ...draft,
    columns: draft.columns.map((column, at) => (at === index ? after : column)),
    // ticks become Yes / No, and words that mean yes become ticks
    rows: retyped
      ? draft.rows.map((row) => ({
          ...row,
          cells: row.cells.map((cell, at) => (at === index ? asField(after, cell) : cell)),
          // what the cell came with no longer says what it holds
          ...(row.was && { was: row.was.map((cell, at) => (at === index ? undefined : cell)) }),
        }))
      : draft.rows,
  };
};

export const setFooter = (draft, on) => ({
  ...draft,
  footer: on ? (draft.footer ?? draft.columns.map(() => "")) : null,
});

export const setFooterCell = (draft, column, value) => ({
  ...draft,
  footer: draft.footer.map((cell, at) => (at === column ? value : cell)),
});

// Cells copied from a spreadsheet (rows on lines, cells split by tabs), or null for plain
// words that belong in one field.
export const clipboardCells = (text) => {
  if (typeof text !== "string" || !/[\t\n]/.test(text.replace(/\r?\n$/, ""))) return null;
  return text
    .replace(/\r?\n$/, "")
    .split(/\r?\n/)
    .map((line) => line.split("\t"));
};

// Puts copied cells into the grid with their top-left at (row, column), adding rows and
// columns as needed, up to the most a table holds.
export const pasteCells = (draft, row, column, cells) => {
  let next = draft;
  const wide = Math.min(MAX_TABLE_COLUMNS, column + Math.max(...cells.map((line) => line.length)));
  const tall = Math.min(MAX_TABLE_ROWS, row + cells.length);
  while (next.columns.length < wide) next = addColumn(next);
  while (next.rows.length < tall) next = addRow(next);
  cells.forEach((line, down) => {
    line.forEach((value, across) => {
      const at = { row: row + down, column: column + across };
      if (at.row >= tall || at.column >= wide) return;
      const field = next.columns[at.column].type === "check" ? isChecked(value) : value;
      next = setCell(next, at.row, at.column, field);
    });
  });
  return next;
};
