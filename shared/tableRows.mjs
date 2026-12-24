import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from "./tableLimits.mjs";

// Used by the app (the table editor) and by the MCP bridge (insert_table's `file`), which is
// why it lives in shared/ and touches nothing but its arguments.
//
// Rows for a table from a file the user picks in the table editor, or an assistant names: CSV or TSV (or any text
// with one row a line), JSON, or JSON Lines. The file is read whole, the user says which rows
// and columns they want (filters, how many, which end), and those become the table. Pure, so
// every odd file is tested without the dialog.
//
// read:   text -> { columns: [name], rows: [[cell]], headed }   cells: string | number | boolean | null
// choose: what was read + the choices -> { columns, rows, matched }
// asTable: what was chosen -> a table for normalizeTable

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_CELL_CHARS = 500;
// a file can have any number of columns to choose from, but not without end
const MAX_FILE_COLUMNS = 500;

const isBlank = (cell) => cell === null || cell === undefined || cell === "";
const asWords = (cell) => (isBlank(cell) ? "" : String(cell));

// ---- delimited text ---------------------------------------------------------------------

// Rows of fields, by the rules spreadsheets write by (RFC 4180): a field in double quotes can
// hold the delimiter, line breaks and "" for a quote. A quote that is never closed takes the
// rest of the file, which is said plainly rather than made into one enormous cell.
// It runs over a file of megabytes, so it takes each cell as one piece of the text and does
// not build it a character at a time.
const QUOTE = 34;
const LINE_FEED = 10;
const CARRIAGE_RETURN = 13;
const UNCLOSED = 'A quoted cell is never closed: a " is missing its partner.';
const splitDelimited = (text, delimiter) => {
  const rows = [];
  let row = [];
  let field = "";
  let wasQuoted = false;
  // a line with nothing on it (the blank line a file often ends with) isn't a row; a line that
  // is only "" is one, with an empty cell someone wrote down
  let written = false;
  const endField = () => {
    row.push(field);
    if (field !== "" || wasQuoted) written = true;
    field = "";
    wasQuoted = false;
  };
  const endRow = () => {
    endField();
    if (written) rows.push(row);
    row = [];
    written = false;
  };
  const separator = delimiter.charCodeAt(0);
  const length = text.length;
  // `from` is where the cell's plain text not yet taken begins
  let from = 0;
  let at = 0;
  while (at < length) {
    const code = text.charCodeAt(at);
    if (code === QUOTE && at === from && field === "" && !wasQuoted) {
      wasQuoted = true;
      at += 1;
      for (;;) {
        const close = text.indexOf('"', at);
        if (close === -1) throw new Error(UNCLOSED);
        field += text.slice(at, close);
        at = close + 1;
        // "" inside quotes is one quote
        if (text.charCodeAt(at) !== QUOTE) break;
        field += '"';
        at += 1;
      }
      from = at;
    } else if (code === separator) {
      if (at > from) field += text.slice(from, at);
      endField();
      at += 1;
      from = at;
    } else if (code === LINE_FEED || code === CARRIAGE_RETURN) {
      if (at > from) field += text.slice(from, at);
      endRow();
      at += code === CARRIAGE_RETURN && text.charCodeAt(at + 1) === LINE_FEED ? 2 : 1;
      from = at;
    } else {
      at += 1;
    }
  }
  if (length > from) field += text.slice(from, length);
  if (field !== "" || row.length > 0 || wasQuoted) endRow();
  return rows;
};

// The delimiter the file uses: the one that splits its first lines into the same number of
// fields, more than one. A comma when nothing does (a file of one column).
const DELIMITERS = [",", "\t", ";", "|"];
export const sniffDelimiter = (text) => {
  const sample = text.slice(0, 20000);
  let best = { delimiter: ",", score: 0 };
  for (const delimiter of DELIMITERS) {
    let rows;
    try {
      rows = splitDelimited(sample, delimiter).slice(0, 20);
    } catch {
      continue;
    }
    if (rows.length === 0) continue;
    const widths = rows.map((row) => row.length);
    const width = widths[0];
    if (width < 2) continue;
    const same = widths.filter((each) => each === width).length / widths.length;
    const score = same * width;
    if (same >= 0.8 && score > best.score) best = { delimiter, score };
  }
  return best.delimiter;
};

