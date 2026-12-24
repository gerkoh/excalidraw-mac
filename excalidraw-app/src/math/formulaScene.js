import { newElementWith } from "@excalidraw/excalidraw";
import { imageElement, imageFile } from "./mathImage.js";

// Placing and editing formulas and graphs in a scene. Pure: each function takes the scene's
// elements and returns what to set, so the dialogs and an assistant's tools share it and it can be
// tested alone.

const liveImage = (element) => element?.type === "image" && !element.isDeleted;
export const isFormula = (element) =>
  liveImage(element) && typeof element.customData?.latex === "string";
export const isGraph = (element) =>
  liveImage(element) && Array.isArray(element.customData?.plot?.functions);
// a block of highlighted code: customData.code = { source, language }
export const isCodeBlock = (element) =>
  liveImage(element) && typeof element.customData?.code?.source === "string";
// a table of records: customData.table = { columns, rows, ... } (see table/dataTable.js)
export const isDataTable = (element) =>
  liveImage(element) && Array.isArray(element.customData?.table?.columns);
const isMathImage = (element) =>
  isFormula(element) || isGraph(element) || isCodeBlock(element) || isDataTable(element);

// The formula, graph, code block or table at a point in drawing coordinates; the top one when they overlap.
export const mathImageAt = (elements, x, y) => {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const element = elements[i];
    if (
      isMathImage(element) &&
      x >= element.x &&
      x <= element.x + element.width &&
      y >= element.y &&
      y <= element.y + element.height
    ) {
      return element;
    }
  }
  return null;
};

// The middle of what is on screen, in drawing coordinates.
const viewCentre = ({ scrollX, scrollY, zoom, width, height }) => ({
  x: -scrollX + width / 2 / zoom.value,
  y: -scrollY + height / 2 / zoom.value,
});

// Adds a picture, to be selected: its top-left at `at` ({ x, y }, either may be left out), else
// in the middle of the view. picture: { file, width, height }, the file being what addFiles takes.
export const insertPicture = (elements, appState, customData, { file, width, height }, at = {}) => {
  const centre = viewCentre(appState);
  const { element } = imageElement(
    customData,
    file,
    { width, height },
    { x: at.x ?? centre.x - width / 2, y: at.y ?? centre.y - height / 2 },
  );
  return {
    elements: [...elements, element],
    element,
    file,
    selectedElementIds: { [element.id]: true },
  };
};

// Adds a rendered formula, graph or code block.
const insertMathImage = (elements, appState, customData, rendered, at) =>
  insertPicture(elements, appState, customData, { ...rendered, file: imageFile(rendered.svg) }, at);

// Swaps a picture for a new rendering. The top-left corner stays put, and a picture the user
// resized stays at that scale (measured against the previous rendering).
const replaceMathImage = (elements, id, customData, { next, previous }) => {
  const current = elements.find((element) => element.id === id);
  const scale = previous.width > 0 ? current.width / previous.width : 1;
  const file = imageFile(next.svg);
  const updated = newElementWith(current, {
    width: next.width * scale,
    height: next.height * scale,
    fileId: file.id,
    customData,
  });
  return {
    elements: elements.map((element) => (element.id === id ? updated : element)),
    element: updated,
    file,
  };
};

export const insertFormula = (elements, appState, latex, rendered, color, at) =>
  insertMathImage(elements, appState, { latex, color }, rendered, at);

// Redraws a formula from edited LaTeX (in a new colour, if given).
export const replaceFormula = (elements, id, latex, { next, previous, color }) => {
  const current = elements.find((element) => element.id === id);
  if (!isFormula(current)) throw new Error(`"${id}" is not a formula in this drawing.`);
  const customData = { ...current.customData, latex, ...(color && { color }) };
  return replaceMathImage(elements, id, customData, { next, previous });
};

// plot: { functions: [{ expression, color? }], xRange, yRange? }
export const insertGraph = (elements, appState, plot, rendered, at) =>
  insertMathImage(elements, appState, { plot }, rendered, at);

export const replaceGraph = (elements, id, plot, { next, previous }) => {
  const current = elements.find((element) => element.id === id);
  if (!isGraph(current)) throw new Error(`"${id}" is not a graph in this drawing.`);
  return replaceMathImage(elements, id, { ...current.customData, plot }, { next, previous });
};

// code: { source, language }
export const insertCode = (elements, appState, code, rendered, at) =>
  insertMathImage(elements, appState, { code }, rendered, at);

// Redraws a code block from edited code, keeping any scaling the user gave it.
export const replaceCode = (elements, id, code, { next, previous }) => {
  const current = elements.find((element) => element.id === id);
  if (!isCodeBlock(current)) throw new Error(`"${id}" is not a code block in this drawing.`);
  return replaceMathImage(elements, id, { ...current.customData, code }, { next, previous });
};

// table: as normalizeTable returns it
export const insertDataTable = (elements, appState, table, rendered, at) =>
  insertMathImage(elements, appState, { table }, rendered, at);

// Redraws a table from new columns and rows, keeping any scaling the user gave it.
export const replaceDataTable = (elements, id, table, { next, previous }) => {
  const current = elements.find((element) => element.id === id);
  if (!isDataTable(current)) throw new Error(`"${id}" is not a table picture in this drawing.`);
  return replaceMathImage(elements, id, { ...current.customData, table }, { next, previous });
};
