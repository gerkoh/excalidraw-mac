// Puts a drawing inside a PNG, the way Excalidraw's "Embed scene" does, so the image can be
// opened again as an editable drawing (in this app or on excalidraw.com).
//
// Excalidraw reads a tEXt chunk whose keyword is its MIME type; plain scene JSON is accepted
// there (its "legacy" form), which needs no compression library.

const KEYWORD = "application/vnd.excalidraw+json";
const SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (bytes) => {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
};

const fromBase64 = (base64) => Uint8Array.from(atob(base64), (ch) => ch.charCodeAt(0));
const toBase64 = (bytes) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
};
const latin1 = (text) => Uint8Array.from(text, (ch) => ch.charCodeAt(0));

const isPng = (bytes) => SIGNATURE.every((byte, i) => bytes[i] === byte);

// Offset of the IEND chunk, where new chunks go.
const iendOffset = (bytes) => {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  for (let at = 8; at + 8 <= bytes.length;) {
    const length = view.getUint32(at);
    if (String.fromCharCode(...bytes.subarray(at + 4, at + 8)) === "IEND") return at;
    at += 12 + length;
  }
  throw new Error("This PNG has no end marker.");
};

// pngBase64: the PNG; sceneJson: the drawing as Excalidraw's JSON. Returns the new PNG, base64.
export const embedSceneInPng = (pngBase64, sceneJson) => {
  const png = fromBase64(pngBase64);
  if (!isPng(png)) throw new Error("Not a PNG image.");
  // PNG text is Latin-1, so characters beyond ASCII are written as JSON \u escapes, which read
  // back the same. (They only occur inside strings; line breaks between fields stay as they are.)
  const ascii = sceneJson.replace(
    /[\u007f-\uffff]/g,
    (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`,
  );
  const data = new Uint8Array([...latin1(KEYWORD), 0, ...latin1(ascii)]);
  const typeAndData = new Uint8Array([...latin1("tEXt"), ...data]);
  const chunk = new Uint8Array(12 + data.length);
  const view = new DataView(chunk.buffer);
  view.setUint32(0, data.length);
  chunk.set(typeAndData, 4);
  view.setUint32(8 + data.length, crc32(typeAndData));

  const end = iendOffset(png);
  const out = new Uint8Array(png.length + chunk.length);
  out.set(png.subarray(0, end));
  out.set(chunk, end);
  out.set(png.subarray(end), end + chunk.length);
  return toBase64(out);
};

// The first tEXt chunk of a PNG (base64): { keyword, text, crcOk }, or null. For tests and checks.
export const readPngText = (pngBase64) => {
  const png = fromBase64(pngBase64);
  const view = new DataView(png.buffer);
  for (let at = 8; at + 8 <= png.length;) {
    const length = view.getUint32(at);
    const type = String.fromCharCode(...png.subarray(at + 4, at + 8));
    if (type === "tEXt") {
      const data = png.subarray(at + 8, at + 8 + length);
      const split = data.indexOf(0);
      const text = (bytes) => Array.from(bytes, (byte) => String.fromCharCode(byte)).join("");
      return {
        keyword: text(data.subarray(0, split)),
        text: text(data.subarray(split + 1)),
        crcOk: view.getUint32(at + 8 + length) === crc32(png.subarray(at + 4, at + 8 + length)),
      };
    }
    at += 12 + length;
  }
  return null;
};