// ---- JSON ------------------------------------------------------------------------------

// A value from JSON as a cell: what a table can show stays as it is, the rest is spelled out.
const asCell = (value) => {
  if (value === null || value === undefined) return null;
  if (typeof value === "number") return Number.isFinite(value) ? value : String(value);
  if (typeof value === "string" || typeof value === "boolean") return value;
  return JSON.stringify(value);
};

const isRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value);

// The list of rows in a JSON document: the document itself, or the first list inside it
// ({ "data": [...] }, { "results": { "items": [...] } }).
const findList = (value, depth = 0) => {
  if (Array.isArray(value)) return value;
  if (!isRecord(value) || depth > 3) return null;
  for (const inner of Object.values(value)) {
    if (Array.isArray(inner)) return inner;
  }
  for (const inner of Object.values(value)) {
    const found = findList(inner, depth + 1);
    if (found) return found;
  }
  return null;
};

const fromList = (list) => {
  if (list.length === 0) throw new Error("The file has no rows.");
  if (list.every(isRecord)) {
    // every key any row has, in the order first met
    const columns = [];
    const seen = new Set();
    for (const record of list) {
      for (const key of Object.keys(record)) {
        if (!seen.has(key)) {
          seen.add(key);
          columns.push(key);
        }
      }
    }
    if (columns.length === 0) throw new Error("The rows in the file are empty.");
    return {
      columns,
      rows: list.map((record) => columns.map((key) => asCell(record[key]))),
      headed: null,
    };
  }
  if (list.every(Array.isArray)) {
    return { grid: list.map((row) => row.map(asCell)) };
  }
  // a list of plain values is one column
  return { columns: ["Value"], rows: list.map((value) => [asCell(value)]), headed: null };
};

const fromJson = (text) => {
  let value;
  try {
    value = JSON.parse(text);
  } catch (whole) {
    // one JSON value a line (JSON Lines)
    const lines = text.split(/\r?\n/).filter((line) => line.trim() !== "");
    try {
      value = lines.map((line) => JSON.parse(line));
    } catch {
      throw new Error(`The file isn't JSON a table can be read from: ${whole.message}`);
    }
  }
  const list = findList(value);
  if (!list) throw new Error("The JSON has no list of rows in it.");
  return fromList(list);
};

// ---- reading ---------------------------------------------------------------------------

// Names for the columns: as given, or "Column 3" for one with none, and a number after a name
// that is used twice (a table's cells are looked up by their column).
const nameColumns = (names) => {
  const used = new Map();
  return names.map((given, index) => {
    const name = asWords(given).trim().slice(0, 100) || `Column ${index + 1}`;
    const times = (used.get(name) ?? 0) + 1;
    used.set(name, times);
    return times === 1 ? name : `${name} ${times}`;
  });
};

// A grid of cells as columns and rows. With `headed`, its first row names the columns. Short
// rows are filled out with empty cells and long ones give the table more columns.
const fromGrid = (grid, headed) => {
  const width = grid.reduce((most, row) => Math.max(most, row.length), 0);
  if (width > MAX_FILE_COLUMNS) {
    throw new Error(`The file has ${width} columns: more than can be chosen from.`);
  }
  // only a short row is made anew: a file's rows are nearly all as wide as the file
  const even = grid.map((row) =>
    row.length === width ? row : [...row, ...Array(width - row.length).fill("")],
  );
  const names = headed ? even[0] : Array(width).fill("");
  return { columns: nameColumns(names), rows: headed ? even.slice(1) : even, headed };
};

