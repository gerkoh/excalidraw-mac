// A video in a drawing is an Excalidraw embed whose link is the file:// URL of a video file on
// this Mac. The drawing holds the path, never the video. Shared by main, the page and the MCP
// bridge, so plain ESM with no imports.

// What Chromium can play, by container. The codec inside decides whether one really plays (a
// ProRes .mov doesn't); a file that can't shows a message in its box.
export const VIDEO_TYPES = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  // served as MP4, which is what a QuickTime file is to Chromium
  mov: "video/mp4",
  webm: "video/webm",
  mkv: "video/webm",
  ogv: "video/ogg",
};
export const VIDEO_EXTENSIONS = Object.keys(VIDEO_TYPES);

const extensionOf = (name) => /\.([a-z0-9]+)$/i.exec(String(name ?? ""))?.[1].toLowerCase() ?? "";

export const videoTypeOf = (name) =>
  Object.hasOwn(VIDEO_TYPES, extensionOf(name)) ? VIDEO_TYPES[extensionOf(name)] : null;
export const isVideoName = (name) => videoTypeOf(name) !== null;

const startsWith = (bytes, signature, at = 0) =>
  signature.every((byte, index) => bytes[at + index] === byte);
const ascii = (text) => [...text].map((char) => char.charCodeAt(0));
// the first box of an MP4 or QuickTime file, named at byte 4
const FIRST_BOXES = ["ftyp", "moov", "mdat", "wide", "free", "skip"].map(ascii);

// Whether a file is a video, from its first 12 bytes: its name says nothing reliable.
export const sniffVideo = (bytes) =>
  FIRST_BOXES.some((box) => startsWith(bytes, box, 4)) ||
  // WebM and Matroska
  startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3]) ||
  startsWith(bytes, ascii("OggS"));

const encodePath = (filePath) => filePath.split("/").map(encodeURIComponent).join("/");

// "/Users/me/a b.mov" -> "file:///Users/me/a%20b.mov"
export const fileLink = (filePath) => `file://${encodePath(filePath)}`;

// The absolute path a file:// link names, or null for any other link.
export const pathFromFileLink = (link) => {
  if (typeof link !== "string" || !/^file:\/\/\//i.test(link)) return null;
  try {
    const filePath = decodeURIComponent(link.slice("file://".length).split(/[?#]/)[0]);
    return filePath.includes("\0") ? null : filePath;
  } catch {
    return null;
  }
};

export const isVideoLink = (link) => isVideoName(pathFromFileLink(link));

// The page plays a video from this scheme, which main serves (electron/videoFile.js).
export const VIDEO_SCHEME = "excalidraw-video";
export const VIDEO_ORIGIN = `${VIDEO_SCHEME}://local`;
export const videoUrl = (filePath) => `${VIDEO_ORIGIN}${encodePath(filePath)}`;
export const pathFromVideoUrl = (url) => {
  if (typeof url !== "string" || !url.startsWith(`${VIDEO_ORIGIN}/`)) return null;
  return pathFromFileLink(`file://${url.slice(VIDEO_ORIGIN.length)}`);
};

// The folder an assistant's videos are copied into, under the user's drawings folder.
export const VIDEO_FOLDER = "excalidraw-videos";
