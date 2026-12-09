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

// The image element and the file it shows. Add both to the scene.
export const mathImageElement = (customData, { svg, width, height }, { x, y }) => {
  const file = imageFile(svg);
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
