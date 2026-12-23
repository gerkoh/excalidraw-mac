// An image file Claude sends with insert_image, made ready for the drawing the way Excalidraw
// makes a pasted one ready: shrunk to 1440 px on its longer side, refused if it is still over
// 4 MB, and stored under a hash of its bytes. (Excalidraw applies these in its paste code;
// addFiles, the way in from here, applies none of them.)

export const IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
// Excalidraw's DEFAULT_MAX_IMAGE_WIDTH_OR_HEIGHT and MAX_ALLOWED_FILE_BYTES
export const MAX_IMAGE_SIDE = 1440;
export const MAX_STORED_BYTES = 4 * 1024 * 1024;
// The picture's size on the canvas when Claude gives no width: its own, shrunk to fit this.
export const DEFAULT_DISPLAY_SIDE = 720;

// The stored size of a picture: its own, or shrunk so its longer side is MAX_IMAGE_SIDE.
export const storedSize = ({ width, height }) => {
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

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
// picture's stored size in pixels.
export const loadImage = async (data, mimeType) => {
  if (!IMAGE_TYPES.includes(mimeType)) {
    throw new Error("Only PNG, JPEG, GIF and WebP images can be inserted.");
  }
  if (typeof data !== "string" || data === "") throw new Error("No image data given.");
  const original = new Blob([toBytes(data)], { type: mimeType });
  let bitmap;
  try {
    bitmap = await createImageBitmap(original);
  } catch {
    throw new Error("The file is not an image that can be read (it may be damaged).");
  }
  const size = storedSize(bitmap);
  const shrunk = size.width !== bitmap.width || size.height !== bitmap.height;
  const blob = shrunk ? await shrink(bitmap, size, mimeType) : original;
  bitmap.close();
  if (blob.size > MAX_STORED_BYTES) {
    throw new Error(
      `The image is still over 4 MB at ${size.width} x ${size.height}. Save it as a JPEG, ` +
        "or crop it, and insert that.",
    );
  }
  return {
    file: {
      id: await sha1(blob),
      mimeType: blob.type,
      dataURL: shrunk ? await toDataURL(blob) : `data:${mimeType};base64,${data}`,
      created: Date.now(),
    },
    ...size,
  };
};
