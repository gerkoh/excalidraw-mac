const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { pageOfFile } = require("../shared/tableRows.mjs");

// insert_table's file, read here in the bridge like insert_image's (see imageFile.cjs): the
// bridge sees the files the agent sees. The rows asked for are picked here too, so the app
// is sent one page of them as a table: never the file, and never its path.
//
// An assistant asks for a file a page at a time. What was read is kept until the file changes
// or has not been asked for in a while, so the second page of a large file takes a moment and
// not the half second the first did.

// The largest file read: the same as the table editor takes from the user.
const MAX_TABLE_FILE_BYTES = 10 * 1024 * 1024;

const megabytes = (bytes) => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

// { text, name } for the file of rows at filePath, or an error the agent can act on.
const readTableFile = (filePath, { home = os.homedir(), cwd = process.cwd(), fsApi = fs } = {}) => {
  if (typeof filePath !== "string" || filePath === "") throw new Error("file.path is needed.");
  const expanded = filePath.startsWith("~/") ? path.join(home, filePath.slice(2)) : filePath;
  const resolved = path.resolve(cwd, expanded);
  let stat;
  try {
    stat = fsApi.statSync(resolved);
  } catch {
    throw new Error(`No file at ${resolved}.`);
  }
  if (!stat.isFile()) throw new Error(`${resolved} is not a file.`);
  if (stat.size > MAX_TABLE_FILE_BYTES) {
    throw new Error(
      `${resolved} is ${megabytes(stat.size)}; the most a file of rows can be is ` +
        `${megabytes(MAX_TABLE_FILE_BYTES)}. Cut it down first (head, jq, a query) and give that.`,
    );
  }
  let text;
  try {
    text = fsApi.readFileSync(resolved, "utf8");
  } catch (err) {
    throw new Error(`Cannot read ${resolved}: ${err.message}`, { cause: err });
  }
  return { text, name: path.basename(resolved) };
};

// How long what was read from a file is kept after it was last asked for. A large file takes
// a hundred megabytes or more as rows, which the bridge should not hold on to for a session.
const KEEP_MS = 60 * 1000;

const makeTablePager = ({
  home = os.homedir(),
  cwd = process.cwd(),
  fsApi = fs,
  keepMs = KEEP_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
} = {}) => {
  let held = null; // { key, memo }
  let timer = null;
  const forget = () => {
    held = null;
    timer = null;
  };
  // One page of the file at `file.path` as a table, with what to tell the assistant about
  // the rest: { table, file }.
  const page = ({ path: filePath, ...asked } = {}, table = {}) => {
    if (typeof filePath !== "string" || filePath === "") throw new Error("file.path is needed.");
    const expanded = filePath.startsWith("~/") ? path.join(home, filePath.slice(2)) : filePath;
    const resolved = path.resolve(cwd, expanded);
    let stat;
    try {
      stat = fsApi.statSync(resolved);
    } catch {
      throw new Error(`No file at ${resolved}.`);
    }
    // the same file, unchanged: its size and when it was last written say so
    const key = `${resolved}\n${stat.size}\n${stat.mtimeMs}`;
    if (held?.key !== key) held = { key, memo: new Map() };
    clearTimer(timer);
    timer = setTimer(forget, keepMs);
    timer?.unref?.();
    const name = path.basename(resolved);
    try {
      return pageOfFile(
        { ...asked, name, text: () => readTableFile(filePath, { home, cwd, fsApi }).text },
        table,
        held.memo,
      );
    } catch (err) {
      // a file that couldn't be read is not kept: the next try reads it again
      if (held.memo.size === 0) forget();
      throw err;
    }
  };
  return { page, forget, holding: () => held !== null };
};

const pager = makeTablePager();

// What insert_table is sent in place of `file`: the page as columns and rows, and `fileInfo`
// for the reply. Rows given directly pass through untouched.
const prepareTable = ({ file, ...rest }, page = pager.page) => {
  if (file === undefined) return rest;
  if (rest.rows !== undefined) {
    throw new Error("Give `rows` or `file`, not both: the rows come from the file.");
  }
  if (rest.totalRows !== undefined || rest.firstRow !== undefined) {
    throw new Error("With `file`, the count of rows comes from the file: leave totalRows out.");
  }
  const { columns, title, ...others } = rest;
  const paged = page(file, { columns, title });
  return { ...others, ...paged.table, fileInfo: paged.file };
};

module.exports = { MAX_TABLE_FILE_BYTES, makeTablePager, prepareTable, readTableFile };
