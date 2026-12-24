import { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS } from "../../../shared/tableLimits.mjs";

// A table of records drawn as one SVG picture, in the drawing's own fonts: typed columns (text,
// code, number, badge, check), highlighted rows, a row of calculations and a free footer row.
// The picture keeps the table it was drawn from (customData.table), so it can be read back and
// drawn again. On a dark canvas Excalidraw turns SVG pictures dark, as it does text, so the
// colours here are the light ones.

// The kinds of table. "general" is the one there is: any records, in columns of the types
// below. A kind made for one job (a database schema, say) is added here, draws with the same
// parts and is edited in the same grid, and keeps what is its own under its own name.
export const TABLE_KINDS = { general: { label: "General Table" } };
export const DEFAULT_TABLE_KIND = "general";

export { MAX_TABLE_COLUMNS, MAX_TABLE_ROWS };
export const COLUMN_TYPES = ["text", "code", "number", "badge", "check"];
export const CALCULATIONS = ["count", "unique", "sum", "average", "min", "max", "checked"];
const ALIGNMENTS = ["left", "center", "right"];
const DEFAULT_FONT_SIZE = 20;

const TEXT_FONT = "Excalifont";
const CODE_FONT = "Comic Shanns";
const FALLBACK = "'Segoe UI Emoji', sans-serif";

const INK = "#1e1e1e";
const MUTED = "#495057";
const FAINT = "#868e96";
const RULE = "#ced4da";
const HEADER = "#a5d8ff";
const HEADER_RULE = "#74b8ea";
const HIGHLIGHT = "#fff3bf";
const FOOT = "#f8f9fa";

// A badge's fill, outline and text.
const BADGE_COLORS = {
  green: ["#d3f9d8", "#2f9e44", "#2b8a3e"],
  red: ["#ffe3e3", "#e03131", "#c92a2a"],
  yellow: ["#fff3bf", "#f08c00", "#e67700"],
  gray: ["#f1f3f5", "#868e96", "#495057"],
  blue: ["#d0ebff", "#1c7ed6", "#1864ab"],
  violet: ["#e5dbff", "#7048e8", "#5f3dc4"],
  orange: ["#ffe8cc", "#e8590c", "#d9480f"],
  teal: ["#c3fae8", "#0ca678", "#087f5b"],
  pink: ["#ffdeeb", "#d6336c", "#a61e4d"],
};
export const BADGE_COLOR_NAMES = Object.keys(BADGE_COLORS);
// What a value usually means. Anything else gets the next colour not yet used in its column.
const MEANINGS = {
  green: ["yes", "ok", "true", "pass", "passed", "done", "success", "active", "on track"],
  red: ["no", "denied", "false", "fail", "failed", "error", "blocked", "at risk"],
  yellow: ["medium", "warn", "warning", "watch", "pending", "partial", "maybe"],
  gray: ["low", "none", "unknown", "n/a", "skipped", "-", "\u2014"],
};
const MEANT = new Map(
  Object.entries(MEANINGS).flatMap(([color, words]) => words.map((word) => [word, color])),
);
const OTHER_COLORS = ["blue", "violet", "orange", "teal", "pink"];

const isEmpty = (cell) => cell === null || cell === undefined || cell === "";

const groupDigits = (value) =>
  value.toLocaleString("en-US", { maximumFractionDigits: 6, useGrouping: true });

// A cell as the words shown for it.
const cellText = (cell) => {
  if (isEmpty(cell)) return "";
  if (typeof cell === "number") return groupDigits(cell);
  if (typeof cell === "boolean") return cell ? "Yes" : "No";
  return String(cell);
};

const toNumber = (cell) => {
  if (typeof cell === "number") return Number.isFinite(cell) ? cell : null;
  if (typeof cell !== "string") return null;
  const number = Number(cell.replace(/[,\s%$\u20ac\u00a3]/g, ""));
  return cell.trim() !== "" && Number.isFinite(number) ? number : null;
};

export const isChecked = (cell) =>
  cell === true || (typeof cell === "string" && MEANINGS.green.includes(cell.toLowerCase()));

