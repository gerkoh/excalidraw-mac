import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import "../test/excalidrawTextStubs";
import { normalizeTable } from "../table/dataTable.js";

// the real one cuts Excalidraw's fonts down to the table's characters
vi.mock("../table/tableFonts.js", () => ({
  tableFontCss: vi.fn(async () => "@font-face{font-family:Excalifont}"),
}));
const { default: TableDialog } = await import("./TableDialog");

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const accounts = normalizeTable({
  title: "Accounts",
  columns: [{ name: "Account", type: "code" }, { name: "Member" }, { name: "Views" }],
  rows: [
    ["u-305", true, 1204],
    ["u-104", false, 3],
  ],
  highlight: [2],
});

const setup = (props = {}) => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<TableDialog theme="light" onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  const field = (label) => screen.getByLabelText(label);
  return {
    onSubmit,
    onCancel,
    field,
    type: (label, value) => fireEvent.change(field(label), { target: { value } }),
    click: (name) => fireEvent.click(screen.getByRole("button", { name })),
    apply: async () => {
      fireEvent.click(screen.getByRole("button", { name: /^(Insert|Apply)$/ }));
      await waitFor(() => expect(onSubmit).toHaveBeenCalled());
      return onSubmit.mock.calls.at(-1);
    },
  };
};

