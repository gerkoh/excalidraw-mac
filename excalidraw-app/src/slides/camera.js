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
