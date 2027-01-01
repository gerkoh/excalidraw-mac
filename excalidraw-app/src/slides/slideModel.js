import {
  convertToExcalidrawElements,
  getCommonBounds,
  newElementWith,
} from "@excalidraw/excalidraw";

// Slides are the drawing's frames. Each frame can carry `customData.slide`:
//   order    its place in the deck; a frame without one comes after those with one
//   skipped  kept in the deck but left out when presenting
//   section  the named part of the deck it is in; neighbours with the same name are one section
//   title    it is its section's title slide
// It lives on the frame, so it is saved in the .excalidraw file, copied with the frame and undone
// with ⌘Z. Every edit here takes the scene's elements and returns the elements to set.

export const NEW_SLIDE = { width: 960, height: 540 };

const isSlide = (element) => element.type === "frame" && !element.isDeleted;
const slideData = (frame) => frame.customData?.slide ?? {};
const sectionName = (frame) => {
  const { section } = slideData(frame);
  return typeof section === "string" && section.trim() ? section.trim() : null;
};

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
    section: sectionName(frame),
    title: slideData(frame).title === true,
    x: frame.x,
    y: frame.y,
    width: frame.width,
    height: frame.height,
  }));

// The deck's sections, from slidesOf's list: each run of neighbouring slides with the same section
// name. Slides without one are in no section.
export const sectionsOf = (slides) => {
  const sections = [];
  let previous = null;
  for (const slide of slides) {
    if (slide.section && previous?.section === slide.section) sections.at(-1).ids.push(slide.id);
    else if (slide.section) sections.push({ name: slide.section, ids: [slide.id] });
    previous = slide;
  }
  const byId = new Map(slides.map((slide) => [slide.id, slide]));
  return sections.map((section) => ({
    ...section,
    skipped: section.ids.every((id) => byId.get(id).skipped),
    titleId: section.ids.find((id) => byId.get(id).title) ?? null,
  }));
};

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
export const withOrder = (elements, ids) => {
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

export const setSlidesSkipped = (elements, ids, skipped) => {
  const wanted = new Set(ids);
  return elements.map((element) =>
    wanted.has(element.id) && isSlide(element) && (slideData(element).skipped === true) !== skipped
      ? withSlideData(element, { skipped })
      : element,
  );
};

// Several slides picked in the panel: what a ⌘-click or a ⇧-click on `id` makes of the pick.
// `order` is the deck's ids. A ⌘-click adds or takes away one slide (never the last one), a
// ⇧-click picks everything from where the pick started (`anchor`) to the slide.
export const pickSlides = (order, { picked, anchor }, id, how) => {
  if (how === "range") {
    const from = order.indexOf(anchor);
    const to = order.indexOf(id);
    if (from === -1 || to === -1) return { picked: [id], anchor: id };
    return { picked: order.slice(Math.min(from, to), Math.max(from, to) + 1), anchor };
  }
  const chosen = new Set(picked);
  if (chosen.has(id) && chosen.size > 1) chosen.delete(id);
  else chosen.add(id);
  return { picked: order.filter((other) => chosen.has(other)), anchor: id };
};

// --- Sections ---

const sectionAround = (elements, id) =>
  sectionsOf(slidesOf(elements)).find((section) => section.ids.includes(id)) ?? null;

export const setSlideSection = (elements, ids, name) => {
  const wanted = new Set(ids);
  const section = name?.trim() || null;
  return elements.map((element) =>
    wanted.has(element.id) && isSlide(element) && sectionName(element) !== section
      ? withSlideData(element, { section })
      : element,
  );
};

// A section from this slide on: it and the slides after it that were in the same section (or in
// none, like it) get the name.
export const startSection = (elements, id, name) => {
  const slides = slidesOf(elements);
  const from = slides.findIndex((slide) => slide.id === id);
  if (from === -1) return elements;
  const ids = [];
  for (const slide of slides.slice(from)) {
    if (slide.section !== slides[from].section) break;
    ids.push(slide.id);
  }
  return setSlideSection(elements, ids, name);
};

// Several slides as a section of their own: they are brought together where the first of them
// is, in their order, and given the name.
export const groupIntoSection = (elements, ids, name) => {
  const order = orderedFrames(elements).map((frame) => frame.id);
  const wanted = new Set(ids);
  const chosen = order.filter((id) => wanted.has(id));
  if (chosen.length === 0) return elements;
  const rest = order.filter((id) => !wanted.has(id));
  const before = order.slice(0, order.indexOf(chosen[0])).filter((id) => !wanted.has(id));
  rest.splice(before.length, 0, ...chosen);
  return setSlideSection(withOrder(elements, rest), chosen, name);
};

// A moved slide joins the section it lands in: that of the slide before it, or of the one after
// when it is now first.
export const joinSection = (elements, id) => {
  const slides = slidesOf(elements);
  const at = slides.findIndex((slide) => slide.id === id);
  const neighbour = slides[at - 1] ?? slides[at + 1];
  return at === -1 ? elements : setSlideSection(elements, [id], neighbour?.section ?? null);
};

// Text as Excalidraw would size it.
const textOf = (text, fontSize) =>
  convertToExcalidrawElements([{ type: "text", x: 0, y: 0, text, fontSize }])[0];

// A section's name in the middle of its title slide: large, and smaller when the name is too
// long for the slide at that size, so the slide never has to grow to hold it.
const TITLE_MARGIN = 40;
const titleWords = (name, box) => {
  let text = textOf(name, Math.max(28, Math.round(box.height / 9)));
  const room = Math.max(1, box.width - 2 * TITLE_MARGIN);
  if (text.width > room) {
    text = textOf(name, Math.max(12, Math.floor((text.fontSize * room) / text.width)));
  }
  return {
    ...text,
    x: box.x + (box.width - text.width) / 2,
    y: box.y + (box.height - text.height) / 2,
  };
};

const SECTION_LABEL_SIZE = 40;
// Room a label takes above the row it names.
export const SECTION_LABEL_SPACE = 80;

// The name of a section above its row on the canvas. It is not in any slide.
export const newSectionLabel = (name, x, y) => ({
  ...textOf(name, SECTION_LABEL_SIZE),
  x,
  y,
  customData: { sectionLabel: name },
});

export const isSectionLabel = (element) =>
  element.type === "text" && !element.isDeleted && Boolean(element.customData?.sectionLabel);

// The section this slide is in gets another name, and so do its label and title slide. No name
// takes the section away: its slides stay, its label goes.
export const renameSection = (elements, id, name) => {
  const section = sectionAround(elements, id);
  const next = name?.trim() || null;
  if (!section || section.name === next) return elements;
  const title = elements.find((element) => element.id === section.titleId);
  return setSlideSection(elements, section.ids, next).map((element) => {
    if (element.isDeleted) return element;
    if (isSectionLabel(element) && element.customData.sectionLabel === section.name) {
      if (!next) return newElementWith(element, { isDeleted: true });
      const { width, height } = textOf(next, element.fontSize);
      return newElementWith(element, {
        text: next,
        originalText: next,
        width,
        height,
        customData: { ...element.customData, sectionLabel: next },
      });
    }
    if (!next || !title) return element;
    if (element.id === title.id && element.name === section.name) {
      return newElementWith(element, { name: next });
    }
    if (element.frameId === title.id && element.customData?.sectionTitle) {
      const { text, originalText, fontSize, width, height, x, y } = titleWords(next, title);
      return newElementWith(element, { text, originalText, fontSize, width, height, x, y });
    }
    return element;
  });
};

export const setSectionSkipped = (elements, id, skipped) => {
  const ids = new Set(sectionAround(elements, id)?.ids);
  return elements.map((element) =>
    ids.has(element.id) && slideData(element).skipped !== skipped
      ? withSlideData(element, { skipped })
      : element,
  );
};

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

export const deleteSlides = (elements, ids) =>
  ids.reduce((left, id) => deleteSlide(left, id), elements);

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
  // a slide added after another is in that slide's section
  const section = afterId && beside ? sectionName(beside) : null;
  const frame = {
    ...created,
    ...box,
    name: null,
    ...(section && { customData: { slide: { section } } }),
  };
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
// What ties an element to its copies on other slides: the id of the one first copied. While
// presenting, an element carried over from the slide before moves to its new place.
export const carryKey = (element) => {
  const carry = element.customData?.carry;
  // For a few builds the slide tools linked every node to the node with its id on any other
  // slide, asked or not, which tied unrelated tables and diagrams together. Those links are a
  // drawn element carrying its own id's ending, and no longer count.
  if (!carry || (element.customData.drawn && element.id.endsWith(`:${carry}`))) return element.id;
  return carry;
};

// Copies of elements, moved by (dx, dy), linked to each other and not to the originals: ids,
// groups, labels and arrows all point at the copies. Each copy is carried over from its original.
const copiesOf = (copied, { dx, dy, frameFor }) => {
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
    x: element.x + dx,
    y: element.y + dy,
    groupIds: (element.groupIds ?? []).map(groupFor),
    frameId: frameFor(element, ids),
    boundElements:
      element.boundElements
        ?.filter((bound) => ids.has(bound.id))
        .map((bound) => ({ ...bound, id: ids.get(bound.id) })) ?? null,
    ...("containerId" in element && { containerId: ids.get(element.containerId) ?? null }),
    ...("startBinding" in element && { startBinding: binding(element.startBinding) }),
    ...("endBinding" in element && { endBinding: binding(element.endBinding) }),
    ...(element.type !== "frame" && {
      customData: { ...element.customData, carry: carryKey(element) },
    }),
  }));
  return { copies, ids };
};