// What a column holds when an assistant doesn't say: ticks, numbers, or else words.
const inferType = (cells) => {
  const given = cells.filter((cell) => !isEmpty(cell));
  if (given.length && given.every((cell) => typeof cell === "boolean")) return "check";
  if (given.length && given.every((cell) => typeof cell === "number")) return "number";
  return "text";
};

// Checks a table and fills in what was left out: the form kept on the picture.
export const normalizeTable = (table = {}) => {
  const { columns, rows } = table;
  if (!Array.isArray(columns) || columns.length === 0) throw new Error("A table needs columns.");
  if (columns.length > MAX_TABLE_COLUMNS) {
    throw new Error(
      `A table has at most ${MAX_TABLE_COLUMNS} columns; this has ${columns.length}.`,
    );
  }
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("A table needs rows.");
  if (rows.length > MAX_TABLE_ROWS) {
    throw new Error(
      `A table shows at most ${MAX_TABLE_ROWS} rows; this has ${rows.length}. Give the rows ` +
        "that matter and the full count as totalRows.",
    );
  }
  rows.forEach((row, index) => {
    if (!Array.isArray(row) || row.length !== columns.length) {
      throw new Error(
        `Row ${index + 1} has ${Array.isArray(row) ? row.length : 0} cells; there are ` +
          `${columns.length} columns.`,
      );
    }
  });
  const named = columns.map((column, index) => {
    const given = typeof column === "string" ? { name: column } : (column ?? {});
    const { name = "", type, align, colors, calculate } = given;
    if (type !== undefined && !COLUMN_TYPES.includes(type)) {
      throw new Error(`"${type}" isn't a column type. Use one of: ${COLUMN_TYPES.join(", ")}.`);
    }
    if (align !== undefined && !ALIGNMENTS.includes(align)) {
      throw new Error(`"${align}" isn't an alignment. Use left, center or right.`);
    }
    if (calculate !== undefined && !CALCULATIONS.includes(calculate)) {
      throw new Error(
        `"${calculate}" isn't a calculation. Use one of: ${CALCULATIONS.join(", ")}.`,
      );
    }
    for (const color of Object.values(colors ?? {})) {
      if (!BADGE_COLORS[color]) {
        throw new Error(
          `"${color}" isn't a badge colour. Use one of: ${BADGE_COLOR_NAMES.join(", ")}.`,
        );
      }
    }
    return {
      name: String(name),
      type: type ?? inferType(rows.map((row) => row[index])),
      ...(align && { align }),
      ...(colors && Object.keys(colors).length && { colors }),
      ...(calculate && { calculate }),
    };
  });
  const {
    kind = DEFAULT_TABLE_KIND,
    highlight,
    footer,
    title,
    note,
    totalRows,
    firstRow,
    index,
    fontSize,
  } = table;
  if (!TABLE_KINDS[kind]) {
    throw new Error(
      `"${kind}" isn't a kind of table. Use one of: ${Object.keys(TABLE_KINDS).join(", ")}.`,
    );
  }
  for (const row of highlight ?? []) {
    if (!Number.isInteger(row) || row < 1 || row > rows.length) {
      throw new Error(`Can't highlight row ${row}: the rows are 1 to ${rows.length}.`);
    }
  }
  if (footer !== undefined && (!Array.isArray(footer) || footer.length !== columns.length)) {
    throw new Error(`The footer needs ${columns.length} cells, one per column ("" for none).`);
  }
  if (totalRows !== undefined && totalRows < rows.length) {
    throw new Error(`totalRows (${totalRows}) is less than the ${rows.length} rows given.`);
  }
  // a page of a longer list: which row of the list its first row is
  const partial = totalRows !== undefined && totalRows > rows.length;
  if (firstRow !== undefined) {
    if (!Number.isInteger(firstRow) || firstRow < 1) {
      throw new Error(`firstRow (${firstRow}) must be a whole number from 1.`);
    }
    if (partial && firstRow + rows.length - 1 > totalRows) {
      throw new Error(
        `Rows ${firstRow} to ${firstRow + rows.length - 1} run past totalRows (${totalRows}).`,
      );
    }
  }
  return {
    kind,
    ...(title && { title: String(title) }),
    columns: named,
    rows,
    ...(highlight?.length && { highlight: [...new Set(highlight)].sort((a, b) => a - b) }),
    ...(footer?.some((cell) => !isEmpty(cell)) && { footer: footer.map(cellText) }),
    ...(note && { note: String(note) }),
    ...(partial && { totalRows }),
    ...(partial && firstRow >= 1 && { firstRow }),
    ...(index && { index: true }),
    ...(fontSize !== undefined && fontSize !== DEFAULT_FONT_SIZE && { fontSize }),
  };
};

