const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

// insert_image's file, read here in the bridge and not in the app: the bridge runs as the
// agent's own process, so it sees the files the agent sees and reads them with the agent's
// access. The app is sent the bytes and never learns the path.

// The largest file read. The app shrinks an image to 1440 px before keeping it, so this is a
// limit on what crosses the socket (see MAX_REQUEST_BYTES in electron/mcpBridge.js), not on
// what ends up in the drawing.
const MAX_IMAGE_FILE_BYTES = 16 * 1024 * 1024;

const startsWith = (bytes, signature, at = 0) =>
  signature.every((byte, index) => bytes[at + index] === byte);

// What the file is, from its first bytes: its name says nothing reliable.
const sniffImageType = (bytes) => {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return "image/png";
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return "image/gif";
  // "RIFF"....."WEBP"
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8))
    return "image/webp";
  return null;
};

const megabytes = (bytes) => `${Math.round((bytes / 1024 / 1024) * 10) / 10} MB`;

// { data: base64, mimeType } for the image at filePath, or an error the agent can act on.
const readImageFile = (filePath, { home = os.homedir(), cwd = process.cwd(), fsApi = fs } = {}) => {
  if (typeof filePath !== "string" || filePath === "") throw new Error("path is needed.");
  const expanded = filePath.startsWith("~/") ? path.join(home, filePath.slice(2)) : filePath;
  const resolved = path.resolve(cwd, expanded);
  let stat;
  try {
    stat = fsApi.statSync(resolved);
  } catch {
    throw new Error(`No file at ${resolved}.`);
  }
  if (!stat.isFile()) throw new Error(`${resolved} is not a file.`);
  if (stat.size > MAX_IMAGE_FILE_BYTES) {
    throw new Error(
      `${resolved} is ${megabytes(stat.size)}; the most an image can be is ` +
        `${megabytes(MAX_IMAGE_FILE_BYTES)}. Save a smaller copy and insert that.`,
    );
  }
  let bytes;
  try {
    bytes = fsApi.readFileSync(resolved);
  } catch (err) {
    throw new Error(`Cannot read ${resolved}: ${err.message}`, { cause: err });
  }
  const mimeType = sniffImageType(bytes);
  if (!mimeType) throw new Error(`${resolved} is not a PNG, JPEG, GIF or WebP image.`);
  return { data: bytes.toString("base64"), mimeType };
};

module.exports = { MAX_IMAGE_FILE_BYTES, readImageFile, sniffImageType };
