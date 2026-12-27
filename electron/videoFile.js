const path = require("path");
const { Readable } = require("stream");
const {
  VIDEO_FOLDER,
  fileLink,
  isVideoName,
  pathFromFileLink,
  pathFromVideoUrl,
  sniffVideo,
  videoTypeOf,
  videoUrl,
} = require("../shared/videoLink.mjs");

// Videos in a drawing. The drawing holds a path; the file stays where it is and is streamed to
// the page from its own scheme, a range at a time, so its size doesn't matter.
//
// The page may play any file on this Mac that really is a video (checked by its first bytes),
// and nothing else. It can't read what it plays or send it anywhere: the scheme is another
// origin and the security policy lets the page fetch only itself.

// null when the file is a video that can be read, else why not:
// "missing" | "unreadable" | "not-video"
const videoProblem = async (filePath, fs) => {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return "missing";
  let handle;
  try {
    const stat = await fs.promises.stat(filePath);
    if (!stat.isFile()) return "not-video";
    if (!isVideoName(filePath)) return "not-video";
    handle = await fs.promises.open(filePath, "r");
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(12), 0, 12, 0);
    return sniffVideo(buffer.subarray(0, bytesRead)) ? null : "not-video";
  } catch (err) {
    // a folder macOS won't let the app into, or a file whose permissions refuse it
    return err.code === "ENOENT" || err.code === "ENOTDIR" ? "missing" : "unreadable";
  } finally {
    await handle?.close().catch(() => {});
  }
};

// A path inside the drawing's folder, as the drawing keeps it: "videos/a.mov". Null for a file
// anywhere else, which only its full path can name.
const relativeToDrawing = (filePath, drawingPath) => {
  if (typeof drawingPath !== "string" || !path.isAbsolute(drawingPath)) return null;
  const relative = path.relative(path.dirname(drawingPath), filePath);
  return relative === "" || relative.startsWith("..") || path.isAbsolute(relative)
    ? null
    : relative;
};

const isInsidePath = (relativePath) =>
  typeof relativePath === "string" &&
  relativePath !== "" &&
  !path.isAbsolute(relativePath) &&
  !relativePath.split(/[\\/]/).includes("..");

// Finds a drawing's video: beside the drawing first (so a folder moved with its videos still
// plays), then at the full path in its link.
// -> { status: "ok", path, link, url, relativePath } or
//    { status: "missing" | "unreadable" | "not-video", path }
const locateVideo = async ({ link, relativePath, drawingPath } = {}, fs) => {
  const candidates = [];
  if (
    isInsidePath(relativePath) &&
    typeof drawingPath === "string" &&
    path.isAbsolute(drawingPath)
  ) {
    candidates.push(path.join(path.dirname(drawingPath), relativePath));
  }
  const linked = pathFromFileLink(link);
  if (linked && path.isAbsolute(linked)) candidates.push(path.normalize(linked));
  let problem = "missing";
  for (const candidate of candidates) {
    problem = await videoProblem(candidate, fs);
    if (problem === null) {
      return {
        status: "ok",
        path: candidate,
        link: fileLink(candidate),
        url: videoUrl(candidate),
        relativePath: relativeToDrawing(candidate, drawingPath),
      };
    }
  }
  return { status: problem, path: candidates.at(-1) ?? null };
};

// The folder a file is (or was) in, when that folder is still there: where a file dialog opens
// to find a video that has gone. Null otherwise.
const existingFolderOf = async (filePath, fs) => {
  if (typeof filePath !== "string" || !path.isAbsolute(filePath)) return null;
  const folder = path.dirname(filePath);
  const stat = await fs.promises.stat(folder).catch(() => null);
  return stat?.isDirectory() ? folder : null;
};

// --- Serving ---

// { start, end } of the bytes asked for, null for the whole file, or "bad" for a range the
// file doesn't have.
const parseRange = (header, size) => {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || (match[1] === "" && match[2] === "")) return "bad";
  // "bytes=-500": the last 500
  if (match[1] === "") {
    const length = Math.min(Number(match[2]), size);
    return length === 0 ? "bad" : { start: size - length, end: size - 1 };
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start >= size || start > end ? "bad" : { start, end };
};

