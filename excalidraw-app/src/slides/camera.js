// The presentation's camera, free of React and Excalidraw. A camera is what the window shows, in
// drawing units: the point in the middle, and how many units fit across. `hole` is the part that
// isn't covered: the slide.

export const GLIDE_MS = 450;

// The slide as large as it goes, in the middle of the window.
export const cameraFor = (slide, view) => ({
  x: slide.x + slide.width / 2,
  y: slide.y + slide.height / 2,
  span: Math.max(slide.width, (slide.height * view.width) / view.height),
  hole: { x: slide.x, y: slide.y, width: slide.width, height: slide.height },
});

// --- Zooming into the slide being shown ---
// `base` is the slide's own camera (cameraFor). A zoomed camera shows less of it: a smaller
// span, somewhere inside what the base shows, with the same hole.

export const MAX_ZOOM = 8;

// How far in a camera is: 1 at the slide's own camera.
export const zoomOf = (camera, base) => base.span / camera.span;

const clamp = (value, low, high) => Math.min(high, Math.max(low, value));

// Kept between the slide's own view and MAX_ZOOM, and never looking past what the base shows.
export const within = (camera, base, view) => {
  const span = clamp(camera.span, base.span / MAX_ZOOM, base.span);
  const reachX = (base.span - span) / 2;
  const reachY = (reachX * view.height) / view.width;
  return {
    x: clamp(camera.x, base.x - reachX, base.x + reachX),
    y: clamp(camera.y, base.y - reachY, base.y + reachY),
    span,
    hole: base.hole,
  };
};

// Zooms by `factor` (over 1 is in) keeping what is under `pointer` (window pixels) under it.
export const zoomAt = (camera, base, view, pointer, factor) => {
  const span = clamp(camera.span / factor, base.span / MAX_ZOOM, base.span);
  const offsetX = (pointer.x - view.width / 2) / view.width;
  const offsetY = (pointer.y - view.height / 2) / view.width;
  return within(
    {
      x: camera.x + offsetX * (camera.span - span),
      y: camera.y + offsetY * (camera.span - span),
      span,
    },
    base,
    view,
  );
};

// Moves the view by window pixels: a drag or a two-finger scroll.
export const panBy = (camera, base, view, dx, dy) => {
  const perPixel = camera.span / view.width;
  return within(
    { ...camera, x: camera.x + dx * perPixel, y: camera.y + dy * perPixel },
    base,
    view,
  );
};

// The camera that shows one part of the slide (a box in drawing units) with some room around it.
const ROOM = 1.3;
export const cameraForBox = (box, base, view) =>
  within(
    {
      x: box.x + box.width / 2,
      y: box.y + box.height / 2,
      span: Math.max(box.width, (box.height * view.width) / view.height) * ROOM,
    },
    base,
    view,
  );

// Where a window pixel is in the drawing.
export const pointAt = (camera, view, pointer) => ({
  x: camera.x + ((pointer.x - view.width / 2) * camera.span) / view.width,
  y: camera.y + ((pointer.y - view.height / 2) * camera.span) / view.width,
});

// What on a slide is at a point, as the box to zoom to: the topmost shape there, with its whole
// group if it is in one. Arrows and lines are passed over (their boxes span what they join), and
// a label stands for the shape it is on. Null where the slide is empty.
export const partAt = (elements, slideId, point) => {
  const onSlide = elements.filter((element) => element.frameId === slideId && !element.isDeleted);
  const holds = (element) =>
    point.x >= element.x &&
    point.x <= element.x + element.width &&
    point.y >= element.y &&
    point.y <= element.y + element.height;
  const hit = onSlide.findLast(
    (element) => element.type !== "arrow" && element.type !== "line" && holds(element),
  );
  if (!hit) return null;
  const shape = onSlide.find((element) => element.id === hit.containerId) ?? hit;
  const group = shape.groupIds?.at(-1);
  const parts = group ? onSlide.filter((element) => element.groupIds?.includes(group)) : [shape];
  const left = Math.min(...parts.map((part) => part.x));
  const top = Math.min(...parts.map((part) => part.y));
  return {
    x: left,
    y: top,
    width: Math.max(...parts.map((part) => part.x + part.width)) - left,
    height: Math.max(...parts.map((part) => part.y + part.height)) - top,
  };
};

const mix = (from, to, t) => from + (to - from) * t;

export const easeInOut = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);

// Everything moves in step, so the view is always a straight line between the two rectangles.
export const between = (from, to, t) => ({
  x: mix(from.x, to.x, t),
  y: mix(from.y, to.y, t),
  span: mix(from.span, to.span, t),
  hole: {
    x: mix(from.hole.x, to.hole.x, t),
    y: mix(from.hole.y, to.hole.y, t),
    width: mix(from.hole.width, to.hole.width, t),
    height: mix(from.hole.height, to.hole.height, t),
  },
});

// Excalidraw's scroll and zoom for a camera.
export const scrollFor = (camera, view) => {
  const zoom = view.width / camera.span;
  return {
    scrollX: view.width / 2 / zoom - camera.x,
    scrollY: view.height / 2 / zoom - camera.y,
    zoom: { value: zoom },
  };
};

// The hole in window pixels, as a clip-path that keeps everything outside it.
export const coverPath = (camera, view) => {
  const zoom = view.width / camera.span;
  const left = (camera.hole.x - camera.x) * zoom + view.width / 2;
  const top = (camera.hole.y - camera.y) * zoom + view.height / 2;
  const right = left + camera.hole.width * zoom;
  const bottom = top + camera.hole.height * zoom;
  const px = (value) => `${Math.round(value * 100) / 100}px`;
  const corners = [
    [left, top],
    [right, top],
    [right, bottom],
    [left, bottom],
    [left, top],
  ].map(([x, y]) => `${px(x)} ${px(y)}`);
  return `polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ${corners.join(", ")})`;
};

export const reducedMotion = () =>
  window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
