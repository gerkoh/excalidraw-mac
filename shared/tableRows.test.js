import { describe, expect, it } from "vitest";
import { cases } from "../test/cases.js";
import { fc, rule } from "../test/rules.js";
import { normalizeTable } from "../excalidraw-app/src/table/dataTable.js";
import {
  FILTERS,
  asTable,
  captionFrom,
  chooseRows,
  pageOfFile,
  passingRows,
  readRows,
  sniffDelimiter,
} from "./tableRows.mjs";

describe("readRows: text with one row a line", () => {
  it("reads names from the first row and cells under them", () => {
    expect(readRows("Account,Plan,Views\nu-305,Pro,1204\nu-104,Free,3\n")).toEqual({
      columns: ["Account", "Plan", "Views"],
      rows: [
        ["u-305", "Pro", 1204],
        ["u-104", "Free", 3],
      ],
      headed: true,
    });
  });

  cases([
    ["a quoted comma", 'a,b\n"x, y",2', [["x, y", 2]]],
    ["a quote inside quotes", 'a,b\n"say ""hi""",2', [['say "hi"', 2]]],
    ["a line break inside quotes", 'a,b\n"one\ntwo",2', [["one\ntwo", 2]]],
    ["an empty quoted cell at the very end", 'a,b\nx,""', [["x", ""]]],
    ["a quote in the middle of a cell", 'a,b\n5" nail,2', [['5" nail', 2]]],
    [
      "Windows line ends",
      "a,b\r\nx,1\r\ny,2\r\n",
      [
        ["x", 1],
        ["y", 2],
      ],
    ],
    [
      "old Mac line ends",
      "a,b\rx,1\ry,2",
      [
        ["x", 1],
        ["y", 2],
      ],
    ],
    [
      "blank lines between rows and at the end",
      "a,b\n\nx,1\n\n\ny,2\n\n\n",
      [
        ["x", 1],
        ["y", 2],
      ],
    ],
    ["a mark at the start of the file", "\uFEFFa,b\nx,1", [["x", 1]]],
    ["spaces around a number", "a,b\nx, 12 ", [["x", 12]]],
    ["no line end after the last row", "a,b\nx,1", [["x", 1]]],
    [
      "words in other scripts and emoji",
      "a,b\n日本語,😀\nnaïve,Ω",
      [
        ["日本語", "😀"],
        ["naïve", "Ω"],
      ],
    ],
  ])("reads a row with %s", (_, text, rows) => {
    expect(readRows(text).rows).toEqual(rows);
  });

  cases([
    ["tabs", "a\tb\tc\n1\t2\t3", "\t"],
    ["semicolons", "a;b;c\n1,5;2;3\n4;5;6", ";"],
    ["bars", "a|b|c\n1|2|3", "|"],
    ["commas inside quoted cells of a tab file", 'a\tb\n"x, y, z"\t2\n"p, q"\t3', "\t"],
    ["a single column", "name\nalpha\nbeta", ","],
  ])("works out the file is split by %s", (_, text, delimiter) => {
    expect(sniffDelimiter(text)).toBe(delimiter);
  });

  it("takes a .tsv file as tabs even when a comma would split it evenly", () => {
    const text = "a,b\tc,d\n1,2\t3,4";
    expect(readRows(text, { name: "x.tsv" }).columns).toEqual(["a,b", "c,d"]);
  });

  it("fills out short rows and widens for long ones", () => {
    const read = readRows("a,b\n1\n2,3,4\n");
    expect(read.columns).toEqual(["a", "b", "Column 3"]);
    expect(read.rows).toEqual([
      [1, "", ""],
      [2, 3, 4],
    ]);
  });

  it("names columns that have no name or share one", () => {
    expect(readRows("id,,id,name,name,name\n1,2,3,4,5,6").columns).toEqual([
      "id",
      "Column 2",
      "id 2",
      "name",
      "name 2",
      "name 3",
    ]);
  });

  it("numbers the columns of a file with no names", () => {
    const read = readRows("u-305,Pro\nu-104,Free", { headed: false });
    expect(read).toEqual({
      columns: ["Column 1", "Column 2"],
      rows: [
        ["u-305", "Pro"],
        ["u-104", "Free"],
      ],
      headed: false,
    });
  });

  cases([
    ["counts", ["12", "0", "-3", "4.50"], [12, 0, -3, 4.5]],
    ["true and false in any case", ["TRUE", "false", "True"], [true, false, true]],
    ["counts with gaps", ["1", "", "3"], [1, "", 3]],
    ["ids with a leading zero", ["007", "012"], ["007", "012"]],
    ["numbers too long to keep exactly", ["12345678901234567890"], ["12345678901234567890"]],
    ["numbers mixed with words", ["1", "n/a"], ["1", "n/a"]],
    ["yes and no", ["yes", "no"], ["yes", "no"]],
    ["numbers written with commas", ["1,204"], ["1,204"]],
    ["numbers in exponent form", ["1e5"], ["1e5"]],
  ])("keeps a column of %s as it should be", (_, cells, kept) => {
    const text = `v\n${cells.map((cell) => `"${cell}"`).join("\n")}\n`;
    expect(readRows(text).rows.map((row) => row[0])).toEqual(kept);
  });

  cases([
    ["nothing at all", "", /empty/],
    ["only spaces and line ends", "  \n\n \r\n", /empty/],
    ["names and no rows", "a,b,c\n", /no rows under/],
    ["a quote that is never closed", 'a,b\n"x,1\ny,2', /never closed/],
    ["a file that isn't text", "a\u0000b", /isn't a text file/],
    ["something that isn't a string", null, /read as text/],
  ])("says what is wrong with %s", (_, text, message) => {
    expect(() => readRows(text)).toThrow(message);
  });

  it("reads a large file", () => {
    const lines = Array.from({ length: 50000 }, (_, at) => `u-${at},${at % 7},"note, ${at}"`);
    const read = readRows(`id,n,note\n${lines.join("\n")}`);
    expect(read.rows).toHaveLength(50000);
    expect(read.rows[49999]).toEqual(["u-49999", 49999 % 7, "note, 49999"]);
  });
});

describe("readRows: JSON", () => {
  it("reads a list of records, with every key any of them has", () => {
    const text = JSON.stringify([
      { id: "u-1", views: 3 },
      { id: "u-2", plan: "Pro", member: true },
    ]);
    expect(readRows(text, { name: "a.json" })).toEqual({
      columns: ["id", "views", "plan", "member"],
      rows: [
        ["u-1", 3, null, null],
        ["u-2", null, "Pro", true],
      ],
      headed: null,
    });
  });

  cases([
    ["under a key", { data: [{ a: 1 }] }],
    ["two levels down", { results: { items: [{ a: 1 }] } }],
    ["beside other things", { count: 1, next: null, rows: [{ a: 1 }], meta: { page: 1 } }],
  ])("finds the list of rows %s", (_, value) => {
    expect(readRows(JSON.stringify(value)).rows).toEqual([[1]]);
  });

  it("reads a list of lists, the first naming the columns when asked", () => {
    const text = JSON.stringify([
      ["id", "n"],
      ["u-1", 1],
    ]);
    expect(readRows(text)).toEqual({ columns: ["id", "n"], rows: [["u-1", 1]], headed: true });
    expect(readRows(text, { headed: false }).rows).toHaveLength(2);
  });

  it("reads a list of plain values as one column", () => {
    expect(readRows('["a", 2, true, null]')).toEqual({
      columns: ["Value"],
      rows: [["a"], [2], [true], [null]],
      headed: null,
    });
  });

  it("reads one record a line", () => {
    const text = '{"id":"u-1","n":1}\n\n{"id":"u-2","n":2}\n';
    expect(readRows(text, { name: "a.jsonl" }).rows).toEqual([
      ["u-1", 1],
      ["u-2", 2],
    ]);
  });

  it("spells out what a cell can't show, and keeps numbers given as words", () => {
    const text = JSON.stringify([
      { tags: ["a", "b"], owner: { name: "Kim" }, n: "12" },
      { tags: [], owner: null, n: "7" },
    ]);
    expect(readRows(text).rows).toEqual([
      ['["a","b"]', '{"name":"Kim"}', 12],
      ["[]", null, 7],
    ]);
  });

  cases([
    ["JSON that is cut short", '[{"a": 1}, {"a":', /isn't JSON/],
    ["JSON with no list in it", '{"a": 1, "b": {"c": 2}}', /no list of rows/],
    ["an empty list", "[]", /no rows/],
    ["records with no keys", "[{}, {}]", /empty/],
    ["a list of lists that is only names", '[["a","b"]]', /no rows under/],
  ])("says what is wrong with %s", (_, text, message) => {
    expect(() => readRows(text, { name: "a.json" })).toThrow(message);
  });
});

describe("chooseRows", () => {
  const read = readRows(
    [
      "Account,Plan,Views,Note",
      "u-305,Pro,1204,first",
      "u-104,Free,3,",
      "u-219,pro,88,Second one",
      "u-412,Team,640,",
      "u-530,Free,12,third",
    ].join("\n"),
  );
  const accounts = (choice) => chooseRows(read, choice).rows.map((row) => row[0]);
  const where = (column, how, value) => ({ column: read.columns.indexOf(column), how, value });

  cases([
    ["contains", where("Plan", "contains", "PR"), ["u-305", "u-219"]],
    ["doesn't contain", where("Plan", "lacks", "pro"), ["u-104", "u-412", "u-530"]],
    ["is, whatever the case", where("Plan", "is", " pro "), ["u-305", "u-219"]],
    ["is, for a number", where("Views", "is", "3.0"), ["u-104"]],
    ["is not", where("Plan", "isNot", "Free"), ["u-305", "u-219", "u-412"]],
    ["starts with", where("Account", "starts", "u-5"), ["u-530"]],
    ["ends with", where("Account", "ends", "04"), ["u-104"]],
    ["more than, by number", where("Views", "more", "88"), ["u-305", "u-412"]],
    ["at least", where("Views", "atLeast", "88"), ["u-305", "u-219", "u-412"]],
    ["less than, 9 before 10", where("Views", "less", "12"), ["u-104"]],
    ["at most", where("Views", "atMost", "12"), ["u-104", "u-530"]],
    ["more than, typed with a comma", where("Views", "more", "1,000"), ["u-305"]],
    ["more than, for words", where("Plan", "more", "Pro"), ["u-412"]],
    ["empty", where("Note", "empty"), ["u-104", "u-412"]],
    ["not empty", where("Note", "filled"), ["u-305", "u-219", "u-530"]],
  ])("keeps the rows whose cell %s", (_, filter, kept) => {
    expect(accounts({ filters: [filter] })).toEqual(kept);
  });

  it("asks for every filter to hold", () => {
    const filters = [where("Plan", "is", "pro"), where("Views", "less", "1000")];
    expect(accounts({ filters })).toEqual(["u-219"]);
  });

  it("leaves an empty cell out of more than and less than", () => {
    const gaps = readRows("id,n\na,5\nb,\nc,-2");
    const ids = (how) =>
      chooseRows(gaps, { filters: [{ column: 1, how, value: "0" }] }).rows.map((row) => row[0]);
    expect(ids("more")).toEqual(["a"]);
    expect(ids("less")).toEqual(["c"]);
    expect(ids("atMost")).toEqual(["c"]);
  });

  cases([
    ["a value still to be typed", { column: 1, how: "contains", value: "" }],
    ["only spaces for a value", { column: 1, how: "is", value: "   " }],
    ["no column picked", { column: null, how: "contains", value: "x" }],
    ["a column the file doesn't have", { column: 99, how: "contains", value: "x" }],
    ["a way of asking it doesn't know", { column: 1, how: "sounds like", value: "x" }],
    ["nothing", null],
  ])("passes every row for a filter with %s", (_, filter) => {
    expect(chooseRows(read, { filters: [filter] }).matched).toBe(5);
  });

  cases([
    ["none given", undefined, 5],
    ["an empty field", "", 5],
    ["words", "many", 5],
    ["two", 2, 2],
    ["two as words", "2", 2],
    ["a part of a row", 2.9, 2],
    ["more than there are", 500, 5],
    ["none", 0, 0],
    ["less than none", -4, 0],
  ])("takes the right number of rows for %s", (_, count, taken) => {
    expect(chooseRows(read, { count }).rows).toHaveLength(taken);
  });

  it("takes rows from the start or from the end, in the file's order", () => {
    expect(accounts({ count: 2 })).toEqual(["u-305", "u-104"]);
    expect(accounts({ count: 2, from: "last" })).toEqual(["u-412", "u-530"]);
    const filters = [where("Plan", "is", "free")];
    expect(accounts({ filters, count: 1, from: "last" })).toEqual(["u-530"]);
    expect(chooseRows(read, { filters, count: 1 }).matched).toBe(2);
  });

  it("stops at what a table holds: a hundred rows and twelve columns", () => {
    const wide = Array.from({ length: 30 }, (_, at) => `c${at}`).join(",");
    const lines = Array.from({ length: 250 }, (_, row) =>
      Array.from({ length: 30 }, (_, column) => `${row}:${column}`).join(","),
    );
    const big = readRows(`${wide}\n${lines.join("\n")}`);
    const chosen = chooseRows(big);
    expect(chosen.rows).toHaveLength(100);
    expect(chosen.columns).toHaveLength(12);
    expect(chosen.matched).toBe(250);
    expect(chooseRows(big, { count: 1000, from: "last" }).rows[99][0]).toBe("249:0");
  });

  it("keeps the columns asked for, in the order asked, once each", () => {
    const chosen = chooseRows(read, { keep: [2, 0, 2, 99, -1, 1.5], count: 1 });
    expect(chosen.columns).toEqual(["Views", "Account"]);
    expect(chosen.rows).toEqual([[1204, "u-305"]]);
    // a filter still looks at a column that isn't kept
    const filtered = chooseRows(read, { keep: [0], filters: [where("Plan", "is", "team")] });
    expect(filtered.rows).toEqual([["u-412"]]);
  });

  it("knows a label for every way of asking", () => {
    for (const how of Object.values(FILTERS)) expect(how.label).toMatch(/\S/);
  });
});

describe("asTable", () => {
  const read = readRows("Account,Plan,Views,Member\nu-305,Pro,1204,true\nu-104,Free,3,false");

  it("makes a table the app can draw, its column kinds worked out from the cells", () => {
    const table = normalizeTable(asTable(chooseRows(read), { title: " Accounts " }));
    expect(table.title).toBe("Accounts");
    expect(table.columns.map((column) => column.type)).toEqual(["text", "text", "number", "check"]);
    expect(table.rows[0]).toEqual(["u-305", "Pro", 1204, true]);
    expect(table.totalRows).toBeUndefined();
  });

  it("says how many rows there were when only some are taken", () => {
    const table = normalizeTable(asTable(chooseRows(read, { count: 1 })));
    expect(table.totalRows).toBe(2);
  });

  it("cuts a cell too long for a table and leaves the rest", () => {
    const long = readRows(`a,b\n${"x".repeat(2000)},1`);
    const [row] = asTable(chooseRows(long)).rows;
    expect(row[0]).toHaveLength(500);
    expect(row[0].endsWith("\u2026")).toBe(true);
    expect(row[1]).toBe(1);
  });

  cases([
    ["no rows match", { filters: [{ column: 0, how: "is", value: "nobody" }] }, /No rows match/],
    ["no rows are asked for", { count: 0 }, /No rows match/],
    ["no columns are kept", { keep: [] }, /at least one column/],
  ])("refuses when %s", (_, choice, message) => {
    expect(() => asTable(chooseRows(read, choice))).toThrow(message);
  });

  it("makes a drawable table out of every odd file", () => {
    const files = [
      "a\n1",
      "a,b\n,\n1,2",
      'x\n"line one\nline two"',
      '[{"a":null},{"a":null}]',
      '[{"deep":{"er":[1,2,{"x":1}]}}]',
      "[[1,2],[3]]",
      '{"rows":[["only"],["two"]]}',
      "名前;数\n東京;1\n大阪;2",
      "a\tb\n-0\t0.000\n1\t2",
    ];
    for (const text of files) {
      const table = normalizeTable(asTable(chooseRows(readRows(text))));
      expect(table.rows.length, text).toBeGreaterThan(0);
      for (const row of table.rows) expect(row, text).toHaveLength(table.columns.length);
    }
  });
});

describe("captionFrom", () => {
  cases([
    ["accounts.csv", "accounts"],
    ["/Users/kim/Desktop/Q3 accounts.final.json", "Q3 accounts.final"],
    ["C:\\data\\rows.tsv", "rows"],
    ["noending", "noending"],
    ["", ""],
    [undefined, ""],
  ])("names a table after the file %s", (file, caption) => {
    expect(captionFrom(file)).toBe(caption);
  });
});

describe("pages of rows", () => {
  const big = {
    columns: ["n", "kind"],
    rows: Array.from({ length: 60 }, (_, at) => [at + 1, at % 2 ? "odd" : "even"]),
    headed: true,
  };

  cases([
    { name: "the first page", page: 1, first: 1, last: 25, firstRow: 1 },
    { name: "the second", page: 2, first: 26, last: 50, firstRow: 26 },
    { name: "the last, which is short", page: 3, first: 51, last: 60, firstRow: 51 },
    { name: "one past the last is the last", page: 9, first: 51, last: 60, firstRow: 51 },
    { name: "one before the first is the first", page: 0, first: 1, last: 25, firstRow: 1 },
  ])("$name", ({ page, first, last, firstRow }) => {
    const chosen = chooseRows(big, { count: 25, page });
    expect(chosen.rows[0][0]).toBe(first);
    expect(chosen.rows.at(-1)[0]).toBe(last);
    expect(chosen).toMatchObject({ matched: 60, pages: 3, firstRow });
  });

  it("pages what passes the conditions, not the file", () => {
    const chosen = chooseRows(big, {
      filters: [{ column: 1, how: "is", value: "odd" }],
      count: 10,
      page: 2,
    });
    expect(chosen).toMatchObject({ matched: 30, pages: 3, page: 2, firstRow: 11 });
    expect(chosen.rows[0][0]).toBe(22);
  });

  it("without a page, says nothing about pages", () => {
    expect(chooseRows(big, { count: 5 })).not.toHaveProperty("pages");
  });
});

describe("pageOfFile", () => {
  const lines = [
    "id,Plan,views",
    ...Array.from({ length: 40 }, (_, at) => `u-${at + 1},${at % 4 ? "Free" : "Pro"},${at * 10}`),
  ];
  const file = { text: lines.join("\n"), name: "/data/accounts.csv" };

  it("gives the first 25 rows as a table named after the file, and says what is left", () => {
    const { table, file: told } = pageOfFile(file);
    expect(table.title).toBe("accounts");
    expect(table.columns).toEqual([{ name: "id" }, { name: "Plan" }, { name: "views" }]);
    expect(table.rows).toHaveLength(25);
    expect(table).toMatchObject({ totalRows: 40, firstRow: 1 });
    expect(told).toEqual({
      rows: 40,
      matched: 40,
      shown: "1\u201325",
      page: 1,
      pages: 2,
      columns: ["id", "Plan", "views"],
    });
    expect(() => normalizeTable(table)).not.toThrow();
  });

  it("gives a later page with where it starts", () => {
    const { table, file: told } = pageOfFile({ ...file, page: 2, rowsPerPage: 15 });
    expect(table.rows[0][0]).toBe("u-16");
    expect(table).toMatchObject({ totalRows: 40, firstRow: 16 });
    expect(told).toMatchObject({ shown: "16\u201330", page: 2, pages: 3 });
    expect(normalizeTable(table).firstRow).toBe(16);
  });

  it("picks columns by name, whatever their case, in the order asked, with their types", () => {
    const { table } = pageOfFile(
      { ...file, where: [{ column: "plan", how: "is", value: "pro" }] },
      {
        columns: [{ name: "VIEWS", type: "number", calculate: "sum" }, "id"],
        title: "Pro accounts",
      },
    );
    expect(table.title).toBe("Pro accounts");
    expect(table.columns).toEqual([
      { name: "views", type: "number", calculate: "sum" },
      { name: "id" },
    ]);
    expect(table.rows).toHaveLength(10);
    expect(table.rows[1]).toEqual([40, "u-5"]);
    // everything that matched fits on the page: no "of" to show
    expect(table).not.toHaveProperty("totalRows");
  });

  cases([
    {
      name: "a column the file lacks",
      where: [{ column: "email", how: "filled" }],
      error: /no column "email"\. Its columns: "id", "Plan", "views"/,
    },
    {
      name: "a comparison with nothing to compare",
      where: [{ column: "views", how: "more" }],
      error: /"more" on "views" needs a value/,
    },
    {
      name: "a way to compare there isn't",
      where: [{ column: "views", how: "like", value: 1 }],
      error: /isn't a way to compare/,
    },
    {
      name: "conditions nothing passes",
      where: [{ column: "views", how: "more", value: 9999 }],
      error: /No rows match: none of the file's 40 rows/,
    },
  ])("refuses $name", ({ where, error }) => {
    expect(() => pageOfFile({ ...file, where })).toThrow(error);
  });

  it("refuses a column asked for twice, and a file that isn't rows", () => {
    expect(() => pageOfFile(file, { columns: ["id", "ID"] })).toThrow(/asked for twice/);
    expect(() => pageOfFile({ text: "", name: "a.csv" })).toThrow(/empty/);
    expect(() => pageOfFile({ text: "{", name: "a.json" })).toThrow(/isn't JSON/);
  });

  it("takes a first row that is data when told so", () => {
    const { table } = pageOfFile({ text: "1,2\n3,4", name: "n.csv", headed: false });
    expect(table.columns).toEqual([{ name: "Column 1" }, { name: "Column 2" }]);
    expect(table.rows).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});

describe("pageOfFile with what was read kept", () => {
  const text = [
    "n,kind",
    ...Array.from({ length: 40 }, (_, at) => `${at + 1},${at % 2 ? "odd" : "even"}`),
  ].join("\n");

  it("asks for the text once, however many pages and conditions follow", () => {
    let asked = 0;
    const file = {
      name: "n.csv",
      text: () => {
        asked += 1;
        return text;
      },
    };
    const memo = new Map();
    const odd = [{ column: "kind", how: "is", value: "odd" }];
    expect(pageOfFile(file, {}, memo).file.shown).toBe("1\u201325");
    expect(pageOfFile({ ...file, page: 2 }, {}, memo).table.rows[0][0]).toBe(26);
    expect(pageOfFile({ ...file, where: odd }, {}, memo).file.matched).toBe(20);
    expect(
      pageOfFile({ ...file, where: odd, rowsPerPage: 5, page: 4 }, {}, memo).table.rows[0][0],
    ).toBe(32);
    expect(asked).toBe(1);
    // the same answers as without it
    expect(pageOfFile({ ...file, where: odd, rowsPerPage: 5, page: 4 }, {}, memo)).toEqual(
      pageOfFile({ name: "n.csv", text, where: odd, rowsPerPage: 5, page: 4 }),
    );
  });

  it("keeps only a few sets of conditions", () => {
    const memo = new Map();
    for (let value = 1; value <= 12; value += 1) {
      pageOfFile(
        { name: "n.csv", text, where: [{ column: "n", how: "atLeast", value }] },
        {},
        memo,
      );
    }
    expect([...memo.keys()].filter((key) => key.startsWith("where:")).length).toBeLessThanOrEqual(
      6,
    );
  });
});

describe("rules the reader keeps for any file", () => {
  // characters that matter to a reader of delimited text, and some that don't
  const character = fc.constantFrom(...'ab ,;|\t"\n\r10.-é');
  const cell = fc.string({ unit: character, maxLength: 6 });
  const grid = fc
    .integer({ min: 2, max: 5 })
    .chain((width) =>
      fc.array(fc.array(cell, { minLength: width, maxLength: width }), { maxLength: 12 }),
    );
  // as a spreadsheet writes it: every cell in quotes, a quote inside doubled
  const written = (rows, delimiter, lineEnd) =>
    rows
      .map((row) => row.map((each) => `"${each.replaceAll('"', '""')}"`).join(delimiter))
      .join(lineEnd);

  rule(
    "what is written out is read back, cell for cell",
    [grid, fc.constantFrom(",", ";", "\t", "|"), fc.constantFrom("\n", "\r\n", "\r"), fc.boolean()],
    (rows, delimiter, lineEnd, endsWithLine) => {
      const width = rows[0]?.length ?? 2;
      const names = Array.from({ length: width }, (_, at) => `c${at}`);
      // a row of words keeps every column as text: a column of numbers is read as numbers
      const all = [...rows, Array(width).fill("z")];
      const text = written([names, ...all], delimiter, lineEnd) + (endsWithLine ? lineEnd : "");
      const read = readRows(text, { name: "any.csv" });
      expect(read.columns).toEqual(names);
      expect(read.rows).toEqual(all);
    },
  );

  const list = (length) => ({
    columns: ["n"],
    rows: Array.from({ length }, (_, at) => [at + 1]),
    headed: true,
  });
  rule(
    "the pages of a list are the list, in order, with nothing twice",
    [fc.nat(260), fc.integer({ min: 1, max: 120 })],
    (length, count) => {
      const first = chooseRows(list(length), { count, page: 1 });
      const seen = [];
      for (let page = 1; page <= first.pages; page += 1) {
        const chosen = chooseRows(list(length), { count, page });
        expect(chosen.rows.length).toBeLessThanOrEqual(Math.min(count, 100));
        if (chosen.rows.length) expect(chosen.firstRow).toBe(seen.length + 1);
        seen.push(...chosen.rows.map((row) => row[0]));
      }
      expect(seen).toEqual(list(length).rows.map((row) => row[0]));
      expect(first.matched).toBe(length);
    },
  );

  const value = fc.oneof(
    fc.integer({ min: -3, max: 3 }),
    fc.constantFrom("", "a", "A", "ab", "2", " 2 ", "b"),
  );
  const column = fc.array(fc.oneof(value, fc.constant(null)), { maxLength: 20 });
  const rowsOf = (cells) => ({ columns: ["v"], rows: cells.map((each) => [each]), headed: true });
  const pick = (cells, how, given) =>
    passingRows(rowsOf(cells), [{ column: 0, how, value: given }]).map((row) => row[0]);
  rule(
    "a condition and its opposite split the rows between them",
    [column, value.filter((each) => String(each).trim() !== "")],
    (cells, given) => {
      for (const [how, opposite] of [
        ["is", "isNot"],
        ["contains", "lacks"],
      ]) {
        expect(pick(cells, how, given).length + pick(cells, opposite, given).length).toBe(
          cells.length,
        );
      }
      // an empty cell is neither more nor less than anything
      const filled = cells.filter((each) => each !== null && each !== "").length;
      expect(pick(cells, "more", given).length + pick(cells, "atMost", given).length).toBe(filled);
      expect(pick(cells, "less", given).length + pick(cells, "atLeast", given).length).toBe(filled);
      expect(pick(cells, "empty").length + pick(cells, "filled").length).toBe(cells.length);
    },
  );
});

// Each of these is a break the tests above did not notice (npm run test:strength lists them).
describe("what the reader decides, at the edges", () => {
  cases([
    {
      name: "four rows in five agree on the delimiter",
      text: "a;b\n1;2\n3;4\n5;6\n7;8;9",
      columns: 3,
    },
    {
      name: "two delimiters split every row alike: the comma, tried first, is taken",
      text: "a,b;c\n1,2;3\n4,5;6",
      columns: 2,
    },
    {
      name: "one delimiter gives more columns than another",
      text: "a;b;c,d\n1;2;3,4\n5;6;7,8",
      columns: 3,
    },
    { name: "a name that only holds .tsv", file: "notes.tsv.csv", text: "a,b\n1,2", columns: 2 },
    { name: "a name that only holds .json", file: "a.json.csv", text: "a,b\n1,2", columns: 2 },
    { name: "a bracket further in is not JSON", text: "a,b\n[x],1", columns: 2 },
  ])("reads $name", ({ text, file = "any.csv", columns }) => {
    expect(readRows(text, { name: file }).columns).toHaveLength(columns);
  });

  it("takes JSON that starts after blank space, and a list up to four names deep", () => {
    expect(readRows("  \n [1, 2]").rows).toEqual([[1], [2]]);
    const deep = (inner) => JSON.stringify({ a: { b: { c: inner } } });
    expect(readRows(deep({ d: [{ n: 1 }] })).rows).toEqual([[1]]);
    expect(() => readRows(deep({ d: { e: [{ n: 1 }] } }))).toThrow(/no list of rows/);
    // a list right inside comes before one further in
    expect(
      readRows(JSON.stringify({ meta: { items: [{ n: 9 }] }, data: [{ n: 1 }] })).rows,
    ).toEqual([[1]]);
    // a row with no name for its value gets one
    expect(readRows(JSON.stringify([{ "": 1 }])).columns).toEqual(["Column 1"]);
  });

  it("keeps a file of 500 columns and refuses one of 501", () => {
    const wide = (width) =>
      `${Array.from({ length: width }, (_, at) => `c${at}`).join(",")}\n${Array(width).fill("x").join(",")}`;
    expect(readRows(wide(500)).columns).toHaveLength(500);
    expect(() => readRows(wide(501))).toThrow(/501 columns/);
  });

  it("tidies names and marks, and nothing else", () => {
    const long = "n".repeat(150);
    const read = readRows(`  name  ,${long}\n\uFEFFx, TRUE \ny,false`);
    expect(read.columns).toEqual(["name", "n".repeat(100)]);
    // the mark some programs start a file with is dropped only from the very start
    expect(read.rows).toEqual([
      ["\uFEFFx", true],
      ["y", false],
    ]);
    expect(readRows("\uFEFFa\n1").columns).toEqual(["a"]);
  });

  it("puts numbers before words when a number is compared with a word", () => {
    const read = { columns: ["v"], rows: [[5], ["pear"]], headed: true };
    const less = (value) =>
      passingRows(read, [{ column: 0, how: "less", value }]).map((row) => row[0]);
    expect(less("apple")).toEqual([5]);
    expect(less("zebra")).toEqual([5, "pear"]);
  });
});
