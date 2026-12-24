// A link from one element to another in the same drawing, kept in the element's `link` the way
// Excalidraw's own "Link to object" (⌘K) writes it: the app's address with ?element=<id>.
// So a link made by hand and one made by an assistant are the same thing.
const KEY = "element";

export const linkToElement = (id) => {
  const url = new URL(window.location.href);
  url.searchParams.set(KEY, id);
  return url.toString();
};

// The id a link points at, or null when it is a link to somewhere else (a web page).
export const linkedId = (link) => {
  try {
    const url = new URL(link);
    return url.host === window.location.host ? url.searchParams.get(KEY) : null;
  } catch {
    return null;
  }
};

// The slide to show for a link's target: the target itself when it is a slide, or the slide it
// is on. Null when the target is gone or on no slide.
export const linkedSlideId = (elements, id) => {
  const target = elements.find((element) => element.id === id && !element.isDeleted);
  if (!target) return null;
  return target.type === "frame" ? target.id : (target.frameId ?? null);
};

// The id the element at a point of a slide links to: the topmost element there that has a link
// to something in the drawing, where a label stands for its shape.
export const linkAt = (elements, slideId, point) => {
  const onSlide = elements.filter((element) => element.frameId === slideId && !element.isDeleted);
  const holds = (element) =>
    point.x >= element.x &&
    point.x <= element.x + element.width &&
    point.y >= element.y &&
    point.y <= element.y + element.height;
  for (const hit of onSlide.filter(holds).reverse()) {
    const shape = onSlide.find((element) => element.id === hit.containerId) ?? hit;
    const id = shape.link ? linkedId(shape.link) : null;
    if (id && elements.some((element) => element.id === id && !element.isDeleted)) return id;
  }
  return null;
};
