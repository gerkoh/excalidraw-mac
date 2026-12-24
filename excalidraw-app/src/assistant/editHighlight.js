import { getCommonBounds } from "@excalidraw/excalidraw";

// Room between an element and its outline, in screen pixels, so the outline never covers
// the stroke it marks.
const PAD = 6;

// Where to outline the elements an assistant changed, in pixels from the canvas's top-left corner
// at the current scroll and zoom. A label counts as its shape. An arrow or line attached to a
// shape is left to the shapes, whose outlines already show it: outlining it too fills the gap
// between them. Elements deleted since are skipped.
// `byId` is the elements by id, for a caller that draws every frame and keeps it between frames.
export const highlightRects = (
  elements,
  ids,
  { scrollX, scrollY, zoom },
  byId = new Map(elements.map((element) => [element.id, element])),
) => {
  const shown = new Set();
  for (const id of ids) {
    const element = byId.get(id);
    const target = element?.containerId ? byId.get(element.containerId) : element;
    const connects = target?.startBinding || target?.endBinding;
    if (target && !target.isDeleted && !connects) shown.add(target);
  }
  return [...shown].map((element) => {
    const [x1, y1, x2, y2] = getCommonBounds([element]);
    return {
      id: element.id,
      left: (x1 + scrollX) * zoom.value - PAD,
      top: (y1 + scrollY) * zoom.value - PAD,
      width: (x2 - x1) * zoom.value + PAD * 2,
      height: (y2 - y1) * zoom.value + PAD * 2,
    };
  });
};

// Where the canvas is inside the element the outlines are laid over, from what Excalidraw
// itself knows of its canvas (appState.offsetLeft/offsetTop are its place in the window). The
// outlines are placed from the canvas's corner, so the layer that holds them has to sit exactly
// on the canvas: with the Slides panel open the canvas starts beside the panel, and outlines
// placed from the panel's corner would lie that far to the left of what they mark.
// `within` is the bounding box of the element the layer is positioned in.
export const canvasArea = ({ offsetLeft = 0, offsetTop = 0, width, height }, within) => ({
  left: offsetLeft - within.left,
  top: offsetTop - within.top,
  width,
  height,
});
