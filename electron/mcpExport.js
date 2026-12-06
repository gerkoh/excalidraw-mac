const { Buffer } = require("buffer");
const path = require("path");
const { isAllowedPath } = require("./fileService");

// Where export_image writes, and the writing itself. An image goes next to its drawing
// (plan.excalidraw -> plan.png), so Claude never picks a folder; it may only pick a plain
// file name in that folder.

const EXPORT_FORMATS = ["png", "svg"];

const exportPathFor = (drawingPath, format, fileName) => {
  if (!EXPORT_FORMATS.includes(format)) throw new Error(`Cannot export as "${format}".`);
  if (!drawingPath || !path.isAbsolute(drawingPath) || !isAllowedPath(drawingPath)) {
    throw new Error(
      "Save this drawing first (⌘S): images are written next to its .excalidraw file.",
    );
  }
  const folder = path.dirname(drawingPath);
  let base = path.basename(drawingPath, ".excalidraw");
  if (fileName !== undefined && fileName !== null && fileName !== "") {
    if (
      typeof fileName !== "string" ||
      fileName !== path.basename(fileName) ||
      fileName.startsWith(".") ||
      fileName.includes("\0")
    ) {
      throw new Error("fileName must be a plain file name, without folders.");
    }
    base = fileName.replace(/\.(png|svg)$/i, "");
  }
  return path.join(folder, `${base}.${format}`);
};

const writeExport = async ({ drawingPath, format, data, fileName }, { writeFileAtomic }) => {
  const target = exportPathFor(drawingPath, format, fileName);
  if (typeof data !== "string" || data === "") throw new Error("Nothing was exported.");
  const content = format === "png" ? Buffer.from(data, "base64") : data;
  await writeFileAtomic(target, content);
  return { path: target, format, bytes: Buffer.byteLength(content) };
};

module.exports = { EXPORT_FORMATS, exportPathFor, writeExport };
