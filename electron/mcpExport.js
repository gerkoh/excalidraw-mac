const { Buffer } = require("buffer");
const path = require("path");
const { isAllowedPath } = require("./fileService");

// Where export_image writes, and the writing itself. An image is named after its drawing
// (plan.excalidraw -> plan.png), or a plain file name Claude gives; Claude never picks a folder.
// The folder is config.json `exportDir`, else `defaultOpenDir`, else the drawing's own folder.

const EXPORT_FORMATS = ["png", "svg"];
// how many -1, -2, ... names to try before giving up on a shared export folder
const MAX_SUFFIX = 999;
// remembered export -> drawing pairs (see writeExport); oldest are forgotten past this
const MAX_EXPORT_SOURCES = 500;

const exportBaseName = (drawingPath, fileName) => {
  if (!drawingPath || !path.isAbsolute(drawingPath) || !isAllowedPath(drawingPath)) {
    throw new Error("Save this drawing first (⌘S): images are named after its .excalidraw file.");
  }
  if (fileName === undefined || fileName === null || fileName === "") {
    return path.basename(drawingPath, ".excalidraw");
  }
  if (
    typeof fileName !== "string" ||
    fileName !== path.basename(fileName) ||
    fileName.startsWith(".") ||
    fileName.includes("\0")
  ) {
    throw new Error("fileName must be a plain file name, without folders.");
  }
  return fileName.replace(/\.(png|svg)$/i, "");
};

const checkFormat = (format) => {
  if (!EXPORT_FORMATS.includes(format)) throw new Error(`Cannot export as "${format}".`);
};

// The image's path next to its drawing (the behaviour without an export folder).
const exportPathFor = (drawingPath, format, fileName) => {
  checkFormat(format);
  const base = exportBaseName(drawingPath, fileName);
  return path.join(path.dirname(drawingPath), `${base}.${format}`);
};

// "~" and "~/x" -> the home folder, like a shell. Null for anything that isn't a usable folder.
const expandHome = (dir, homeDir) => {
  if (typeof dir !== "string" || dir.trim() === "") return null;
  const trimmed = dir.trim();
  if (trimmed === "~") return homeDir;
  if (trimmed.startsWith("~/")) return path.join(homeDir, trimmed.slice(2));
  return trimmed;
};

// The folder export_image writes to, from config.json: `exportDir`, else `defaultOpenDir`.
// Null means "next to the drawing". A relative or malformed setting is skipped with a warning.
const resolveExportFolder = (config, homeDir, warn = console.warn) => {
  for (const key of ["exportDir", "defaultOpenDir"]) {
    const raw = config?.[key];
    if (raw === undefined || raw === null || raw === "") continue;
    const folder = expandHome(raw, homeDir);
    if (folder && path.isAbsolute(folder)) return path.normalize(folder);
    warn(`[main] config ${key} must be an absolute folder (or start with ~/); ignoring it`);
  }
  return null;
};

// In a shared export folder a name may already be taken by another drawing's image. The first
// of base.png, base-1.png, base-2.png, ... that is free, or that this same drawing wrote before
// (re-export overwrites), is used. `sourceOf(target)` is the drawing that last wrote there.
const pickExportTarget = async ({ folder, base, format, drawingPath, exists, sourceOf }) => {
  for (let n = 0; n <= MAX_SUFFIX; n += 1) {
    const target = path.join(folder, `${n === 0 ? base : `${base}-${n}`}.${format}`);
    if (!(await exists(target)) || sourceOf(target) === drawingPath) return target;
  }
  throw new Error(`Too many images named "${base}" in ${folder}.`);
};

// Forgets the oldest pairs once there are too many (objects keep insertion order).
const rememberExportSource = (sources, target, drawingPath) => {
  const next = { ...(sources && typeof sources === "object" ? sources : {}) };
  delete next[target];
  next[target] = drawingPath;
  const keys = Object.keys(next);
  for (const key of keys.slice(0, Math.max(0, keys.length - MAX_EXPORT_SOURCES))) delete next[key];
  return next;
};

// deps: writeFileAtomic; and, for an export folder: exportFolder (from resolveExportFolder),
// mkdir(folder), exists(path), getSources() / setSources(map) for the export -> drawing pairs.
// If the export folder can't be created or written, the image goes next to the drawing instead.
const writeExport = async ({ drawingPath, format, data, fileName }, deps) => {
  const { writeFileAtomic, exportFolder = null, warn = console.warn } = deps;
  const besideDrawing = exportPathFor(drawingPath, format, fileName);
  if (typeof data !== "string" || data === "") throw new Error("Nothing was exported.");
  const content = format === "png" ? Buffer.from(data, "base64") : data;
  const result = (target) => ({ path: target, format, bytes: Buffer.byteLength(content) });

  // the drawing's own folder keeps the old rule: its image is simply replaced
  if (exportFolder && path.resolve(exportFolder) !== path.dirname(path.resolve(drawingPath))) {
    try {
      await deps.mkdir(exportFolder);
      const sources = deps.getSources() ?? {};
      const target = await pickExportTarget({
        folder: exportFolder,
        base: exportBaseName(drawingPath, fileName),
        format,
        drawingPath,
        exists: deps.exists,
        sourceOf: (candidate) => sources[candidate],
      });
      await writeFileAtomic(target, content);
      deps.setSources(rememberExportSource(sources, target, drawingPath));
      return result(target);
    } catch (err) {
      warn(
        `[main] Couldn't export into ${exportFolder} (${err.message}); writing next to the drawing`,
      );
    }
  }

  await writeFileAtomic(besideDrawing, content);
  return result(besideDrawing);
};

module.exports = {
  EXPORT_FORMATS,
  exportPathFor,
  expandHome,
  resolveExportFolder,
  pickExportTarget,
  rememberExportSource,
  writeExport,
};
