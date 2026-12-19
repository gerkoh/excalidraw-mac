import {
  convertToExcalidrawElements,
  getCommonBounds,
  newElementWith,
} from "@excalidraw/excalidraw";

// Slides are the drawing's frames. Each frame can carry `customData.slide`:
//   order    its place in the deck; a frame without one comes after those with one
//   skipped  kept in the deck but left out when presenting
// It lives on the frame, so it is saved in the .excalidraw file, copied with the frame and undone
// with ⌘Z. Every edit here takes the scene's elements and returns the elements to set.

export const NEW_SLIDE = { width: 960, height: 540 };

const isSlide = (element) => element.type === "frame" && !element.isDeleted;
const slideData = (frame) => frame.customData?.slide ?? {};

// The way a page is read: row by row, left to right. A frame belongs to a row when its middle is
// level with the row's first frame, so a row that isn't perfectly lined up still reads as one.
const inReadingOrder = (frames) => {
  const rows = [];
  for (const frame of [...frames].sort((a, b) => a.y - b.y || a.x - b.x)) {
    const middle = frame.y + frame.height / 2;
    const row = rows.at(-1);
    if (row && middle < row[0].y + row[0].height) row.push(frame);
    else rows.push([frame]);
  }
  return rows.flatMap((row) => row.sort((a, b) => a.x - b.x || a.y - b.y));
};

const orderedFrames = (elements) => {
  const rank = (frame) => {
    const { order } = slideData(frame);
    return Number.isFinite(order) ? order : Infinity;
  };
  // the sort is stable, so equal ranks (a copied frame, or none at all) stay in reading order
  return inReadingOrder(elements.filter(isSlide)).sort((a, b) => {
    const [left, right] = [rank(a), rank(b)];
    return left === right ? 0 : left - right;
  });
};

export const slidesOf = (elements) =>
  orderedFrames(elements).map((frame) => ({
    id: frame.id,
    name: frame.name?.trim() || null,
    skipped: slideData(frame).skipped === true,
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
  }));

// A frame dragged to nothing has no size to fit on screen.
export const playableSlides = (elements) =>
  slidesOf(elements).filter((slide) => !slide.skipped && slide.width > 0 && slide.height > 0);

// Where to start: the given slide, or the next one after it that isn't skipped.
export const startIndex = (elements, id) => {
  const playable = playableSlides(elements);
  const all = slidesOf(elements);
  const from = all.findIndex((slide) => slide.id === id);
  if (from === -1) return 0;
  const start = all.slice(from).find((slide) => playable.some((other) => other.id === slide.id));
  return start ? playable.findIndex((slide) => slide.id === start.id) : playable.length - 1;
};

// The one slide the canvas selection is in, if any.
export const selectedSlideId = (elements, selectedElementIds = {}) => {
  const ids = new Set();
  for (const element of elements) {
    if (!selectedElementIds[element.id] || element.isDeleted) continue;
    ids.add(element.type === "frame" ? element.id : (element.frameId ?? null));
  }
  return ids.size === 1 ? [...ids][0] : null;
};

const withSlideData = (frame, patch) =>
  newElementWith(frame, {
    customData: { ...frame.customData, slide: { ...slideData(frame), ...patch } },
  });

// Every slide with a customData, if only an empty one (see `edit` in useSlides).
export const withRoomForData = (elements) =>
  elements.some((element) => isSlide(element) && !element.customData)
    ? elements.map((element) =>
        isSlide(element) && !element.customData
          ? newElementWith(element, { customData: {} })
          : element,
      )
    : elements;

// Gives every slide its place in `ids`, touching only the frames whose place changes.
const withOrder = (elements, ids) => {
  const place = new Map(ids.map((id, index) => [id, index]));
  return elements.map((element) =>
    place.has(element.id) && slideData(element).order !== place.get(element.id)
      ? withSlideData(element, { order: place.get(element.id) })
      : element,
  );
};

export const moveSlide = (elements, id, toIndex) => {
  const ids = orderedFrames(elements).map((frame) => frame.id);
  const from = ids.indexOf(id);
  const to = Math.max(0, Math.min(ids.length - 1, toIndex));
  if (from === -1 || from === to) return elements;
  ids.splice(to, 0, ...ids.splice(from, 1));
  return withOrder(elements, ids);
};

export const setSlideSkipped = (elements, id, skipped) =>
  elements.map((element) => (element.id === id ? withSlideData(element, { skipped }) : element));

export const renameSlide = (elements, id, name) => {
  const next = name.trim() || null;
  return elements.map((element) =>
    element.id === id && (element.name ?? null) !== next
      ? newElementWith(element, { name: next })
      : element,
  );
};

// The frame, what is in it, and the labels of what is in it. An arrow from outside that pointed
// into the slide stays, and lets go.
export const deleteSlide = (elements, id) => {
  const gone = new Set([id]);
  for (const element of elements) if (element.frameId === id) gone.add(element.id);
  for (const element of elements) if (gone.has(element.containerId)) gone.add(element.id);
  return elements.map((element) => {
    if (element.isDeleted) return element;
    if (gone.has(element.id)) return newElementWith(element, { isDeleted: true });
    const released = {
      ...(gone.has(element.startBinding?.elementId) && { startBinding: null }),
      ...(gone.has(element.endBinding?.elementId) && { endBinding: null }),
    };
    return Object.keys(released).length ? newElementWith(element, released) : element;
  });
};

