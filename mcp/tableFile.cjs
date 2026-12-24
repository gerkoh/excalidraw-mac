const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// insert_table's file, read here in the bridge like insert_image's (see imageFile.cjs): the
// bridge sees the files the agent sees. The app is sent the text and the file's name, picks
// the rows asked for and never learns the path.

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

module.exports = { MAX_TABLE_FILE_BYTES, readTableFile };
