// The move between two slides that share elements: what was carried over from the slide before
// (see carryKey) travels to its new place and becomes its new self, the rest of the old slide
// fades out and the rest of the new one fades in. It is drawn from pictures laid over the canvas,
// so the drawing itself is never touched.

import { exportToSvg, getCommonBounds } from "@excalidraw/excalidraw";
import { carryKey, slidesOf } from "./slideModel";
import { easeInOut } from "./camera";

// Room around each picture, so thick or sketchy strokes aren't cut off.
const PAD = 12;

// What is on a slide, as the things that move: a shape with its label, an arrow with its text.
const thingsOn = (elements, slideId) => {
  const onSlide = elements.filter((element) => element.frameId === slideId && !element.isDeleted);
  const labels = new Map();
  for (const element of onSlide) {
    if (!element.containerId) continue;
    labels.set(element.containerId, [...(labels.get(element.containerId) ?? []), element]);
  }
  return onSlide
    .filter((element) => !element.containerId)
    .map((element) => ({
      key: carryKey(element),
      parts: [element, ...(labels.get(element.id) ?? [])],
    }));
};

// An arrow or line that changes shape would be squashed on the way, since a picture can only be
// stretched: these fade from one shape to the other where they are.
const STRETCHY = new Set(["arrow", "line"]);

// Which things on two slides are the same thing, and which are only on one of them. Null when
// nothing is shared: then the camera just glides, as between any two slides. A key that is on a
// slide twice says nothing about which is which, so those are left with the rest.
export const planTransition = (elements, fromId, toId) => {
  const from = thingsOn(elements, fromId);
  const to = thingsOn(elements, toId);
  const once = (things) => {
    const seen = new Map();
    for (const thing of things) seen.set(thing.key, (seen.get(thing.key) ?? 0) + 1);
    return new Map(
      things
        .filter((thing) => seen.get(thing.key) === 1 && !STRETCHY.has(thing.parts[0].type))
        .map((thing) => [thing.key, thing]),
    );
  };
  const before = once(from);
  const after = once(to);
  const shared = [...before.keys()].filter((key) => after.has(key));
  if (shared.length === 0) return null;
  const kept = new Set(shared);
  const rest = (things, own) =>
    things
      .filter((thing) => !(kept.has(thing.key) && own.get(thing.key) === thing))
      .flatMap((t) => t.parts);
  return {
    pairs: shared.map((key) => ({ from: before.get(key).parts, to: after.get(key).parts })),
    restFrom: rest(from, before),
    restTo: rest(to, after),
  };
};

// Every link from a thing to its copy on the next slide, through the whole deck: the pairs
// that move when the slides are presented.
export const carryLinks = (elements) => {
  const slides = slidesOf(elements.filter((element) => !element.isDeleted));
  return slides.slice(1).flatMap((slide, index) =>
    (planTransition(elements, slides[index].id, slide.id)?.pairs ?? []).map((pair) => ({
      from: pair.from[0],
      to: pair.to[0],
    })),
  );
};

// A picture of some elements, and where it sits in the drawing.
const picture = async (api, elements) => {
  if (elements.length === 0) return null;
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const svg = await exportToSvg({
    // on their own: a frame that isn't in the picture would clip them
    elements: elements.map((element) => ({ ...element, frameId: null })),
    appState: {
      ...api.getAppState(),
      exportBackground: false,
      exportWithDarkMode: false,
      exportScale: 1,
    },
    files: api.getFiles(),
    exportPadding: PAD,
    // the page has the fonts already: copying them into every picture is slow, and pointless
    skipInliningFonts: true,
  });
  // sized by the picture's own view box from here on, to whatever the move asks
  svg.setAttribute("preserveAspectRatio", "none");
  svg.removeAttribute("width");
  svg.removeAttribute("height");
  return {
    svg,
    box: { x: x1 - PAD, y: y1 - PAD, width: x2 - x1 + 2 * PAD, height: y2 - y1 + 2 * PAD },
  };
};

// The pictures a plan needs. Made ahead of time, since drawing them takes a moment.
export const drawTransition = async (api, plan) => ({
  pairs: await Promise.all(
    plan.pairs.map(async (pair) => ({
      from: await picture(api, pair.from),
      to: await picture(api, pair.to),
    })),
  ),
  restFrom: await picture(api, plan.restFrom),
  restTo: await picture(api, plan.restTo),
});

// Where a box of the drawing is in the window, for a camera.
const onScreen = (box, camera, view) => {
  const zoom = view.width / camera.span;
  return {
    left: (box.x - camera.x) * zoom + view.width / 2,
    top: (box.y - camera.y) * zoom + view.height / 2,
    width: box.width * zoom,
    height: box.height * zoom,
  };
};

const place = (node, rect, opacity) => {
  node.style.left = `${rect.left}px`;
  node.style.top = `${rect.top}px`;
  node.style.width = `${rect.width}px`;
  node.style.height = `${rect.height}px`;
  node.style.opacity = String(opacity);
};

const mix = (from, to, t) => from + (to - from) * t;
const between = (from, to, t) => ({
  left: mix(from.left, to.left, t),
  top: mix(from.top, to.top, t),
  width: mix(from.width, to.width, t),
  height: mix(from.height, to.height, t),
});

// Plays the pictures in `host` (which covers the canvas) from one slide's camera to the next's.
// Returns a function that stops it and takes the pictures away; `onDone` is told either way.
export const playTransition = (host, drawn, { from, to, view, duration, onDone }) => {
  const layers = [];
  const add = (made, start, end, fade) => {
    if (!made) return;
    const node = made.svg.cloneNode(true);
    node.classList.add("stage-sprite");
    host.appendChild(node);
    layers.push({ node, start, end, fade });
  };
  const still = (made, camera) => made && onScreen(made.box, camera, view);
  const out = (t) => 1 - t;
  const into = (t) => t;
  // the old self stays solid under the new one until that has mostly arrived, so something
  // that didn't change doesn't flicker on the way
  const under = (t) => (t < 0.5 ? 1 : 2 - 2 * t);
  add(drawn.restFrom, still(drawn.restFrom, from), still(drawn.restFrom, from), out);
  add(drawn.restTo, still(drawn.restTo, to), still(drawn.restTo, to), into);
  for (const pair of drawn.pairs) {
    // both versions travel together, one turning into the other
    const start = onScreen(pair.from.box, from, view);
    const end = onScreen(pair.to.box, to, view);
    add(pair.from, start, end, under);
    add(pair.to, start, end, into);
  }
  const draw = (t) => {
    for (const layer of layers) {
      place(layer.node, between(layer.start, layer.end, t), layer.fade(t));
    }
  };
  draw(0);
  host.hidden = false;

  let frame = 0;
  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    window.cancelAnimationFrame(frame);
    host.hidden = true;
    host.replaceChildren();
    onDone?.();
  };
  const started = window.performance.now();
  const step = (now) => {
    const t = Math.min(1, Math.max(0, (now - started) / duration));
    draw(easeInOut(t));
    if (t < 1) frame = window.requestAnimationFrame(step);
    else finish();
  };
  frame = window.requestAnimationFrame(step);
  return finish;
};