// Every character the picture shows, so the fonts embedded in it hold exactly those.
export const tableText = (table) =>
  [
    table.title ?? "",
    table.note ?? "",
    ...table.columns.map((column) => column.name),
    ...table.rows.flat().map(cellText),
    ...(table.footer ?? []),
    // row numbers, counts and the words a calculation is named by
    "0123456789,.-% of rows columns",
    CALCULATIONS.join("").toUpperCase(),
  ].join("");

// The value under a column: { label, value } or null when the column asks for none.
export const calculate = (column, cells) => {
  if (!column.calculate) return null;
  const given = cells.filter((cell) => !isEmpty(cell));
  const numbers = given.map(toNumber).filter((number) => number !== null);
  const value = {
    count: () => groupDigits(given.length),
    unique: () => groupDigits(new Set(given.map(cellText)).size),
    sum: () => groupDigits(numbers.reduce((total, number) => total + number, 0)),
    average: () =>
      numbers.length
        ? groupDigits(
            Math.round((numbers.reduce((total, n) => total + n, 0) / numbers.length) * 100) / 100,
          )
        : "",
    min: () => (numbers.length ? groupDigits(Math.min(...numbers)) : ""),
    max: () => (numbers.length ? groupDigits(Math.max(...numbers)) : ""),
    checked: () => `${cells.filter(isChecked).length} of ${cells.length}`,
  }[column.calculate]();
  return { label: column.calculate.toUpperCase(), value };
};

// The colour of each badge in a column, by its words.
const badgeColors = (column, cells) => {
  const colors = new Map();
  const override = new Map(
    Object.entries(column.colors ?? {}).map(([value, color]) => [value.toLowerCase(), color]),
  );
  let next = 0;
  for (const cell of cells) {
    const key = cellText(cell).toLowerCase();
    if (key === "" || colors.has(key)) continue;
    const color = override.get(key) ?? MEANT.get(key);
    colors.set(key, color ?? OTHER_COLORS[next++ % OTHER_COLORS.length]);
  }
  return colors;
};

let canvasContext = null;
const measureWithCanvas = (text, font) => {
  canvasContext ??= document.createElement("canvas").getContext("2d");
  canvasContext.font = font;
  return canvasContext.measureText(text).width;
};

// Words broken into lines no wider than maxWidth; a word longer than a line keeps its own.
const wrap = (text, maxWidth, width) => {
  const lines = [];
  for (const paragraph of text.split("\n")) {
    let line = "";
    for (const word of paragraph.split(/\s+/).filter(Boolean)) {
      const longer = line ? `${line} ${word}` : word;
      if (line && width(longer) > maxWidth) {
        lines.push(line);
        line = word;
      } else {
        line = longer;
      }
    }
    lines.push(line);
  }
  return lines;
};

const escapeXml = (text) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const round = (value) => Math.round(value * 100) / 100;

