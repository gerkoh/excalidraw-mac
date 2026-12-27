const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { isVideoName, sniffVideo } = require("../shared/videoLink.mjs");

// insert_video's file. Unlike an image it is never read into the drawing: the bridge only
// works out which file is meant (it runs as the agent's own process, so a relative path is the
// agent's) and checks it is a video. The app is sent the path, and links to the file.
const FORMATS = "an MP4, MOV, M4V or WebM video";

// { path } for the video at filePath, or an error the agent can act on.
const resolveVideoFile = (
  filePath,
  { home = os.homedir(), cwd = process.cwd(), fsApi = fs } = {},
) => {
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
  if (!isVideoName(resolved)) throw new Error(`${resolved} is not ${FORMATS}.`);
  const first = Buffer.alloc(12);
  let read;
  try {
    const fd = fsApi.openSync(resolved, "r");
    try {
      read = fsApi.readSync(fd, first, 0, 12, 0);
    } finally {
      fsApi.closeSync(fd);
    }
  } catch (err) {
    throw new Error(`Cannot read ${resolved}: ${err.message}`, { cause: err });
  }
  if (!sniffVideo(first.subarray(0, read))) {
    throw new Error(
      `${resolved} is not ${FORMATS} (it may still be recording, or be another kind of file with that name).`,
    );
  }
  return { path: resolved };
};

module.exports = { resolveVideoFile };
