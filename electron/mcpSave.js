const path = require("path");
const { expandHome } = require("./config");

// Where save_as puts an Untitled drawing: config.json `defaultOpenDir`, the folder the save
// dialog opens in. An assistant names the file but never picks the folder, and never overwrites:
// a taken name gets -1, -2, ...

// how many -1, -2, ... names to try before giving up
const MAX_SUFFIX = 999;

// The save folder, or null when defaultOpenDir is unset or not absolute.
const resolveSaveFolder = (config, homeDir) => {
  const raw = config?.defaultOpenDir;
  if (typeof raw !== "string" || raw === "") return null;
  const folder = expandHome(raw, homeDir);
  return folder && path.isAbsolute(folder) ? path.normalize(folder) : null;
};

// "Plan v2" or "plan.excalidraw" -> "Plan v2" / "plan"; anything with folders is refused.
const saveBaseName = (fileName) => {
  if (
    typeof fileName !== "string" ||
    fileName.trim() === "" ||
    fileName !== path.basename(fileName) ||
    fileName.startsWith(".") ||
    fileName.includes("\0")
  ) {
    throw new Error("fileName must be a plain file name, without folders.");
  }
  const base = fileName.replace(/\.excalidraw$/i, "").trim();
  if (base === "") throw new Error("fileName must be a plain file name, without folders.");
  return base;
};

// deps: { folder, mkdir(folder), exists(path) }. Creates the folder if it's missing.
const pickSavePath = async (fileName, { folder, mkdir, exists }) => {
  const base = saveBaseName(fileName);
  if (!folder) {
    throw new Error(
      "No save folder is set: ask the user to set defaultOpenDir in config.json, or to save " +
        "this drawing with ⌘S.",
    );
  }
  await mkdir(folder);
  for (let n = 0; n <= MAX_SUFFIX; n += 1) {
    const target = path.join(folder, `${n === 0 ? base : `${base}-${n}`}.excalidraw`);
    if (!(await exists(target))) return target;
  }
  throw new Error(`Too many drawings named "${base}" in ${folder}.`);
};

module.exports = { resolveSaveFolder, saveBaseName, pickSavePath };