// Renders a table (as normalizeTable returns it) to an SVG string sized in pixels.
// fontCss: @font-face rules for the two fonts, embedded so the picture has them wherever it
// is shown; measure(text, cssFont) is the browser's own unless a test gives one.
export const renderTable = (table, { fontCss = "", measure = measureWithCanvas } = {}) => {
  const size = table.fontSize ?? DEFAULT_FONT_SIZE;
  const fonts = {
    text: { family: TEXT_FONT, size },
    code: { family: CODE_FONT, size: round(size * 0.88) },
    small: { family: CODE_FONT, size: round(size * 0.75) },
    badge: { family: TEXT_FONT, size: round(size * 0.85) },
  };
  const widthOf = (text, font) => measure(text, `${font.size}px "${font.family}"`);
  const padX = round(size * 0.8);
  const padY = round(size * 0.55);
  const lineHeight = round(size * 1.3);
  const maxText = size * 16;
  const badgePad = round(size * 0.55);
  const box = round(size * 0.9);
  const stroke = Math.max(1.5, round(size / 10));

  // --- what each cell holds, and how wide it is ---
  const columns = table.columns.map((column, at) => {
    const cells = table.rows.map((row) => row[at]);
    const colors = column.type === "badge" ? badgeColors(column, cells) : null;
    const blocks = cells.map((cell) => {
      const text = cellText(cell);
      if (column.type === "check") return { kind: "check", checked: isChecked(cell), width: box };
      if (text === "") return { kind: "empty", width: 0, lines: [] };
      if (column.type === "badge") {
        return {
          kind: "badge",
          text,
          color: colors.get(text.toLowerCase()),
          width: widthOf(text, fonts.badge) + badgePad * 2,
        };
      }
      const font = column.type === "text" ? fonts.text : fonts.code;
      const lines =
        column.type === "text"
          ? wrap(text, maxText, (words) => widthOf(words, font))
          : text.split("\n");
      return {
        kind: "text",
        font,
        lines,
        width: Math.max(...lines.map((line) => widthOf(line, font))),
      };
    });
    const footLines = table.footer?.[at]
      ? wrap(table.footer[at], maxText, (words) => widthOf(words, fonts.text))
      : [];
    const result = calculate(column, cells);
    const resultWidth = result
      ? widthOf(result.label, fonts.small) +
        (result.value ? size * 0.4 + widthOf(result.value, fonts.code) : 0)
      : 0;
    const content = Math.max(
      widthOf(column.name, fonts.text),
      ...blocks.map((block) => block.width),
      ...footLines.map((line) => widthOf(line, fonts.text)),
      resultWidth,
    );
    const align = column.align ?? { number: "right", check: "center" }[column.type] ?? "left";
    return { ...column, align, blocks, footLines, result, width: round(content + padX * 2) };
  });

  // a page past the first counts its rows from where it starts in the list
  const before = (table.firstRow ?? 1) - 1;
  const indexWidth = table.index
    ? round(widthOf(String(before + table.rows.length), fonts.small) + padX * 1.4)
    : 0;
  let summary = "";
  if (table.totalRows !== undefined) {
    // a page says which rows it is; rows picked out of a longer list say how many they are
    summary =
      table.firstRow !== undefined
        ? `rows ${groupDigits(before + 1)}\u2013${groupDigits(before + table.rows.length)} of ${groupDigits(table.totalRows)}`
        : `${groupDigits(table.rows.length)} of ${groupDigits(table.totalRows)} rows`;
  }
  const barHeight = round(lineHeight + padY * 1.6);
  const hasBar = Boolean(table.title || summary);
  const barWidth = hasBar
    ? widthOf(table.title ?? "", fonts.code) +
      (summary ? widthOf(summary, fonts.small) + size * 2 : 0) +
      padX * 2
    : 0;
  const noteWidth = table.note ? widthOf(table.note, fonts.small) + padX * 2 : 0;
  // a short table under a long title or note: the last column takes up the slack
  const natural = indexWidth + columns.reduce((total, column) => total + column.width, 0);
  const width = round(Math.max(natural, barWidth, noteWidth));
  columns.at(-1).width = round(columns.at(-1).width + width - natural);

  const rowHeights = table.rows.map((_, row) =>
    round(
      Math.max(1, ...columns.map((column) => column.blocks[row].lines?.length ?? 1)) * lineHeight +
        padY * 2,
    ),
  );
  const headerHeight = round(lineHeight + padY * 2);
  const hasResults = columns.some((column) => column.result);
  const resultHeight = hasResults ? round(lineHeight + padY * 1.4) : 0;
  const footHeight = table.footer
    ? round(
        Math.max(1, ...columns.map((column) => column.footLines.length)) * lineHeight + padY * 2,
      )
    : 0;
  const noteHeight = table.note ? round(lineHeight + padY * 1.2) : 0;

  // --- drawing, top to bottom ---
  const out = [];
  const text = (words, x, y, font, { fill = INK, anchor = "start" } = {}) =>
    out.push(
      `<text x="${round(x)}" y="${round(y)}" font-family="${font.family}, ${FALLBACK}" ` +
        `font-size="${font.size}" fill="${fill}" text-anchor="${anchor}" ` +
        `dominant-baseline="central">${escapeXml(words)}</text>`,
    );
  const fillRect = (x, y, w, h, fill) =>
    out.push(
      `<rect x="${round(x)}" y="${round(y)}" width="${round(w)}" height="${round(h)}" fill="${fill}"/>`,
    );
  const rule = (x1, y1, x2, y2, color, thick = 1) =>
    out.push(
      `<line x1="${round(x1)}" y1="${round(y1)}" x2="${round(x2)}" y2="${round(y2)}" ` +
        `stroke="${color}" stroke-width="${thick}"/>`,
    );
  // where a block of the given width starts in a column, by the column's alignment
  const startX = (column, left, blockWidth) =>
    ({
      left: left + padX,
      center: left + (column.width - blockWidth) / 2,
      right: left + column.width - padX - blockWidth,
    })[column.align];
  const anchorOf = { left: "start", center: "middle", right: "end" };
  const anchorX = (column, left) =>
    ({ left: left + padX, center: left + column.width / 2, right: left + column.width - padX })[
      column.align
    ];
  const lefts = [];
  columns.reduce((left, column) => {
    lefts.push(left);
    return left + column.width;
  }, indexWidth);

  let y = 0;
  if (hasBar) {
    if (table.title) text(table.title, padX, y + barHeight / 2, fonts.code);
    if (summary) {
      text(summary, width - padX, y + barHeight / 2, fonts.small, { fill: MUTED, anchor: "end" });
    }
    y += barHeight;
    rule(0, y, width, y, INK, stroke);
  }
  const gridTop = y;

  fillRect(0, y, width, headerHeight, HEADER);
  columns.forEach((column, at) => {
    text(column.name, anchorX(column, lefts[at]), y + headerHeight / 2, fonts.text, {
      anchor: anchorOf[column.align],
    });
  });
  y += headerHeight;
  const bodyTop = y;

  table.rows.forEach((_, row) => {
    const height = rowHeights[row];
    if (table.highlight?.includes(row + 1)) fillRect(0, y, width, height, HIGHLIGHT);
    if (table.index) {
      text(String(before + row + 1), indexWidth - padX * 0.7, y + height / 2, fonts.small, {
        fill: FAINT,
        anchor: "end",
      });
    }
    columns.forEach((column, at) => {
      const block = column.blocks[row];
      const left = lefts[at];
      if (block.kind === "check") {
        const x = round(startX(column, left, box));
        const top = round(y + (height - box) / 2);
        out.push(
          `<rect x="${x}" y="${top}" width="${box}" height="${box}" rx="${round(box * 0.2)}" ` +
            `fill="${block.checked ? "#d3f9d8" : "none"}" stroke="${block.checked ? "#2f9e44" : FAINT}" ` +
            `stroke-width="${stroke}"/>`,
        );
        if (block.checked) {
          out.push(
            `<path d="M${round(x + box * 0.22)} ${round(top + box * 0.52)} ` +
              `L${round(x + box * 0.43)} ${round(top + box * 0.73)} ` +
              `L${round(x + box * 0.79)} ${round(top + box * 0.27)}" fill="none" ` +
              `stroke="#2b8a3e" stroke-width="${round(stroke * 1.3)}" stroke-linecap="round" ` +
              `stroke-linejoin="round"/>`,
          );
        }
      } else if (block.kind === "badge") {
        const [fill, outline, ink] = BADGE_COLORS[block.color];
        const badgeHeight = round(lineHeight * 0.95);
        const x = round(startX(column, left, block.width));
        out.push(
          `<rect x="${x}" y="${round(y + (height - badgeHeight) / 2)}" width="${round(block.width)}" ` +
            `height="${badgeHeight}" rx="${round(badgeHeight / 2)}" fill="${fill}" ` +
            `stroke="${outline}" stroke-width="${stroke * 0.75}"/>`,
        );
        text(block.text, x + block.width / 2, y + height / 2, fonts.badge, {
          fill: ink,
          anchor: "middle",
        });
      } else if (block.kind === "text") {
        const top = y + (height - block.lines.length * lineHeight) / 2;
        block.lines.forEach((line, index) => {
          text(line, anchorX(column, left), top + (index + 0.5) * lineHeight, block.font, {
            anchor: anchorOf[column.align],
          });
        });
      }
    });
    y += height;
    if (row < table.rows.length - 1) rule(0, y, width, y, RULE);
  });
  const bodyBottom = y;

  if (hasResults) {
    fillRect(0, y, width, resultHeight, FOOT);
    columns.forEach((column, at) => {
      if (!column.result) return;
      const right = lefts[at] + column.width - padX;
      const { label, value } = column.result;
      text(value, right, y + resultHeight / 2, fonts.code, { anchor: "end" });
      const valueWidth = value ? widthOf(value, fonts.code) + size * 0.4 : 0;
      text(label, right - valueWidth, y + resultHeight / 2, fonts.small, {
        fill: FAINT,
        anchor: "end",
      });
    });
    y += resultHeight;
  }
  if (table.footer) {
    fillRect(0, y, width, footHeight, FOOT);
    columns.forEach((column, at) => {
      const top = y + (footHeight - column.footLines.length * lineHeight) / 2;
      column.footLines.forEach((line, index) => {
        text(line, anchorX(column, lefts[at]), top + (index + 0.5) * lineHeight, fonts.text, {
          // the first cell names the row ("Rule", "Result")
          fill: at === 0 ? INK : MUTED,
          anchor: anchorOf[column.align],
        });
      });
    });
    y += footHeight;
  }
  const gridBottom = y;

  // column rules over everything between the header and the last row of cells
  lefts.forEach((left, at) => {
    if (at === 0 && !table.index) return;
    rule(left, gridTop, left, bodyTop, HEADER_RULE);
    rule(left, bodyTop, left, gridBottom, RULE);
  });
  rule(0, bodyTop, width, bodyTop, INK, stroke);
  if (hasResults || table.footer) rule(0, bodyBottom, width, bodyBottom, INK, stroke);
  if (hasResults && table.footer) {
    rule(0, bodyBottom + resultHeight, width, bodyBottom + resultHeight, RULE);
  }

  if (table.note) {
    rule(0, y, width, y, RULE);
    text(table.note, padX, y + noteHeight / 2, fonts.small, { fill: FAINT });
    y += noteHeight;
  }
  const height = round(y);

  // the frame is drawn half its stroke inside the edge, and the cells are clipped to it
  const radius = round(size * 0.6);
  const inset = stroke / 2;
  const frame =
    `x="${inset}" y="${inset}" width="${round(width - stroke)}" ` +
    `height="${round(height - stroke)}" rx="${radius}"`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" ` +
    `viewBox="0 0 ${width} ${height}">` +
    `<defs>${fontCss ? `<style><![CDATA[${fontCss}]]></style>` : ""}` +
    `<clipPath id="frame"><rect ${frame}/></clipPath></defs>` +
    `<rect ${frame} fill="#ffffff"/>` +
    `<g clip-path="url(#frame)">${out.join("")}</g>` +
    `<rect ${frame} fill="none" stroke="${INK}" stroke-width="${stroke}"/>` +
    `</svg>`;
  return { svg, width, height };
};
