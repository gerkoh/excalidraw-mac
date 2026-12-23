import { convertToExcalidrawElements } from "@excalidraw/excalidraw";

// A rendered formula or graph on the canvas: an image element whose customData keeps what it
// was drawn from (LaTeX, or a graph's functions), so it can be edited and drawn again.

const toDataURL = (svg) => {
  const bytes = new TextEncoder().encode(svg);
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return `data:image/svg+xml;base64,${btoa(binary)}`;
};

// The file an image element shows: the rendered SVG, under a new id.
export const imageFile = (svg) => ({
  id: `math-${crypto.randomUUID()}`,
  mimeType: "image/svg+xml",
  dataURL: toDataURL(svg),
  created: Date.now(),
});

// An image element showing `file`, with what it was made from in customData.
export const imageElement = (customData, file, { width, height }, { x, y }) => {
  const [element] = convertToExcalidrawElements([
    {
      type: "image",
      id: crypto.randomUUID(),
      x,
      y,
      width,
      height,
      fileId: file.id,
      status: "saved",
      customData,
    },
  ]);
  return { element, file };
};

// The image element and the file it shows. Add both to the scene.
export const mathImageElement = (customData, { svg, width, height }, at) =>
  imageElement(customData, imageFile(svg), { width, height }, at);
