const zlib = require("zlib");

// Reads the drawing that Excalidraw's "Embed scene" (and export_image) puts inside a PNG or
// SVG, so such an image opens as an editable drawing. Returns the scene as Excalidraw JSON
// text, or null when the image holds no drawing.
//
// Where Excalidraw puts it:
//   PNG: a tEXt chunk keyed "application/vnd.excalidraw+json"
//   SVG: base64 between <!-- payload-start --> and <!-- payload-end --> in <metadata>
// The text is either the scene JSON itself, or { encoding: "bstring", compressed, encoded },
// where encoded is the scene's UTF-8 bytes as a byte string, zlib-compressed when compressed.

const MIME_TYPE = "application/vnd.excalidraw+json";
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
// an embedded scene can hold images; anything larger isn't a drawing worth reading
const MAX_IMAGE_BYTES = 64 * 1024 * 1024;

const isImagePath = (filePath) => typeof filePath === "string" && /\.(png|svg)$/i.test(filePath);

const pngText = (buffer) => {
  if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) return null;
  for (let at = 8; at + 8 <= buffer.length;) {
    const length = buffer.readUInt32BE(at);
    const type = buffer.toString("latin1", at + 4, at + 8);
    if (type === "tEXt") {
      const data = buffer.subarray(at + 8, at + 8 + length);
      const split = data.indexOf(0);
      if (split > 0 && data.toString("latin1", 0, split) === MIME_TYPE) {
        return data.toString("latin1", split + 1);
      }
    }
    if (type === "IEND") return null;
    at += 12 + length;
  }
  return null;
};

const svgText = (buffer) => {
  const svg = buffer.toString("utf8");
  if (!svg.includes(`payload-type:${MIME_TYPE}`)) return null;
  const payload = /<!-- payload-start -->\s*([\s\S]+?)\s*<!-- payload-end -->/.exec(svg)?.[1];
  if (!payload) return null;
  const version = /<!-- payload-version:(\d+) -->/.exec(svg)?.[1] ?? "1";
  // version 1 base64-encodes UTF-8 text; later versions a byte string
  return Buffer.from(payload, "base64").toString(version === "1" ? "utf8" : "latin1");
};

const decode = (text) => {
  const data = JSON.parse(text);
  if (!("encoded" in data)) return text;
  if (data.encoding !== "bstring") return null;
  const bytes = Buffer.from(data.encoded, "latin1");
  return (data.compressed ? zlib.inflateSync(bytes) : bytes).toString("utf8");
};

const sceneFromImage = (filePath, buffer) => {
  if (!isImagePath(filePath) || buffer.length > MAX_IMAGE_BYTES) return null;
  try {
    const text = /\.png$/i.test(filePath) ? pngText(buffer) : svgText(buffer);
    if (text === null) return null;
    const scene = decode(text);
    if (scene === null || JSON.parse(scene)?.type !== "excalidraw") return null;
    return scene;
  } catch {
    return null;
  }
};

module.exports = { isImagePath, sceneFromImage };