// Copies the given elements (with their labels) to the same place on the next slide, for a
// diagram that builds up or changes from slide to slide. Returns the copies' ids, and the slide
// they went to; nothing changes when they aren't all on one slide, or it is the last one.
export const carryToNextSlide = (elements, ids) => {
  const live = elements.filter((element) => !element.isDeleted);
  const chosen = new Set(ids);
  for (const element of live) if (chosen.has(element.containerId)) chosen.add(element.id);
  const copied = live.filter((element) => chosen.has(element.id) && element.type !== "frame");
  const from = new Set(copied.map((element) => element.frameId));
  const frames = orderedFrames(elements);
  const at = frames.findIndex((frame) => from.has(frame.id));
  const next = frames[at + 1];
  if (copied.length === 0 || from.size !== 1 || at === -1 || !next) {
    return { elements, ids: [], slideId: null };
  }
  const { copies } = copiesOf(copied, {
    dx: next.x - frames[at].x,
    dy: next.y - frames[at].y,
    frameFor: () => next.id,
  });
  return {
    elements: [...elements, ...copies],
    ids: copies.map((copy) => copy.id),
    slideId: next.id,
  };
};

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
  const { copies, ids } = copiesOf(copied, {
    dx: box.x - original.x,
    dy: box.y - original.y,
    frameFor: (element, made) => made.get(element.frameId) ?? null,
  });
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