// Text that looks like a number or true/false, as one, when every cell of its column does:
// a column of counts then adds up and is drawn as numbers. An id with a leading zero, a phone
// number or a number too long to keep exactly stays as its words.
const PLAIN_NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;
const TRUTHS = new Map([
  ["true", true],
  ["false", false],
]);
// What every filled cell of a column is: stops at the first cell that settles it.
const kindOf = (rows, column) => {
  let filled = false;
  let number = true;
  let truth = true;
  for (const row of rows) {
    const cell = row[column];
    if (isBlank(cell)) continue;
    if (typeof cell !== "string") return null;
    filled = true;
    const words = cell.trim();
    if (number && !PLAIN_NUMBER.test(words)) number = false;
    if (truth && !TRUTHS.has(words.toLowerCase())) truth = false;
    if (!number && !truth) return null;
  }
  if (!filled) return null;
  return number ? "number" : "truth";
};
// The rows are the reader's own (made from the file's text a moment ago), so the cells are
// changed where they are: a large file is not held twice over.
const typeColumns = (rows, width) => {
  const typed = [];
  for (let column = 0; column < width; column += 1) {
    const kind = kindOf(rows, column);
    if (kind) typed.push([column, kind]);
  }
  for (const [column, kind] of typed) {
    for (const row of rows) {
      const cell = row[column];
      if (isBlank(cell)) continue;
      row[column] = kind === "number" ? Number(cell) : TRUTHS.get(cell.trim().toLowerCase());
    }
  }
  return rows;
};