const overlaps = (box, [x1, y1, x2, y2]) =>
  box.x < x2 && box.x + box.width > x1 && box.y < y2 && box.y + box.height > y1;

// Right of the given slide, or of the drawing when there are no slides yet, moved further right
// past anything already there. On an empty canvas, the middle of the window.
const placeNewSlide = (live, beside, appState) => {
  const { width, height } = beside ?? NEW_SLIDE;
  const gap = Math.round(width / 10);
  if (live.length === 0) {
    const zoom = appState.zoom.value;
    return {
      x: appState.width / 2 / zoom - appState.scrollX - width / 2,
      y: appState.height / 2 / zoom - appState.scrollY - height / 2,
      width,
      height,
    };
  }
  const [, top, right] = getCommonBounds(live);
  const box = beside
    ? { x: beside.x + beside.width + gap, y: beside.y, width, height }
    : { x: right + gap, y: top, width, height };
  const bounds = live.map((element) => getCommonBounds([element]));
  for (;;) {
    const blocking = bounds.filter((other) => overlaps(box, other));
    if (blocking.length === 0) return box;
    box.x = Math.max(...blocking.map((other) => other[2])) + gap;
  }
};

// The selected elements a new slide can go around: the ones not in a frame yet, with their labels.
export const selectionForSlide = (elements, selectedElementIds = {}) => {
  const free = (element) => !element.isDeleted && element.type !== "frame" && !element.frameId;
  const ids = new Set(
    elements
      .filter((element) => selectedElementIds[element.id] && free(element))
      .map(({ id }) => id),
  );
  for (const element of elements) if (ids.has(element.containerId)) ids.add(element.id);
  return elements.filter((element) => ids.has(element.id) && free(element));
};

const around = (elements) => {
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const pad = Math.max(20, Math.round(Math.max(x2 - x1, y2 - y1) * 0.05));
  return { x: x1 - pad, y: y1 - pad, width: x2 - x1 + pad * 2, height: y2 - y1 + pad * 2 };
};

// Puts `id` in the deck right after the slide `afterId`, or last.
const placeInDeck = (elements, ids, id, afterId) => {
  const order = [...ids];
  const after = order.indexOf(afterId);
  order.splice(after === -1 ? order.length : after + 1, 0, id);
  return withOrder(elements, order);
};

// A slide right after `afterId` (or last): a frame around what is selected, or an empty one the
// size of the slide before it (16:9 for the first).
export const addSlide = (elements, appState, afterId = null) => {
  const live = elements.filter((element) => !element.isDeleted);
  const frames = orderedFrames(elements);
  const wrapped = selectionForSlide(elements, appState.selectedElementIds);
  const beside = frames.find((frame) => frame.id === afterId) ?? frames.at(-1);
  const box = wrapped.length > 0 ? around(wrapped) : placeNewSlide(live, beside, appState);
  const [created] = convertToExcalidrawElements([{ type: "frame", children: [], ...box }]);
  const frame = { ...created, ...box, name: null };
  const inside = new Set(wrapped.map((element) => element.id));
  const next = elements.map((element) =>
    inside.has(element.id) ? newElementWith(element, { frameId: frame.id }) : element,
  );
  return {
    elements: placeInDeck(
      [...next, frame],
      frames.map((other) => other.id),
      frame.id,
      afterId,
    ),
    id: frame.id,
  };
};

const newId = () => window.crypto.randomUUID().replaceAll("-", "").slice(0, 21);

// A copy of a slide and everything in it, in free space beside it and next in the deck. Links
// between the copied elements point at the copies; arrows to things outside let go.
export const duplicateSlide = (elements, id, appState) => {
  const live = elements.filter((element) => !element.isDeleted);
  const frames = orderedFrames(elements);
  const original = frames.find((frame) => frame.id === id);
  if (!original) return { elements, id: null };
  const inside = new Set([id]);
  for (const element of live) if (element.frameId === id) inside.add(element.id);
  for (const element of live) if (inside.has(element.containerId)) inside.add(element.id);
  const box = placeNewSlide(live, original, appState);
  const copied = live.filter((element) => inside.has(element.id));
  const ids = new Map(copied.map((element) => [element.id, newId()]));
  const groups = new Map();
  const groupFor = (group) => {
    if (!groups.has(group)) groups.set(group, newId());
    return groups.get(group);
  };
  const binding = (bound) =>
    bound && ids.has(bound.elementId) ? { ...bound, elementId: ids.get(bound.elementId) } : null;
  const copies = copied.map((element) => ({
    ...window.structuredClone(element),
    id: ids.get(element.id),
    // Excalidraw gives it a place in the drawing's order
    index: null,
    x: element.x + box.x - original.x,
    y: element.y + box.y - original.y,
    groupIds: (element.groupIds ?? []).map(groupFor),
    frameId: ids.get(element.frameId) ?? null,
    boundElements:
      element.boundElements
        ?.filter((bound) => ids.has(bound.id))
        .map((bound) => ({ ...bound, id: ids.get(bound.id) })) ?? null,
    ...("containerId" in element && { containerId: ids.get(element.containerId) ?? null }),
    ...("startBinding" in element && { startBinding: binding(element.startBinding) }),
    ...("endBinding" in element && { endBinding: binding(element.endBinding) }),
  }));
  const copyId = ids.get(id);
  return {
    elements: placeInDeck(
      [...elements, ...copies],
      frames.map((frame) => frame.id),
      copyId,
      id,
    ),
    id: copyId,
  };
};
