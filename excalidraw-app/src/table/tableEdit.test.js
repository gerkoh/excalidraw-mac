import { describe, expect, it } from "vitest";
import { normalizeTable } from "./dataTable";
import {
  addColumn,
  addRow,
  blankDraft,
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
} from "./tableEdit";

const table = normalizeTable({
  title: "Accounts",
  columns: [
    { name: "Account", type: "code" },
    { name: "Member" },
    { name: "Views", calculate: "sum" },
    { name: "Signs in with", type: "badge", colors: { Google: "blue" } },
  ],
  rows: [
    ["u-305", true, 1204, "Email + password"],
    ["u-104", false, null, "Google"],
  ],
  highlight: [2],
  footer: ["Rule", "", "", "One email = one account"],
  totalRows: 40,
  index: true,
  fontSize: 16,
});
const back = (draft) => normalizeTable(fromDraft(draft));

describe("a table being edited", () => {
  it("comes back as it was when nothing is touched", () => {
    expect(back(toDraft(table))).toEqual(table);
    // a number is shown as its plain digits, a tick as a tick
    expect(toDraft(table).rows[0].cells).toEqual(["u-305", true, "1204", "Email + password"]);
  });

  it("keeps a number a number and a typed one too, but words as words", () => {
    let draft = setCell(toDraft(table), 0, 2, "1300");
    draft = setCell(draft, 1, 2, "about 5");
    expect(back(draft).rows.map((row) => row[2])).toEqual([1300, "about 5"]);
    // in a text column what is typed stays words
    expect(back(setCell(toDraft(table), 0, 0, "305")).rows[0][0]).toBe("305");
  });

  it("adds and removes rows, keeping the marks on the rows that stay", () => {
    let draft = addRow(toDraft(table), 0);
    expect(draft.rows.map((row) => row.cells[0])).toEqual(["u-305", "", "u-104"]);
    expect(draft.rows[1].cells[1]).toBe(false);
    draft = setCell(draft, 1, 0, "u-219");
    expect(back(draft).highlight).toEqual([3]);
    draft = removeRow(draft, 0);
    expect(back(draft).rows.map((row) => row[0])).toEqual(["u-219", "u-104"]);
    expect(back(draft).highlight).toEqual([2]);
    // the last row stays
    expect(removeRow(removeRow(draft, 0), 0).rows).toHaveLength(1);
    expect(back(toggleHighlight(toDraft(table), 0)).highlight).toEqual([1, 2]);
  });

  it("drops the count of all rows once there are more rows than it says", () => {
    const small = toDraft({ ...table, totalRows: 3 });
    expect(back(small).totalRows).toBe(3);
    expect(back(addRow(small))).not.toHaveProperty("totalRows");
  });

  it("adds and removes columns, in the footer too", () => {
    const wider = addColumn(toDraft(table));
    expect(wider.columns.at(-1)).toEqual({ name: "Column 5", type: "text" });
    expect(back(wider).rows[0]).toHaveLength(5);
    expect(back(wider).footer).toHaveLength(5);
    const narrower = removeColumn(toDraft(table), 1);
    expect(back(narrower).columns.map((column) => column.name)).toEqual([
      "Account",
      "Views",
      "Signs in with",
    ]);
    expect(back(narrower).rows[0]).toEqual(["u-305", 1204, "Email + password"]);
    expect(back(narrower).footer).toEqual(["Rule", "", "One email = one account"]);
  });

  it("turns ticks into words and back when a column changes type", () => {
    const words = setColumn(toDraft(table), 1, { type: "badge" });
    expect(back(words).rows.map((row) => row[1])).toEqual(["Yes", "No"]);
    const ticks = setColumn(words, 1, { type: "check" });
    expect(back(ticks).rows.map((row) => row[1])).toEqual([true, false]);
    // a setting taken away is gone, and the others stay
    const plain = setColumn(toDraft(table), 2, { calculate: undefined });
    expect(back(plain).columns[2]).toEqual({ name: "Views", type: "number" });
    expect(back(setColumn(toDraft(table), 3, { name: "Sign-in" })).columns[3]).toMatchObject({
      name: "Sign-in",
      colors: { Google: "blue" },
    });
  });

  it("turns the footer row on and off", () => {
    const none = setFooter(toDraft(table), false);
    expect(back(none)).not.toHaveProperty("footer");
    const fresh = setFooterCell(setFooter(none, true), 0, "Result");
    expect(back(fresh).footer).toEqual(["Result", "", "", ""]);
  });

  it("starts a new table with two columns and two rows", () => {
    const draft = setCell(blankDraft(), 0, 0, "a");
    expect(back(draft)).toEqual({
      kind: "general",
      columns: [
        { name: "Column 1", type: "text" },
        { name: "Column 2", type: "text" },
      ],
      rows: [
        ["a", ""],
        ["", ""],
      ],
    });
  });
});

