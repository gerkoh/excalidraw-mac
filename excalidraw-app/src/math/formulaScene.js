import { newElementWith } from "@excalidraw/excalidraw";
import { formulaElement, formulaFile } from "./latex.js";

// Placing and editing formulas in a scene. Pure: each function takes the scene's elements and
// returns what to set, so the dialog and Claude's tool share it and it can be tested alone.

export const isFormula = (element) =>
  element?.type === "image" && !element.isDeleted && typeof element.customData?.latex === "string";

// The formula at a point in drawing coordinates; the top one when formulas overlap.
export const formulaAt = (elements, x, y) => {
  for (let i = elements.length - 1; i >= 0; i -= 1) {
    const element = elements[i];
    if (
      isFormula(element) &&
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

// Adds a rendered formula, to be selected: its top-left at `at` ({ x, y }, either may be left
// out), else in the middle of the view.
export const insertFormula = (elements, appState, latex, rendered, color, at = {}) => {
  const centre = viewCentre(appState);
  const { element, file } = formulaElement(latex, rendered, {
    x: at.x ?? centre.x - rendered.width / 2,
    y: at.y ?? centre.y - rendered.height / 2,
    color,
  });
  return {
    elements: [...elements, element],
    element,
    file,
    selectedElementIds: { [element.id]: true },
  };
};

// Swaps a formula for a new rendering of edited LaTeX (in a new colour, if given). The top-left
// corner stays put, and a formula the user resized stays at that scale (measured against the
// previous rendering).
export const replaceFormula = (elements, id, latex, { next, previous, color }) => {
  const current = elements.find((element) => element.id === id);
  if (!isFormula(current)) throw new Error(`"${id}" is not a formula in this drawing.`);
  const scale = previous.width > 0 ? current.width / previous.width : 1;
  const file = formulaFile(next.svg);
  const updated = newElementWith(current, {
    width: next.width * scale,
    height: next.height * scale,
    fileId: file.id,
    customData: { ...current.customData, latex, ...(color && { color }) },
  });
  return {
    elements: elements.map((element) => (element.id === id ? updated : element)),
    element: updated,
    file,
  };
};
