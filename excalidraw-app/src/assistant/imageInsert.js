// An image file an assistant sends with insert_image, made ready for the drawing: shrunk if it is
// larger than the user allows, and stored under a hash of its bytes, as Excalidraw stores a
// pasted one. (Excalidraw shrinks a pasted image to 1440 px in its paste code; addFiles, the way
// in from here, has no limit of its own, so the limits here are this app's.)

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// The longer side of a stored image, unless config.json `imageMaxSide` says otherwise. 3840 is
// a 4K screen: a full-screen screenshot of a 1920-point retina display is kept as it was taken,
// and stays sharp shown full screen. Decoded, an image this size takes about 33 MB of memory.
export const DEFAULT_MAX_IMAGE_SIDE = 3840;
// The most one stored image may take in the drawing's file (a third more once saved, as
// base64). A larger one is shrunk further until it fits.
export const MAX_STORED_BYTES = 4 * 1024 * 1024;
const SHRINK_STEP = 0.8;
const SMALLEST_SIDE = 256;
// The picture's size on the canvas when an assistant gives no width: its own, shrunk to fit this.
export const DEFAULT_DISPLAY_SIDE = 720;

const scaled = ({ width, height }, scale) => ({
  width: Math.max(1, Math.round(width * scale)),
  height: Math.max(1, Math.round(height * scale)),
});

// The stored size of a picture: its own, or shrunk so its longer side is maxSide.
export const storedSize = (size, maxSide = DEFAULT_MAX_IMAGE_SIDE) =>
  scaled(size, Math.min(1, maxSide / Math.max(size.width, size.height)));

// Its size on the canvas: `asked` wide if given, keeping the picture's shape.
export const displaySize = ({ width, height }, asked) => {
  const scale =
    asked === undefined
      ? Math.min(1, DEFAULT_DISPLAY_SIDE / Math.max(width, height))
      : asked / width;
  return { width: width * scale, height: height * scale };
};

// What is kept on the image element: only what was given.
export const imageNote = ({ description, source } = {}) => {
  const note = {
    ...(description && { description }),
    ...(source && { source }),
  };
  return Object.keys(note).length ? note : undefined;
};

const toBytes = (base64) => {
  let binary;
  try {
    binary = atob(base64);
  } catch {
    throw new Error("The image data could not be read.");
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const toDataURL = (blob) =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error("The image could not be read."));
    reader.readAsDataURL(blob);
  });

const sha1 = async (blob) => {
  const digest = await crypto.subtle.digest("SHA-1", await blob.arrayBuffer());
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
};

// A shrunk JPEG stays a JPEG; anything else is redrawn as a PNG, which loses nothing.
const shrink = async (bitmap, { width, height }, mimeType) => {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext("2d");
  context.imageSmoothingQuality = "high";
  context.drawImage(bitmap, 0, 0, width, height);
  const type = mimeType === "image/jpeg" ? "image/jpeg" : "image/png";
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, type, 0.92));
  if (!blob) throw new Error("The image could not be shrunk.");
  return blob;
};

// base64 image data -> { file, width, height }: the file Excalidraw keeps (addFiles) and the
// picture's stored size in pixels. deps are the browser's own, injectable for tests.
export const loadImage = async (
  data,
  mimeType,
  { maxSide = DEFAULT_MAX_IMAGE_SIDE, maxBytes = MAX_STORED_BYTES, decode, redraw = shrink } = {},
) => {
  if (!IMAGE_TYPES.includes(mimeType)) {
    throw new Error("Only PNG, JPEG, GIF and WebP images can be inserted.");
  }
  if (typeof data !== "string" || data === "") throw new Error("No image data given.");
  const original = new Blob([toBytes(data)], { type: mimeType });
  let bitmap;
  try {
    bitmap = await (decode ?? createImageBitmap)(original);
  } catch {
    throw new Error("The file is not an image that can be read (it may be damaged).");
  }
  const own = { width: bitmap.width, height: bitmap.height };
  let size = storedSize(own, maxSide);
  let blob = size.width === own.width ? original : await redraw(bitmap, size, mimeType);
  // still too heavy for the drawing's file: smaller, until it fits
  // It ends when the picture is tiny. It also ends after as many steps as that can take from
  // this size, so that nothing that goes wrong with a step (a redraw that comes back larger)
  // can keep it going, making picture after picture, until the app runs out of memory.
  const longest = Math.max(size.width, size.height, SMALLEST_SIDE + 1);
  const mostSteps = Math.ceil(Math.log(SMALLEST_SIDE / longest) / Math.log(SHRINK_STEP)) + 1;
  for (let step = 0; blob.size > maxBytes; step += 1) {
    if (step >= mostSteps || Math.max(size.width, size.height) <= SMALLEST_SIDE) {
      bitmap.close?.();
      throw new Error("The image is too detailed to keep under 4 MB. Save it as a JPEG first.");
    }
    size = scaled(size, SHRINK_STEP);
    blob = await redraw(bitmap, size, mimeType);
  }
  bitmap.close?.();
  return {
    file: {
      id: await sha1(blob),
      mimeType: blob.type,
      dataURL: blob === original ? `data:${mimeType};base64,${data}` : await toDataURL(blob),
      created: Date.now(),
    },
    ...size,
  };
};