const createVideoProtocolHandler =
  ({ fs }) =>
  async (request) => {
    const filePath = pathFromVideoUrl(request.url);
    if (!filePath || request.method !== "GET") return new Response(null, { status: 403 });
    const problem = await videoProblem(filePath, fs);
    if (problem === "missing") return new Response(null, { status: 404 });
    if (problem) return new Response(null, { status: 403 });
    let size;
    try {
      ({ size } = await fs.promises.stat(filePath));
    } catch {
      return new Response(null, { status: 404 });
    }
    const range = parseRange(request.headers.get("range"), size);
    if (range === "bad") {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }
    const { start, end } = range ?? { start: 0, end: size - 1 };
    const headers = {
      "Content-Type": videoTypeOf(filePath),
      "Content-Length": String(end - start + 1),
      "Accept-Ranges": "bytes",
      // the file may be recorded again under the same name
      "Cache-Control": "no-store",
      ...(range && { "Content-Range": `bytes ${start}-${end}/${size}` }),
    };
    const stream = fs.createReadStream(filePath, { start, end });
    return new Response(Readable.toWeb(stream), { status: range ? 206 : 200, headers });
  };

// --- An assistant's videos ---

// Not a path, and nothing Finder shows oddly.
const folderNameFor = (drawingPath) => {
  const name = drawingPath ? path.basename(drawingPath, path.extname(drawingPath)) : "";
  return name.replace(/[/\\:\0]/g, "-").replace(/^\.+/, "") || "Untitled";
};

// the copy's time is set from the original's to the millisecond, rounded either way
const sameFile = (a, b) => a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 2;

// Copies a video an assistant inserts to <baseDir>/excalidraw-videos/<drawing name>/, where the
// user finds every recording made for that drawing, and returns where it now is. baseDir is the
// user's drawings folder (config.json defaultOpenDir), or else the drawing's own folder.
// Nothing is overwritten: the same file inserted twice is copied once, and a different file
// with a taken name gets -1, -2, ...
// -> { path, copied }, copied false when the file was already there or there is no folder to
// copy into (an Untitled drawing with no drawings folder set): it is then linked where it is.
const copyVideoForDrawing = async ({ source, drawingPath, baseDir }, fs) => {
  const root = baseDir || (drawingPath ? path.dirname(drawingPath) : null);
  if (!root) return { path: source, copied: false };
  const videosDir = path.join(root, VIDEO_FOLDER);
  if (!path.relative(videosDir, source).startsWith("..")) return { path: source, copied: false };
  const folder = path.join(videosDir, folderNameFor(drawingPath));
  await fs.promises.mkdir(folder, { recursive: true });
  const from = await fs.promises.stat(source);
  const { name, ext } = path.parse(source);
  for (let attempt = 0; ; attempt += 1) {
    const target = path.join(folder, `${name}${attempt ? `-${attempt}` : ""}${ext}`);
    const existing = await fs.promises.stat(target).catch(() => null);
    if (existing) {
      if (existing.isFile() && sameFile(existing, from)) return { path: target, copied: false };
      continue;
    }
    try {
      // a clone where the disk can make one (APFS): instant, and takes no room
      await fs.promises.copyFile(
        source,
        target,
        fs.constants.COPYFILE_EXCL | fs.constants.COPYFILE_FICLONE,
      );
      // so the same file inserted again is recognised
      await fs.promises.utimes(target, from.atime, from.mtime);
    } catch (err) {
      if (err.code === "EEXIST") continue;
      // a full disk leaves part of a file
      await fs.promises.rm(target, { force: true }).catch(() => {});
      throw new Error(`Could not copy the video to ${folder}: ${err.message}`, { cause: err });
    }
    return { path: target, copied: true };
  }
};

module.exports = {
  copyVideoForDrawing,
  createVideoProtocolHandler,
  existingFolderOf,
  locateVideo,
  parseRange,
  relativeToDrawing,
  videoProblem,
};