// A slide that only names its section, first in it: what a talk shows between its parts. Every
// title slide is the size of the deck's middle-sized slide, so they match each other, and it is
// placed beside its section's first slide.
export const addSectionTitle = (elements, id, appState) => {
  const section = sectionAround(elements, id);
  if (!section || section.titleId) return { elements, id: section?.titleId ?? null };
  const live = elements.filter((element) => !element.isDeleted);
  const frames = orderedFrames(elements);
  const first = frames.find((frame) => frame.id === section.ids[0]);
  const sized = frames
    .filter((other) => slideData(other).title !== true)
    .sort((a, b) => a.width * a.height - b.width * b.height);
  const { width, height } = sized[Math.floor((sized.length - 1) / 2)] ?? first;
  const box = placeNewSlide(live, { x: first.x, y: first.y, width, height }, appState);
  const [created] = convertToExcalidrawElements([{ type: "frame", children: [], ...box }]);
  const frame = {
    ...created,
    ...box,
    name: section.name,
    // the title slide of a section that is skipped is skipped with it
    customData: {
      slide: {
        section: section.name,
        title: true,
        ...(section.ids.every(
          (member) => slideData(frames.find((other) => other.id === member)).skipped,
        ) && { skipped: true }),
      },
    },
  };
  const words = {
    ...titleWords(section.name, box),
    frameId: frame.id,
    customData: { sectionTitle: true },
  };
  const ids = frames.map((other) => other.id);
  ids.splice(ids.indexOf(first.id), 0, frame.id);
  // the title slide names the row from now on: a label over it would say the same thing twice
  const unlabelled = elements.map((element) =>
    isSectionLabel(element) && element.customData.sectionLabel === section.name
      ? newElementWith(element, { isDeleted: true })
      : element,
  );
  return { elements: withOrder([...unlabelled, frame, words], ids), id: frame.id };
};