const looksLikeJson = (text, name) =>
  /\.(json|jsonl|ndjson)$/i.test(name ?? "") || /^\s*[[{]/.test(text);

// What a file holds. `headed` says whether the first row names the columns: true or false for
// a file where that is a choice (text, a JSON list of lists), null where the names come with
// the rows (JSON objects). Leave it out to take the first row as names.
export const readRows = (text, { name = "", headed = true } = {}) => {
  if (typeof text !== "string") throw new Error("The file couldn't be read as text.");
  // a mark some programs put at the very start of a file
  const body = text.replace(/^\uFEFF/, "");
  if (body.trim() === "") throw new Error("The file is empty.");
  if (body.includes("\u0000")) throw new Error("This isn't a text file.");
  let read;
  if (looksLikeJson(body, name)) {
    const parsed = fromJson(body);
    read = parsed.grid ? fromGrid(parsed.grid, headed) : parsed;
  } else {
    const delimiter = /\.tsv$/i.test(name) ? "\t" : sniffDelimiter(body);
    const grid = splitDelimited(body, delimiter);
    if (grid.length === 0) throw new Error("The file has no rows.");
    read = fromGrid(grid, headed);
  }
  if (read.rows.length === 0) {
    throw new Error(
      read.headed ? "The file has column names and no rows under them." : "The file has no rows.",
    );
  }
  return {
    columns: read.headed === null ? nameColumns(read.columns) : read.columns,
    rows: typeColumns(read.rows, read.columns.length),
    headed: read.headed,
  };
};

// ---- choosing --------------------------------------------------------------------------

// The ways a row can be asked for by one of its cells. `value` is what the user typed.
const asNumber = (cell) => {
  if (typeof cell === "number") return cell;
  if (typeof cell !== "string" || cell.trim() === "") return null;
  const number = Number(cell.replace(/[,\s%$\u20ac\u00a3]/g, ""));
  return Number.isFinite(number) ? number : null;
};
const lower = (cell) => asWords(cell).trim().toLowerCase();
// numbers when both are, so 9 comes before 10; otherwise the words in their order
const compare = (cell, value) => {
  const a = asNumber(cell);
  const b = asNumber(value);
  if (a !== null && b !== null) return a - b;
  return lower(cell).localeCompare(lower(value));
};
export const FILTERS = {
  contains: { label: "contains", test: (cell, value) => lower(cell).includes(lower(value)) },
  lacks: { label: "doesn't contain", test: (cell, value) => !lower(cell).includes(lower(value)) },
  is: { label: "is", test: (cell, value) => compare(cell, value) === 0 },
  isNot: { label: "is not", test: (cell, value) => compare(cell, value) !== 0 },
  starts: { label: "starts with", test: (cell, value) => lower(cell).startsWith(lower(value)) },
  ends: { label: "ends with", test: (cell, value) => lower(cell).endsWith(lower(value)) },
  more: { label: "is more than", test: (cell, value) => compare(cell, value) > 0 },
  less: { label: "is less than", test: (cell, value) => compare(cell, value) < 0 },
  atLeast: { label: "is at least", test: (cell, value) => compare(cell, value) >= 0 },
  atMost: { label: "is at most", test: (cell, value) => compare(cell, value) <= 0 },
  empty: { label: "is empty", test: (cell) => lower(cell) === "", alone: true },
  filled: { label: "isn't empty", test: (cell) => lower(cell) !== "", alone: true },
};
// more and less than say nothing about an empty cell: it is neither
const ORDERED = new Set(["more", "less", "atLeast", "atMost"]);

// Whether a filter is filled in enough to mean something. One still being typed is skipped,
// so the rows don't all vanish while a value is on its way.
const inUse = (filter, columns) =>
  FILTERS[filter?.how] &&
  Number.isInteger(filter.column) &&
  filter.column >= 0 &&
  filter.column < columns.length &&
  (FILTERS[filter.how].alone || asWords(filter.value).trim() !== "");

const passes = (row, filter) => {
  const cell = row[filter.column];
  if (ORDERED.has(filter.how) && isBlank(cell)) return false;
  return FILTERS[filter.how].test(cell, filter.value);
};

const clamp = (value, least, most) => Math.min(most, Math.max(least, value));

// The rows every filter holds for (the list itself when there are none to apply).
export const passingRows = (read, filters = []) => {
  const used = filters.filter((filter) => inUse(filter, read.columns));
  return used.length
    ? read.rows.filter((row) => used.every((filter) => passes(row, filter)))
    : read.rows;
};

// The rows and columns the user chose.
//   filters: [{ column: index, how: key of FILTERS, value }]   every one must hold
//   keep:    indexes of the columns wanted, in the order wanted (the first twelve when left out)
//   count:   how many rows (as many as a table holds when left out), `from` "first" or "last"
//   page:    instead of `from`: the rows in pages of `count`, and which page, from 1
// `matched` is how many rows passed the filters, of which `rows` are the ones taken.
export const chooseRows = (read, { filters = [], keep, count, from = "first", page } = {}) => {
  const passing = passingRows(read, filters);
  const wanted = (keep ?? read.columns.map((_, index) => index))
    .filter(
      (index, at, all) =>
        Number.isInteger(index) &&
        index >= 0 &&
        index < read.columns.length &&
        all.indexOf(index) === at,
    )
    .slice(0, MAX_TABLE_COLUMNS);
  const number = Number(count);
  const most = Math.min(MAX_TABLE_ROWS, passing.length);
  const take =
    count === undefined || count === "" || !Number.isFinite(number)
      ? most
      : clamp(Math.floor(number), 0, most);
  // a page is `take` rows; the one asked for past the last is the last
  const pages = take > 0 ? Math.max(1, Math.ceil(passing.length / take)) : 1;
  const at = page === undefined ? 1 : clamp(Math.floor(Number(page)) || 1, 1, pages);
  let start = from === "last" ? passing.length - take : 0;
  if (page !== undefined) start = (at - 1) * take;
  const taken = passing.slice(start, start + take);
  return {
    columns: wanted.map((index) => read.columns[index]),
    rows: taken.map((row) => wanted.map((index) => row[index])),
    matched: passing.length,
    ...(page !== undefined && { page: at, pages, firstRow: taken.length ? start + 1 : 0 }),
  };
};

const shorten = (cell) =>
  typeof cell === "string" && cell.length > MAX_CELL_CHARS
    ? `${cell.slice(0, MAX_CELL_CHARS - 1)}\u2026`
    : cell;

// What was chosen as a table to check and draw (give it to normalizeTable). Rows left behind
// are counted, so the picture says "20 of 312 rows".
export const asTable = (chosen, { title = "" } = {}) => {
  if (chosen.columns.length === 0) throw new Error("Choose at least one column.");
  if (chosen.rows.length === 0) throw new Error("No rows match: there is nothing to bring in.");
  return {
    ...(title.trim() && { title: title.trim() }),
    columns: chosen.columns.map((name) => ({ name })),
    rows: chosen.rows.map((row) => row.map(shorten)),
    ...(chosen.matched > chosen.rows.length && { totalRows: chosen.matched }),
    // a page says where it starts: "rows 26–50 of 312"
    ...(chosen.matched > chosen.rows.length &&
      chosen.firstRow >= 1 && { firstRow: chosen.firstRow }),
  };
};

// ---- for an assistant ------------------------------------------------------------------

export const DEFAULT_PAGE_ROWS = 25;

// A column of the file by the name an assistant gave: as written, or else ignoring case and
// the spaces around it. The error lists the names there are, so the next try is right.
const columnAt = (columns, name) => {
  const asked = asWords(name).trim();
  let at = columns.indexOf(asked);
  if (at < 0) at = columns.findIndex((each) => each.toLowerCase() === asked.toLowerCase());
  if (at < 0) {
    throw new Error(
      `The file has no column "${asked}". Its columns: ${columns.map((each) => `"${each}"`).join(", ")}.`,
    );
  }
  return at;
};

// One page of a file's rows as a table, for insert_table's `file`.
//   file:    { text, name, where: [{ column: name, how, value }], rowsPerPage, page, headed }
//   columns: the table's columns when given: each picks a column of the file by its name
//   memo:    a Map the caller keeps for as long as the file is unchanged. What was read, and
//            the rows each set of conditions leaves, are kept in it, so the next page of a
//            large file is not read and searched again. `file.text` may then be a function
//            that gives the text, called only when the file has to be read.
// Gives the table for normalizeTable and what to tell the assistant about the rest.
const MEMO_CONDITIONS = 6;
export const pageOfFile = (file = {}, { columns, title } = {}, memo = new Map()) => {
  const headed = file.headed ?? true;
  const readKey = `read:${headed}`;
  let read = memo.get(readKey);
  if (!read) {
    const text = typeof file.text === "function" ? file.text() : file.text;
    read = readRows(text, { name: file.name, headed });
    memo.set(readKey, read);
  }
  const filters = (file.where ?? []).map(({ column, how, value }) => {
    if (!FILTERS[how]) {
      throw new Error(
        `"${how}" isn't a way to compare. Use one of: ${Object.keys(FILTERS).join(", ")}.`,
      );
    }
    if (!FILTERS[how].alone && asWords(value).trim() === "") {
      throw new Error(`"${how}" on "${column}" needs a value to compare with.`);
    }
    return { column: columnAt(read.columns, column), how, value };
  });
  const whereKey = `where:${headed}:${JSON.stringify(filters)}`;
  let matching = memo.get(whereKey);
  if (!matching) {
    matching = filters.length ? { ...read, rows: passingRows(read, filters) } : read;
    const held = [...memo.keys()].filter((key) => key.startsWith("where:"));
    if (held.length >= MEMO_CONDITIONS) memo.delete(held[0]);
    memo.set(whereKey, matching);
  }
  const keep = columns?.map((column) =>
    columnAt(read.columns, typeof column === "string" ? column : column?.name),
  );
  if (keep && new Set(keep).size !== keep.length) {
    throw new Error("A column of the file is asked for twice.");
  }
  const chosen = chooseRows(matching, {
    keep,
    count: file.rowsPerPage ?? DEFAULT_PAGE_ROWS,
    page: file.page ?? 1,
  });
  if (chosen.rows.length === 0) {
    throw new Error(
      filters.length
        ? `No rows match: none of the file's ${read.rows.length} rows pass every condition.`
        : "The file has no rows.",
    );
  }
  const table = asTable(chosen, { title: title ?? captionFrom(file.name) });
  if (columns) {
    // the type, colours and the rest come from what was asked; the name is the file's own
    table.columns = table.columns.map((column, at) =>
      typeof columns[at] === "string" ? column : { ...columns[at], name: column.name },
    );
  }
  const last = chosen.firstRow + chosen.rows.length - 1;
  return {
    table,
    file: {
      rows: read.rows.length,
      matched: chosen.matched,
      shown: `${chosen.firstRow}\u2013${last}`,
      page: chosen.page,
      pages: chosen.pages,
      columns: read.columns,
    },
  };
};

// The name of a file without its folder or its ending, for a table with no caption yet.
export const captionFrom = (fileName) =>
  asWords(fileName)
    .replace(/^.*[\\/]/, "")
    .replace(/\.[^.]+$/, "")
    .trim();