describe("TableDialog", () => {
  it("starts a new table with two columns and two rows, and inserts what is typed", async () => {
    const { type, apply } = setup();
    expect(screen.getByRole("heading").textContent).toBe("Insert General Table");
    type("Column 1 name", "Account");
    type("Row 1, Account", "u-305");
    type("Row 1, Column 2", "iPad");
    const [table, rendered] = await apply();
    expect(table).toEqual({
      kind: "general",
      columns: [
        { name: "Account", type: "text" },
        { name: "Column 2", type: "text" },
      ],
      rows: [
        ["u-305", "iPad"],
        ["", ""],
      ],
    });
    // the picture carries its fonts
    expect(rendered.svg).toContain("@font-face{font-family:Excalifont}");
    expect(rendered.svg).toContain(">u-305</text>");
  });

  it("opens a table with its cells, ticks and marked rows, and applies it unchanged", async () => {
    const { field, apply } = setup({ initialTable: accounts });
    expect(screen.getByRole("heading").textContent).toBe("Edit General Table");
    expect(field("Caption").value).toBe("Accounts");
    expect(field("Row 1, Account").value).toBe("u-305");
    expect(field("Row 1, Member").checked).toBe(true);
    expect(field("Row 1, Views").value).toBe("1204");
    expect(field("Column 2 type").value).toBe("check");
    // the choices are named for what they draw
    const choices = (label) => [...field(label).options].map((option) => option.textContent);
    expect(choices("Column 2 type")).toEqual([
      "Words",
      "Code or ID",
      "Number",
      "Coloured label",
      "Checkbox",
    ]);
    expect(choices("Column 2 calculation")).toContain("Number ticked");
    expect(field("Highlight row 2").getAttribute("aria-pressed")).toBe("true");
    const [table] = await apply();
    expect(table).toEqual(accounts);
  });

  it("changes cells, ticks, marks, rows and columns", async () => {
    const { field, type, click, apply } = setup({ initialTable: accounts });
    type("Row 2, Account", "u-999");
    fireEvent.click(field("Row 2, Member"));
    click("Highlight row 1");
    click("Add row");
    type("Row 3, Account", "u-219");
    click("Delete row 1");
    click("Add column");
    type("Column 4 name", "Device");
    type("Row 1, Device", "Phone");
    click("Delete column 3");
    fireEvent.change(field("Column 1 calculation"), { target: { value: "count" } });
    const [table] = await apply();
    expect(table).toEqual({
      kind: "general",
      title: "Accounts",
      columns: [
        { name: "Account", type: "code", calculate: "count" },
        { name: "Member", type: "check" },
        { name: "Device", type: "text" },
      ],
      rows: [
        ["u-999", true, "Phone"],
        ["u-219", false, ""],
      ],
      highlight: [1],
    });
  });

  it("has a footer row and row numbers to turn on", async () => {
    const { type, apply } = setup({ initialTable: accounts });
    fireEvent.click(screen.getByLabelText("Footer row"));
    type("Footer, Account", "Rule");
    fireEvent.click(screen.getByLabelText("Row numbers"));
    const [table] = await apply();
    expect(table.footer).toEqual(["Rule", "", ""]);
    expect(table.index).toBe(true);
  });

  it("takes cells pasted from a spreadsheet, growing the grid", async () => {
    const { field, apply } = setup();
    fireEvent.paste(field("Row 1, Column 1"), {
      clipboardData: { getData: () => "a\tb\tc\nd\te\tf\ng\th\ti\n" },
    });
    expect(field("Row 3, Column 3").value).toBe("i");
    const [table] = await apply();
    expect(table.rows).toEqual([
      ["a", "b", "c"],
      ["d", "e", "f"],
      ["g", "h", "i"],
    ]);
  });

  it("shows the table as it will be drawn, a moment after a change", async () => {
    window.localStorage.setItem("tableDialogPreviewShown", "true");
    vi.useFakeTimers();
    try {
      const { type } = setup({ initialTable: accounts });
      expect(screen.queryByRole("img")).toBeNull();
      await act(() => vi.advanceTimersByTimeAsync(250));
      const before = screen.getByRole("img", { name: /preview/i }).getAttribute("src");
      expect(before).toMatch(/^data:image\/svg/);
      type("Row 1, Account", "u-777");
      await act(() => vi.advanceTimersByTimeAsync(250));
      const after = screen.getByRole("img", { name: /preview/i }).getAttribute("src");
      expect(decodeURIComponent(after)).toContain(">u-777</text>");
    } finally {
      vi.useRealTimers();
    }
  });

  it("Return goes down a row and adds one after the last; ⌘Enter applies; Escape cancels", async () => {
    const { field, onSubmit, onCancel } = setup({ initialTable: accounts });
    fireEvent.keyDown(field("Row 2, Account"), { key: "Enter" });
    await waitFor(() => expect(document.activeElement).toBe(field("Row 3, Account")));
    fireEvent.keyDown(field("Row 3, Account"), { key: "Enter", metaKey: true });
    await waitFor(() => expect(onSubmit).toHaveBeenCalled());
    expect(onSubmit.mock.calls[0][0].rows).toHaveLength(3);
    fireEvent.keyDown(field("Caption"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("fills the window from the button in the corner, and opens that way the next time", () => {
    const first = setup({ initialTable: accounts });
    const sheet = () => document.querySelector(".formula-dialog-backdrop");
    expect(sheet().className).not.toContain("sheet-full");
    first.click("Fill the window");
    expect(sheet().className).toContain("sheet-full");
    cleanup();
    const second = setup({ initialTable: accounts });
    expect(sheet().className).toContain("sheet-full");
    second.click("Make the editor smaller");
    expect(sheet().className).not.toContain("sheet-full");
  });

  it("closes without applying from the X in the corner", () => {
    const { click, type, onCancel, onSubmit } = setup({ initialTable: accounts });
    type("Row 1, Account", "u-000");
    click("Close");
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("has a divider that gives the preview or the grid more height, and remembers it", () => {
    window.localStorage.setItem("tableDialogPreviewShown", "true");
    setup({ initialTable: accounts });
    const divider = () => screen.getByRole("separator");
    const preview = () => document.querySelector(".formula-dialog-preview");
    // jsdom lays nothing out: the sheet is 900 tall and the preview 200
    const sized = (node, height) => {
      node.getBoundingClientRect = () => ({ height });
    };
    sized(document.querySelector(".table-dialog"), 900);
    sized(preview(), 200);
    // all but the preview and the grid is 300, and the grid's own least is nothing here
    sized(document.querySelector(".table-dialog-grid"), 400);
    expect(preview().style.height).toBe("");
    // dragged up 150px, the preview is that much taller
    fireEvent.pointerDown(divider(), { clientY: 500, pointerId: 1 });
    fireEvent.pointerMove(divider(), { clientY: 350, pointerId: 1 });
    expect(preview().style.height).toBe("350px");
    // never so far that the grid has no room, nor down to nothing
    fireEvent.pointerMove(divider(), { clientY: -2000, pointerId: 1 });
    expect(preview().style.height).toBe("600px");
    fireEvent.pointerMove(divider(), { clientY: 3000, pointerId: 1 });
    expect(preview().style.height).toBe("60px");
    fireEvent.pointerUp(divider(), { pointerId: 1 });
    // once let go, moving the pointer changes nothing
    fireEvent.pointerMove(divider(), { clientY: 100, pointerId: 1 });
    expect(preview().style.height).toBe("60px");
    // the arrow keys move it too
    sized(preview(), 60);
    fireEvent.keyDown(divider(), { key: "ArrowUp" });
    expect(preview().style.height).toBe("84px");

    cleanup();
    setup({ initialTable: accounts });
    expect(preview().style.height).toBe("84px");
    fireEvent.doubleClick(divider());
    expect(preview().style.height).toBe("");
    expect(window.localStorage.getItem("tableDialogPreviewHeight")).toBeNull();
  });

  it("⌘Z takes back a change in the grid, typed or not, and ⇧⌘Z does it again", async () => {
    const { field, type, click, apply } = setup({ initialTable: accounts });
    const key = (options) =>
      fireEvent.keyDown(document.body, { key: "z", metaKey: true, ...options });
    type("Row 1, Account", "u-3050");
    type("Row 1, Account", "u-30500");
    click("Add row");
    click("Highlight row 1");
    expect(screen.queryByLabelText("Row 3, Account")).not.toBeNull();
    // the mark, then the row, then the typing in one step
    key();
    expect(field("Highlight row 1").getAttribute("aria-pressed")).toBe("false");
    key();
    expect(screen.queryByLabelText("Row 3, Account")).toBeNull();
    key();
    expect(field("Row 1, Account").value).toBe("u-305");
    // nothing left to take back
    key();
    expect(field("Row 1, Account").value).toBe("u-305");
    key({ shiftKey: true });
    expect(field("Row 1, Account").value).toBe("u-30500");
    key();
    // ⌘Y does a change again too
    key({ key: "y" });
    expect(field("Row 1, Account").value).toBe("u-30500");
    key();
    const [table] = await apply();
    expect(table).toEqual(accounts);
  });

  it("names the footer row, which a new table starts without", () => {
    setup();
    expect(screen.getByLabelText("Footer row").checked).toBe(false);
    expect(screen.queryByText("Footer")).toBeNull();
    fireEvent.click(screen.getByLabelText("Footer row"));
    expect(screen.getByText("Footer").tagName).toBe("TH");
    fireEvent.click(screen.getByLabelText("Footer row"));
    expect(screen.queryByText("Footer")).toBeNull();
  });

  it("moves a row dragged by its number and a column dragged by its grip", async () => {
    const { field, apply } = setup({ initialTable: accounts });
    // jsdom lays nothing out: the pointer is over whatever the test says it is
    const over = (node) => {
      document.elementFromPoint = () => node;
    };
    const dragTo = (handle, target) => {
      fireEvent.pointerDown(handle, { clientX: 10, clientY: 10, pointerId: 1 });
      over(target);
      fireEvent.pointerMove(handle, { clientX: 10, clientY: 60, pointerId: 1 });
      fireEvent.pointerUp(handle, { pointerId: 1 });
      // the browser's click on the handle it was let go over
      fireEvent.click(handle);
    };
    // row 1 dropped on row 2: they swap, and the drag isn't taken for a click on the number
    dragTo(field("Highlight row 1"), field("Row 2, Account"));
    expect(field("Row 1, Account").value).toBe("u-104");
    expect(field("Highlight row 1").getAttribute("aria-pressed")).toBe("true");
    expect(field("Highlight row 2").getAttribute("aria-pressed")).toBe("false");
    // a click without a drag still marks the row
    fireEvent.pointerDown(field("Highlight row 2"), { clientX: 10, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(field("Highlight row 2"), { pointerId: 1 });
    fireEvent.click(field("Highlight row 2"));
    expect(field("Highlight row 2").getAttribute("aria-pressed")).toBe("true");
    // the Views column dropped on the first column
    dragTo(field("Move column 3"), field("Column 1 name"));
    expect(field("Column 1 name").value).toBe("Views");
    expect(field("Column 2 name").value).toBe("Account");
    const [table] = await apply();
    expect(table.columns.map((column) => column.name)).toEqual(["Views", "Account", "Member"]);
    expect(table.rows).toEqual([
      [3, "u-104", false],
      [1204, "u-305", true],
    ]);
    delete document.elementFromPoint;
  });

  it("moves them from the keyboard too, the focus going along, and ⌘Z puts one back", () => {
    const { field } = setup({ initialTable: accounts });
    fireEvent.keyDown(field("Move column 1"), { key: "ArrowRight" });
    expect(field("Column 2 name").value).toBe("Account");
    expect(document.activeElement).toBe(field("Move column 2"));
    fireEvent.keyDown(field("Highlight row 2"), { key: "ArrowUp", altKey: true });
    expect(field("Row 1, Account").value).toBe("u-104");
    expect(document.activeElement).toBe(field("Highlight row 1"));
    // nowhere further to go
    fireEvent.keyDown(field("Highlight row 1"), { key: "ArrowUp", altKey: true });
    expect(field("Row 1, Account").value).toBe("u-104");
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(field("Row 1, Account").value).toBe("u-305");
  });

  it("moves a column by its name and a row by a field, where that isn't editing", () => {
    const { field, onCancel } = setup({ initialTable: accounts });
    const drag = (from, to, { x = 0, y = 0 }) => {
      fireEvent.pointerDown(from, { clientX: 100, clientY: 100, pointerId: 1 });
      document.elementFromPoint = () => to;
      fireEvent.pointerMove(from, { clientX: 100 + x, clientY: 100 + y, pointerId: 1 });
    };
    const drop = (from) => fireEvent.pointerUp(from, { pointerId: 1 });
    // a name that isn't being typed in drags its column, and a label goes with the pointer
    drag(field("Column 1 name"), field("Column 3 name"), { x: 300 });
    expect(document.querySelector(".table-dialog-ghost").textContent).toBe("Account");
    drop(field("Column 1 name"));
    expect(field("Column 3 name").value).toBe("Account");
    expect(document.querySelector(".table-dialog-ghost")).toBeNull();
    // one that is being typed in selects its words instead
    field("Column 1 name").focus();
    drag(field("Column 1 name"), field("Column 3 name"), { x: 300 });
    drop(field("Column 1 name"));
    expect(field("Column 1 name").value).toBe("Member");
    // a row's field dragged down moves the row; dragged sideways it selects words
    drag(field("Row 1, Account"), field("Row 2, Account"), { y: 40 });
    drop(field("Row 1, Account"));
    expect(field("Row 2, Account").value).toBe("u-305");
    drag(field("Row 1, Account"), field("Row 2, Account"), { x: 40, y: 5 });
    drop(field("Row 1, Account"));
    expect(field("Row 1, Account").value).toBe("u-104");
    // the dots in front of a row drag it any way
    drag(field("Move row 2"), field("Row 1, Account"), { x: 30, y: -10 });
    // Escape puts it back and leaves the editor open
    fireEvent.keyDown(document.body, { key: "Escape" });
    drop(field("Move row 2"));
    expect(field("Row 2, Account").value).toBe("u-305");
    expect(onCancel).not.toHaveBeenCalled();
    drag(field("Move row 2"), field("Row 1, Account"), { x: 30, y: -10 });
    drop(field("Move row 2"));
    expect(field("Row 1, Account").value).toBe("u-305");
    delete document.elementFromPoint;
  });

  it("keeps the grid its room when it opens, whatever preview height was remembered", () => {
    window.localStorage.setItem("tableDialogPreviewShown", "true");
    // the browser's word that the sheet has been laid out, which jsdom never gives
    let laidOut = () => {};
    window.ResizeObserver = class {
      constructor(callback) {
        laidOut = callback;
      }
      observe() {}
      disconnect() {}
    };
    window.localStorage.setItem("tableDialogPreviewHeight", "800");
    setup({ initialTable: accounts });
    const preview = document.querySelector(".formula-dialog-preview");
    expect(preview.style.height).toBe("800px");
    const sized = (node, height) => {
      node.getBoundingClientRect = () => ({ height });
    };
    // a sheet 1000 tall: all but the preview and the grid is 300, the grid's least nothing here
    sized(document.querySelector(".table-dialog"), 1000);
    sized(preview, 600);
    sized(document.querySelector(".table-dialog-grid"), 100);
    act(() => laidOut());
    // the preview has what the rest leaves, and what was remembered is kept
    expect(preview.style.height).toBe("700px");
    expect(window.localStorage.getItem("tableDialogPreviewHeight")).toBe("800");
    delete window.ResizeObserver;
  });

  it("hides the preview until Show preview is pressed, and remembers that it was", () => {
    const first = setup({ initialTable: accounts });
    expect(document.querySelector(".formula-dialog-preview")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    first.click("Show preview");
    expect(document.querySelector(".formula-dialog-preview")).not.toBeNull();
    expect(screen.queryByRole("separator")).not.toBeNull();
    cleanup();
    const second = setup({ initialTable: accounts });
    expect(document.querySelector(".formula-dialog-preview")).not.toBeNull();
    second.click("Hide preview");
    expect(document.querySelector(".formula-dialog-preview")).toBeNull();
  });

  it("draws the table only while the preview is shown", async () => {
    const { tableFontCss } = await import("../table/tableFonts.js");
    tableFontCss.mockClear();
    const { type, click, apply } = setup({ initialTable: accounts });
    type("Row 1, Account", "u-1");
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(tableFontCss).not.toHaveBeenCalled();
    click("Show preview");
    await waitFor(() => expect(screen.getByRole("img", { name: /preview/i })).toBeTruthy());
    expect(tableFontCss).toHaveBeenCalledTimes(1);
    click("Hide preview");
    type("Row 1, Account", "u-2");
    await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
    expect(tableFontCss).toHaveBeenCalledTimes(1);
    // applying draws it once more, shown or not
    const [table] = await apply();
    expect(table.rows[0][0]).toBe("u-2");
    expect(tableFontCss).toHaveBeenCalledTimes(2);
  });

  describe("rows from a file", () => {
    const pick = async (name, text) => {
      const file = new window.File([text], name);
      fireEvent.change(screen.getByLabelText("File to bring rows in from"), {
        target: { files: [file] },
      });
      await waitFor(() =>
        expect(
          screen.queryByText(name) ?? screen.queryByRole("alert"),
          "the file to be read",
        ).not.toBeNull(),
      );
    };
    const csv = [
      "Account,Plan,Views",
      "u-305,Pro,1204",
      "u-104,Free,3",
      "u-219,Pro,88",
      "u-412,Team,640",
    ].join("\n");
    const bringIn = () => fireEvent.click(screen.getByRole("button", { name: /^Bring in/ }));

    it("brings in the rows chosen: some columns, a condition, so many from the end", async () => {
      const { field, type, apply } = setup({ initialTable: accounts });
      await pick("accounts.csv", csv);
      // the grid gives way to the choices, and nothing can be applied meanwhile
      expect(screen.queryByLabelText("Row 1, Account")).toBeNull();
      expect(screen.getByRole("button", { name: "Apply" }).disabled).toBe(true);
      expect(screen.getByText(/4 rows · 3 columns/)).toBeTruthy();
      expect(screen.getByRole("button", { name: "Bring in 4 rows" })).toBeTruthy();
      // without the Plan column
      fireEvent.click(screen.getByLabelText("Plan"));
      // only where Views is more than 50
      fireEvent.click(screen.getByRole("button", { name: "Add a condition" }));
      fireEvent.change(field("Condition 1 column"), { target: { value: "2" } });
      fireEvent.change(field("Condition 1 test"), { target: { value: "more" } });
      // a value still to come doesn't empty the list
      expect(screen.getByRole("button", { name: "Bring in 4 rows" })).toBeTruthy();
      type("Condition 1 value", "50");
      expect(screen.getByText(/of 3 rows that match/)).toBeTruthy();
      // the last two of those
      fireEvent.change(field("Which end"), { target: { value: "last" } });
      type("How many rows", "2");
      fireEvent.click(screen.getByRole("button", { name: "Bring in 2 rows" }));
      // back in the grid, with the caption the table already had
      expect(field("Row 1, Account").value).toBe("u-219");
      expect(field("Row 2, Account").value).toBe("u-412");
      expect(field("Column 2 name").value).toBe("Views");
      expect(screen.queryByLabelText("Column 3 name")).toBeNull();
      expect(field("Caption").value).toBe("Accounts");
      const [table] = await apply();
      expect(table.rows).toEqual([
        ["u-219", 88],
        ["u-412", 640],
      ]);
      expect(table.columns.map((column) => column.type)).toEqual(["text", "number"]);
      // three rows matched and two were taken
      expect(table.totalRows).toBe(3);
    });

    it("is one step to take back, and names a new table after the file", async () => {
      const { field } = setup();
      await pick("q3 accounts.csv", csv);
      bringIn();
      expect(field("Caption").value).toBe("q3 accounts");
      expect(field("Row 4, Account").value).toBe("u-412");
      fireEvent.keyDown(document.body, { key: "z", metaKey: true });
      expect(field("Column 1 name").value).toBe("Column 1");
      expect(field("Caption").value).toBe("");
      expect(screen.queryByLabelText("Row 3, Column 1")).toBeNull();
    });

    it("goes back to the grid untouched from Back or Escape, the editor staying open", async () => {
      const { field, type, onCancel } = setup({ initialTable: accounts });
      type("Row 1, Account", "u-typed");
      await pick("accounts.csv", csv);
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(field("Row 1, Account").value).toBe("u-typed");
      await pick("accounts.csv", csv);
      // the choices have the keyboard as soon as they open, wherever it was in the grid
      expect(document.activeElement.className).toBe("table-import");
      fireEvent.keyDown(document.activeElement, { key: "Escape" });
      expect(field("Row 1, Account").value).toBe("u-typed");
      expect(onCancel).not.toHaveBeenCalled();
      // and the grid has it back
      expect(document.activeElement).toBe(field("Row 1, Account"));
    });

    it("leaves ⌘Z to the fields of the choices while they are open", async () => {
      const { field, type } = setup({ initialTable: accounts });
      type("Row 1, Account", "u-typed");
      await pick("accounts.csv", csv);
      fireEvent.keyDown(document.body, { key: "z", metaKey: true });
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(field("Row 1, Account").value).toBe("u-typed");
    });

    it("lets a file without names be read with its first row as a row", async () => {
      const { field } = setup();
      await pick("plain.csv", "u-305,Pro\nu-104,Free");
      expect(screen.getByText(/1 row · 2 columns/)).toBeTruthy();
      fireEvent.click(screen.getByLabelText("The first row names the columns"));
      expect(screen.getByText(/2 rows · 2 columns/)).toBeTruthy();
      bringIn();
      expect(field("Column 1 name").value).toBe("Column 1");
      expect(field("Row 1, Column 1").value).toBe("u-305");
    });

    it("offers twelve of a wider file's columns, and another once one is given up", async () => {
      setup();
      const names = Array.from({ length: 15 }, (_, at) => `c${at + 1}`);
      await pick("wide.csv", `${names.join(",")}\n${names.map((_, at) => at).join(",")}`);
      expect(screen.getByText(/a table holds 12; 12 chosen/)).toBeTruthy();
      expect(screen.getByLabelText("c12").checked).toBe(true);
      expect(screen.getByLabelText("c13").checked).toBe(false);
      expect(screen.getByLabelText("c13").disabled).toBe(true);
      fireEvent.click(screen.getByLabelText("c1"));
      expect(screen.getByLabelText("c13").disabled).toBe(false);
      fireEvent.click(screen.getByLabelText("c13"));
      expect(screen.getByLabelText("c14").disabled).toBe(true);
      bringIn();
      expect(screen.getByLabelText("Column 1 name").value).toBe("c2");
      expect(screen.getByLabelText("Column 12 name").value).toBe("c13");
    });

    it("says why nothing can be brought in, and lets the choice be changed", async () => {
      const { field, type } = setup();
      await pick("accounts.csv", csv);
      fireEvent.click(screen.getByRole("button", { name: "Add a condition" }));
      type("Condition 1 value", "nobody");
      expect(screen.getByRole("alert").textContent).toMatch(/No rows match/);
      expect(screen.getByRole("button", { name: "Bring in" }).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Remove condition 1" }));
      expect(screen.queryByRole("alert")).toBeNull();
      for (const name of ["Account", "Plan", "Views"]) fireEvent.click(screen.getByLabelText(name));
      expect(screen.getByRole("alert").textContent).toMatch(/at least one column/);
      fireEvent.change(field("Which end"), { target: { value: "last" } });
      expect(screen.getByRole("button", { name: "Bring in" }).disabled).toBe(true);
    });

    it("says what is wrong with a file it can't read, the grid staying as it was", async () => {
      const { field } = setup({ initialTable: accounts });
      await pick("broken.json", '[{"a": 1}, {"a":');
      expect(screen.getByRole("alert").textContent).toMatch(/isn't JSON/);
      expect(screen.getByRole("button", { name: "Bring in" }).disabled).toBe(true);
      fireEvent.click(screen.getByRole("button", { name: "Back" }));
      expect(field("Row 1, Account").value).toBe("u-305");
      await pick("empty.csv", "");
      expect(screen.getByRole("alert").textContent).toMatch(/empty/);
    });

    it("turns away a file too large to read", async () => {
      const { field } = setup({ initialTable: accounts });
      const file = new window.File(["a,b\n1,2"], "huge.csv");
      Object.defineProperty(file, "size", { value: 11 * 1024 * 1024 });
      fireEvent.change(screen.getByLabelText("File to bring rows in from"), {
        target: { files: [file] },
      });
      expect(screen.getByRole("alert").textContent).toMatch(/too large/);
      expect(field("Row 1, Account").value).toBe("u-305");
    });
  });
});