describe("pasting from a spreadsheet", () => {
  it("reads rows on lines and cells between tabs, and leaves plain words alone", () => {
    expect(clipboardCells("a\tb\r\nc\td\r\n")).toEqual([
      ["a", "b"],
      ["c", "d"],
    ]);
    expect(clipboardCells("one\ntwo")).toEqual([["one"], ["two"]]);
    expect(clipboardCells("just words")).toBeNull();
    expect(clipboardCells("just words\n")).toBeNull();
  });

  it("fills the grid from the cell pasted into, growing it as needed", () => {
    const pasted = pasteCells(blankDraft(), 1, 1, [
      ["x", "y"],
      ["z", "w"],
    ]);
    expect(back(pasted).rows).toEqual([
      ["", "", ""],
      ["", "x", "y"],
      ["", "z", "w"],
    ]);
    expect(pasted.columns[2].name).toBe("Column 3");
    // into a column of ticks, words that mean yes are ticks
    const ticked = pasteCells(toDraft(table), 0, 1, [["no"], ["yes"]]);
    expect(back(ticked).rows.map((row) => row[1])).toEqual([false, true]);
  });

  it("stops at the most a table holds", () => {
    const wide = pasteCells(blankDraft(), 0, 0, [Array(20).fill("x")]);
    expect(wide.columns).toHaveLength(12);
    const tall = pasteCells(blankDraft(), 0, 0, Array(150).fill(["x"]));
    expect(tall.rows).toHaveLength(100);
  });
});

describe("moving rows and columns", () => {
  const table = normalizeTable({
    columns: [{ name: "Account", type: "code" }, { name: "Member" }, { name: "Views" }],
    rows: [
      ["u-305", true, 1204],
      ["u-104", false, 3],
      ["u-219", true, 88],
    ],
    highlight: [1],
    footer: ["Rule", "", "all"],
  });

  it("moves a row with its mark, the rows between closing up", () => {
    const after = normalizeTable(fromDraft(moveRow(toDraft(table), 0, 2)));
    expect(after.rows.map((row) => row[0])).toEqual(["u-104", "u-219", "u-305"]);
    expect(after.highlight).toEqual([3]);
    // a number that wasn't touched is still a number
    expect(after.rows[2][2]).toBe(1204);
  });

  it("moves a column with its type, its cells and its footer cell", () => {
    const after = normalizeTable(fromDraft(moveColumn(toDraft(table), 2, 0)));
    expect(after.columns.map((column) => column.name)).toEqual(["Views", "Account", "Member"]);
    expect(after.columns[1].type).toBe("code");
    expect(after.rows[0]).toEqual([1204, "u-305", true]);
    expect(after.footer).toEqual(["all", "Rule", ""]);
  });

  it("leaves the table as it is for a place it doesn't have", () => {
    const draft = toDraft(table);
    expect(moveRow(draft, 0, 3)).toBe(draft);
    expect(moveRow(draft, 1, 1)).toBe(draft);
    expect(moveColumn(draft, -1, 0)).toBe(draft);
  });
});
