import { describe, expect, it } from "vitest";
import { calculate, normalizeTable, renderTable, tableText } from "./dataTable";

// every character 10px wide, whatever the font
const measure = (text) => text.length * 10;
const draw = (table) => renderTable(normalizeTable(table), { measure });

const accounts = {
  columns: [
    { name: "Account", type: "code" },
    { name: "Email" },
    { name: "Signs in with", type: "badge" },
    { name: "Member" },
    { name: "Views" },
  ],
  rows: [
    ["u-305", "maya.t@post.example", "Email + password", true, 12],
    ["u-104", "maya@home.example", "Google", false, 1204],
    ["u-219", "maya.tan@mail.example", "Email + password", false, 0],
  ],
};

describe("normalizeTable", () => {
  it("works out a column's type from its cells when none is given", () => {
    const { columns } = normalizeTable(accounts);
    expect(columns.map((column) => column.type)).toEqual([
      "code",
      "text",
      "badge",
      "check",
      "number",
    ]);
    // numbers given as words stay words, and an empty column is text
    const mixed = normalizeTable({ columns: ["a", "b"], rows: [["1,204", null]] });
    expect(mixed.columns).toEqual([
      { name: "a", type: "text" },
      { name: "b", type: "text" },
    ]);
  });

  it("keeps only what was asked for", () => {
    expect(normalizeTable({ columns: ["a"], rows: [["x"]], highlight: [], footer: [""] })).toEqual({
      kind: "general",
      columns: [{ name: "a", type: "text" }],
      rows: [["x"]],
    });
    const full = normalizeTable({
      title: "Accounts",
      columns: [{ name: "a", calculate: "count", colors: { x: "red" }, align: "center" }],
      rows: [["x"], ["y"]],
      highlight: [2, 1, 2],
      footer: ["Rule"],
      note: "sorted",
      totalRows: 40,
      index: true,
      fontSize: 16,
    });
    expect(full).toMatchObject({
      title: "Accounts",
      highlight: [1, 2],
      footer: ["Rule"],
      note: "sorted",
      totalRows: 40,
      index: true,
      fontSize: 16,
    });
    expect(full.columns[0]).toEqual({
      name: "a",
      type: "text",
      align: "center",
      colors: { x: "red" },
      calculate: "count",
    });
  });

  it("says what is wrong with a table it can't draw", () => {
    const bad = (table, message) => expect(() => normalizeTable(table)).toThrow(message);
    bad({ rows: [["x"]] }, /needs columns/);
    bad({ kind: "schema", columns: ["a"], rows: [["x"]] }, /isn't a kind of table/);
    bad({ columns: ["a"], rows: [] }, /needs rows/);
    bad({ columns: ["a", "b"], rows: [["x", "y"], ["z"]] }, /Row 2 has 1 cells; there are 2/);
    bad({ columns: [{ name: "a", type: "date" }], rows: [["x"]] }, /isn't a column type/);
    bad({ columns: [{ name: "a", calculate: "median" }], rows: [["x"]] }, /isn't a calculation/);
    bad({ columns: [{ name: "a", colors: { x: "puce" } }], rows: [["x"]] }, /badge colour/);
    bad({ columns: ["a"], rows: [["x"]], highlight: [2] }, /rows are 1 to 1/);
    bad({ columns: ["a", "b"], rows: [["x", "y"]], footer: ["Rule"] }, /footer needs 2 cells/);
    bad({ columns: ["a"], rows: [["x"], ["y"]], totalRows: 1 }, /less than the 2 rows/);
    bad({ columns: Array(13).fill("a"), rows: [Array(13).fill("x")] }, /at most 12 columns/);
    bad({ columns: ["a"], rows: Array(101).fill(["x"]) }, /at most 100 rows/);
  });
});

describe("calculate", () => {
  const of = (how, cells) => calculate({ calculate: how }, cells);
  it("counts, adds up and averages what a column holds", () => {
    expect(calculate({}, [1, 2])).toBeNull();
    expect(of("count", ["a", "", null, "b"])).toEqual({ label: "COUNT", value: "2" });
    expect(of("unique", ["a", "b", "a"]).value).toBe("2");
    expect(of("sum", [1200, "1,300.5", "n/a"]).value).toBe("2,500.5");
    expect(of("average", [1, 2, 2]).value).toBe("1.67");
    expect(of("min", ["3%", "12%"]).value).toBe("3");
    expect(of("max", [3, 12]).value).toBe("12");
    expect(of("checked", [true, false, "yes"]).value).toBe("2 of 3");
    // nothing to work from
    expect(of("average", ["a"]).value).toBe("");
  });
});

describe("renderTable", () => {
  it("draws every heading and cell as one picture, sized by its content", () => {
    const { svg, width, height } = draw(accounts);
    expect(svg).toMatch(/^<svg xmlns="http:\/\/www.w3.org\/2000\/svg" width="/);
    for (const words of ["Account", "Signs in with", "u-104", "maya@home.example", "1,204"]) {
      expect(svg).toContain(`>${words}</text>`);
    }
    // the widest cell of each column, plus padding on both sides
    expect(width).toBe(5 * 32 + 70 + 210 + (160 + 22) + 60 + 50);
    expect(height).toBe(4 * (26 + 22));
    // a header band, and no caption, results or footer
    expect(svg).toContain('fill="#a5d8ff"');
    expect(svg).not.toContain("#f8f9fa");
  });

  it("gives the same badge the same colour, and words that mean something their colour", () => {
    const { svg } = draw({
      columns: [{ name: "Result", type: "badge" }],
      rows: [["denied"], ["ok"], ["retry"], ["retry"], ["queued"], ["Medium"]],
    });
    const fills = [...svg.matchAll(/rx="12.35" fill="(#\w+)"/g)].map((match) => match[1]);
    expect(fills).toEqual(["#ffe3e3", "#d3f9d8", "#d0ebff", "#d0ebff", "#e5dbff", "#fff3bf"]);
    const chosen = draw({
      columns: [{ name: "Risk", type: "badge", colors: { High: "red" } }],
      rows: [["high"]],
    });
    expect(chosen.svg).toContain('fill="#ffe3e3"');
  });

  it("draws a tick for true and an empty box for false", () => {
    const { svg } = draw({ columns: ["Member"], rows: [[true], [false]] });
    expect(svg.match(/<path /g)).toHaveLength(1);
    expect(svg.match(/rx="3.6"/g)).toHaveLength(2);
  });

  it("wraps long text, and makes the row as tall as its longest cell", () => {
    const long = "one two three four five six seven eight nine ten eleven twelve";
    const short = draw({ columns: ["a", "b"], rows: [["x", "y"]] });
    const tall = draw({ columns: ["a", "b"], rows: [[long, "y"]] });
    // 16 em of text at 20px is 320px: 62 characters at 10px each make three lines
    expect(tall.svg).toContain(">one two three four five six</text>");
    expect(tall.svg).toContain(">twelve</text>");
    expect(tall.height).toBe(short.height + 2 * 26);
  });

  it("marks rows, numbers them, and adds results, a footer, a caption and a note", () => {
    const plain = draw({ columns: ["a"], rows: [["x"], ["y"]] });
    const full = draw({
      title: "get_recent_activity",
      columns: [{ name: "a", calculate: "count" }],
      rows: [["x"], ["y"]],
      highlight: [2],
      footer: ["Rule"],
      index: true,
      totalRows: 41,
      note: "oldest first",
    });
    expect(full.svg.match(/fill="#fff3bf"/g)).toHaveLength(1);
    for (const words of ["get_recent_activity", "2 of 41 rows", "COUNT", "Rule", "oldest first"]) {
      expect(full.svg).toContain(`>${words}</text>`);
    }
    // the row numbers
    expect(full.svg).toContain(">1</text>");
    expect(full.height).toBeGreaterThan(plain.height + 100);
    expect(full.width).toBeGreaterThan(plain.width);
  });

  it("escapes what a cell holds, and carries the fonts it is given", () => {
    const table = normalizeTable({ columns: ["a"], rows: [['<b> & "c"']] });
    const { svg } = renderTable(table, { measure, fontCss: "@font-face{font-family:Excalifont}" });
    expect(svg).toContain("&lt;b&gt; &amp; &quot;c&quot;");
    expect(svg).toContain("<style><![CDATA[@font-face{font-family:Excalifont}]]></style>");
    expect(renderTable(table, { measure }).svg).not.toContain("<style>");
  });

  it("scales with the font size", () => {
    const table = { columns: ["a"], rows: [["x"]] };
    expect(draw({ ...table, fontSize: 40 }).height).toBe(draw(table).height * 2);
  });
});

describe("tableText", () => {
  it("holds every character the picture shows", () => {
    const text = tableText(
      normalizeTable({ title: "Tq", columns: ["Hw"], rows: [[true], [1204]], footer: ["Fz"] }),
    );
    for (const part of ["Tq", "Hw", "Yes", "1,204", "Fz", "COUNT"]) expect(text).toContain(part);
  });
});

describe("a page of a longer list", () => {
  const page = { columns: ["a"], rows: [["x"], ["y"]], totalRows: 40, firstRow: 11, index: true };

  it("says which rows it shows and numbers them from where it starts", () => {
    const { svg } = draw(page);
    expect(svg).toContain("rows 11\u201312 of 40");
    expect(svg).toContain(">11<");
    expect(svg).toContain(">12<");
    expect(svg).not.toContain(">1<");
  });

  it("the first page says so too, and rows picked from a list say how many they are", () => {
    expect(draw({ ...page, firstRow: 1 }).svg).toContain("rows 1\u20132 of 40");
    const picked = { ...page, firstRow: undefined };
    expect(draw(picked).svg).toContain("2 of 40 rows");
  });

  it("refuses a start that isn't a row of the list", () => {
    expect(() => normalizeTable({ ...page, firstRow: 0 })).toThrow(/whole number from 1/);
    expect(() => normalizeTable({ ...page, firstRow: 40 })).toThrow(/run past totalRows \(40\)/);
  });

  it("drops the start when the rows are the whole list", () => {
    expect(normalizeTable({ columns: ["a"], rows: [["x"]], firstRow: 5 })).not.toHaveProperty(
      "firstRow",
    );
  });
});
