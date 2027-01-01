import dagre from "@dagrejs/dagre";
import { linkedId, linkToElement } from "../slides/links";
import { isVideo, videoPath } from "../video/videoScene";
import {
  FONT_FAMILY,
  convertToExcalidrawElements,
  restoreElements,
  getCommonBounds,
  getNonDeletedElements,
  newElementWith,
} from "@excalidraw/excalidraw";
import {
  NEW_SLIDE,
  SECTION_LABEL_SPACE,
  addSectionTitle,
  deleteSlide,
  isSectionLabel,
  newSectionLabel,
  joinSection,
  renameSection,
  sectionsOf,
  setSectionSkipped,
  setSlideSection,
  setSlideSkipped,
  carryKey,
  slidesOf,
  withOrder,
} from "../slides/slideModel";

// Scene edits an assistant asks for over MCP, kept free of React and Electron so they can be tested.
// Each function takes the current scene elements and returns the elements to set.

// Space between what is already on the canvas and what an assistant adds.
const PLACEMENT_GAP = 120;

const round = (value) => Math.round(value * 100) / 100;

// What an assistant reads back: enough to refer to and reason about elements, without
// Excalidraw's bookkeeping fields (seed, version, nonce, index, ...).
export const summarizeElements = (elements) => {
  const live = getNonDeletedElements(elements);
  const byId = new Map(live.map((element) => [element.id, element]));
  const labelOf = (element) => {
    const bound = element.boundElements?.find((entry) => entry.type === "text");
    return bound ? (byId.get(bound.id)?.text ?? undefined) : undefined;
  };
  return (
    live
      // A shape's label is reported on the shape, not as its own element.
      .filter((element) => !(element.type === "text" && element.containerId))
      .map((element) => {
        const summary = {
          id: element.id,
          type: element.type,
          x: round(element.x),
          y: round(element.y),
          width: round(element.width),
          height: round(element.height),
        };
        if (element.type === "text") summary.text = element.text;
        // a frame is a slide: what the Slides panel says about it
        const slide = element.type === "frame" ? element.customData?.slide : undefined;
        if (slide?.section) summary.section = slide.section;
        if (slide?.skipped) summary.skipped = true;
        // linked to its copy on a neighbouring slide: the two share this, and move as one thing
        // when presented
        if (carryKey(element) !== element.id) summary.sameAs = carryKey(element);
        // a LaTeX formula (an image that keeps its source), from insert_math or the dialog
        if (element.type === "image" && typeof element.customData?.latex === "string") {
          summary.latex = element.customData.latex;
        }
        // a graph of functions of x, from plot_graph or the graph dialog
        const plot = element.type === "image" ? element.customData?.plot : undefined;
        if (Array.isArray(plot?.functions)) {
          summary.graph = {
            functions: plot.functions.map((fn) => fn.expression),
            xRange: plot.xRange,
            ...(plot.yRange && { yRange: plot.yRange }),
          };
        }
        // a block of highlighted code, from insert_code or the code dialog
        const code = element.type === "image" ? element.customData?.code : undefined;
        if (typeof code?.source === "string") {
          summary.code = { language: code.language, source: code.source };
        }
        // a table of records, from insert_table: what it was drawn from
        const table = element.type === "image" ? element.customData?.table : undefined;
        if (Array.isArray(table?.columns)) summary.table = table;
        // a picture's note on what it shows and where it came from, from insert_image
        const note = element.type === "image" ? element.customData?.image : undefined;
        if (typeof note?.description === "string") summary.description = note.description;
        if (typeof note?.source === "string") summary.source = note.source;
        // a video file the drawing links to, from insert_video or dropped in by the user
        if (isVideo(element)) {
          summary.video = { path: videoPath(element) };
          const video = element.customData?.video;
          if (typeof video?.description === "string") summary.description = video.description;
        }
        const label = labelOf(element);
        if (label !== undefined) summary.label = label;
        // a frame's title, which add_elements also takes as its label
        else if (element.type === "frame" && element.name) summary.label = element.name;
        if (element.strokeColor !== "#1e1e1e") summary.strokeColor = element.strokeColor;
        if (element.backgroundColor !== "transparent")
          summary.backgroundColor = element.backgroundColor;
        if (element.type === "arrow" || element.type === "line") {
          if (element.startBinding) summary.from = element.startBinding.elementId;
          if (element.endBinding) summary.to = element.endBinding.elementId;
        }
        if (element.type === "arrow" && element.elbowed) summary.elbowed = true;
        // a freehand stroke is "draw" to add_elements; how long it is says more than its points
        if (element.type === "freedraw") {
          summary.type = "draw";
          summary.points = element.points.length;
        }
        // the part of a picture that is shown, in shares of the whole of it
        if (element.type === "image" && element.crop) {
          const { x, y, width, height, naturalWidth, naturalHeight } = element.crop;
          summary.crop = {
            x: round(x / naturalWidth),
            y: round(y / naturalHeight),
            width: round(width / naturalWidth),
            height: round(height / naturalHeight),
          };
        }
        if (element.angle) summary.angle = round(element.angle);
        if (element.locked) summary.locked = true;
        if (element.groupIds?.length) summary.groupIds = element.groupIds;
        if (element.frameId) summary.frameId = element.frameId;
        // a click on it goes to another element or slide; a web link is given as it is
        if (element.link) {
          const to = linkedId(element.link);
          if (to) summary.linkTo = to;
          else summary.link = element.link;
        }
        return summary;
      })
  );
};

// Fonts an assistant can pick, by what they look like. Looked up when used, not at load, so code
// that stubs out Excalidraw (the App tests) can still import this module.
const FONT_NAMES = { "hand-drawn": "Excalifont", normal: "Nunito", code: "Comic Shanns" };
export const fontFamilyId = (name) => FONT_FAMILY[FONT_NAMES[name]];

// Space between a frame's edge and the elements inside it.
const FRAME_PADDING = 28;

// Every element needs a position, except a frame drawn around its children and an arrow
// attached at both ends (it runs between the two shapes).
const checkPositions = (specs, given = specs) => {
  for (const [index, spec] of specs.entries()) {
    const sizedByChildren = spec.type === "frame" && spec.children?.length;
    const attached = spec.type === "arrow" && spec.from && spec.to && !spec.points;
    if (sizedByChildren || attached) continue;
    if (typeof spec.x !== "number" || typeof spec.y !== "number") {
      const hint =
        spec.type === "arrow" ? " (or both from and to, without points, to attach it)" : "";
      // by its place in the list: an id made up here means nothing to the caller
      const name = given[index]?.id ? `"${given[index].id}"` : `${index + 1} (${spec.type})`;
      throw new Error(`Element ${name} needs x and y${hint}.`);
    }
  }
};

// Frames can hold anything but other frames, whether made in this call or already in the drawing.
const checkFrames = (specs, existingById) => {
  const newById = new Map(specs.filter((spec) => spec.id).map((spec) => [spec.id, spec]));
  const find = (id) => newById.get(id) ?? existingById.get(id);
  for (const spec of specs) {
    if (spec.frameId && find(spec.frameId)?.type !== "frame") {
      throw new Error(`"${spec.frameId}" is not a frame in this call or in the drawing.`);
    }
    if (spec.type !== "frame") {
      if (spec.children?.length) throw new Error(`Only frames take "children".`);
      continue;
    }
    if (spec.frameId) throw new Error("A frame can't be inside another frame.");
    for (const id of spec.children ?? []) {
      const child = find(id);
      if (!child) {
        throw new Error(
          `Frame ${spec.id ?? "(no id)"} lists "${id}", which is neither in this call nor in ` +
            "the drawing. Call read_drawing_json for the ids in the drawing.",
        );
      }
      if (child.type === "frame") throw new Error("A frame can't be inside another frame.");
    }
  }
};

// Puts elements in a frame, or takes them out (frameId null). Labels go with their shapes, and
// an arrow goes with the shapes it connects: in when both ends are in, out when one leaves.
const setFrame = (elements, ids, frameId) => {
  const moving = new Set(ids);
  const inside = new Set(moving);
  if (frameId) for (const e of elements) if (e.frameId === frameId) inside.add(e.id);
  const next = new Map(ids.map((id) => [id, frameId]));
  for (const arrow of elements) {
    if (arrow.type !== "arrow" || arrow.isDeleted || moving.has(arrow.id)) continue;
    const ends = [arrow.startBinding?.elementId, arrow.endBinding?.elementId];
    if (!ends.some((id) => moving.has(id))) continue;
    if (frameId && ends.every((id) => inside.has(id))) next.set(arrow.id, frameId);
    else if (arrow.frameId && arrow.frameId !== frameId) next.set(arrow.id, null);
  }
  for (const e of elements) if (next.has(e.containerId)) next.set(e.id, next.get(e.containerId));
  const moved = elements.map((element) =>
    next.has(element.id) && (element.frameId ?? null) !== next.get(element.id)
      ? newElementWith(element, { frameId: next.get(element.id) })
      : element,
  );
  return giveUpRoom(elements, moved);
};

// A frame that things were taken out of gives up the room only they needed: each side they
// reached past what is left comes in to what is left. A frame left empty keeps its size.
const giveUpRoom = (before, after) => {
  const now = new Map(after.map((element) => [element.id, element.frameId ?? null]));
  const gone = Map.groupBy(
    before.filter((e) => !e.isDeleted && e.frameId && now.get(e.id) !== e.frameId),
    (e) => e.frameId,
  );
  let elements = after;
  for (const [frameId, leavers] of gone) {
    const frame = after.find((e) => e.id === frameId && !e.isDeleted);
    const left = after.filter((e) => e.frameId === frameId && !e.isDeleted);
    if (frame?.type !== "frame" || left.length === 0) continue;
    const [gx1, gy1, gx2, gy2] = getCommonBounds(leavers);
    const [x1, y1, x2, y2] = getCommonBounds(left);
    const x = gx1 < x1 ? Math.max(frame.x, x1 - FRAME_PADDING) : frame.x;
    const y = gy1 < y1 ? Math.max(frame.y, y1 - FRAME_PADDING) : frame.y;
    const right = frame.x + frame.width;
    const bottom = frame.y + frame.height;
    const size = {
      x,
      y,
      width: (gx2 > x2 ? Math.min(right, x2 + FRAME_PADDING) : right) - x,
      height: (gy2 > y2 ? Math.min(bottom, y2 + FRAME_PADDING) : bottom) - y,
    };
    if (["x", "y", "width", "height"].every((key) => size[key] === frame[key])) continue;
    elements = elements.map((e) => (e.id === frameId ? newElementWith(e, size) : e));
  }
  return elements;
};

// A frame hides whatever sticks out of it, so it grows to hold what is in it. A frame without a
// size yet (box null) is drawn around its contents.
const fitFrame = (elements, frameId, box) => {
  const members = elements.filter((e) => e.frameId === frameId && !e.isDeleted);
  if (members.length === 0) return elements;
  const [x1, y1, x2, y2] = getCommonBounds(members);
  const holds =
    box && x1 >= box.x && y1 >= box.y && x2 <= box.x + box.width && y2 <= box.y + box.height;
  if (holds) return elements;
  const left = Math.min(x1 - FRAME_PADDING, box?.x ?? Infinity);
  const top = Math.min(y1 - FRAME_PADDING, box?.y ?? Infinity);
  const right = Math.max(x2 + FRAME_PADDING, box ? box.x + box.width : -Infinity);
  const bottom = Math.max(y2 + FRAME_PADDING, box ? box.y + box.height : -Infinity);
  const size = { x: left, y: top, width: right - left, height: bottom - top };
  return elements.map((e) => (e.id === frameId ? newElementWith(e, size) : e));
};

// --- Arrow geometry ---

// Elements an arrow end can be bound to (Excalidraw binds arrows to these, not to lines).
const BINDABLE_TYPES = new Set(["rectangle", "ellipse", "diamond", "text", "image", "frame"]);
// Space between a bound arrow's tip and the shape's outline.
const BINDING_GAP = 6;

const centerOf = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

// Where a ray from the shape's center toward `toward` leaves its outline, plus the binding gap.
const edgePoint = (shape, toward) => {
  const c = centerOf(shape);
  const dx = toward.x - c.x;
  const dy = toward.y - c.y;
  if (dx === 0 && dy === 0) return c;
  const a = Math.max(shape.width / 2, 1);
  const b = Math.max(Math.abs(shape.height) / 2, 1);
  let scale;
  if (shape.type === "ellipse") scale = 1 / Math.sqrt((dx / a) ** 2 + (dy / b) ** 2);
  else if (shape.type === "diamond") scale = 1 / (Math.abs(dx) / a + Math.abs(dy) / b);
  else
    scale = Math.min(
      dx === 0 ? Infinity : a / Math.abs(dx),
      dy === 0 ? Infinity : b / Math.abs(dy),
    );
  const length = Math.hypot(dx, dy);
  return {
    x: c.x + dx * scale + (dx / length) * BINDING_GAP,
    y: c.y + dy * scale + (dy / length) * BINDING_GAP,
  };
};

// ---- right-angle (elbow) arrows -----------------------------------------------------------

// How far from a shape's side an elbow arrow starts: Excalidraw's own distance for them.
const ELBOW_GAP = 5;
const boxOf = (shape) => ({
  left: shape.x,
  right: shape.x + shape.width,
  top: shape.y,
  bottom: shape.y + Math.abs(shape.height ?? 0),
});
// a loose end is a box with no size
const pointBox = (point) => ({ x: point.x, y: point.y, width: 0, height: 0 });

// The sides an elbow arrow leaves one box by and enters the other: facing each other across
// the wider gap between them, so the arrow runs through free space.
const elbowSides = (a, b) => {
  const A = boxOf(a);
  const B = boxOf(b);
  const gapX = Math.max(B.left - A.right, A.left - B.right);
  const gapY = Math.max(B.top - A.bottom, A.top - B.bottom);
  if (gapX >= gapY)
    return B.left - A.right >= A.left - B.right ? ["right", "left"] : ["left", "right"];
  return B.top - A.bottom >= A.top - B.bottom ? ["bottom", "top"] : ["top", "bottom"];
};

// The middle of a box's side, a gap out from it when a shape is there.
const sidePoint = (shape, side, gap) => {
  const box = boxOf(shape);
  const c = centerOf({ ...shape, height: Math.abs(shape.height ?? 0) });
  return {
    left: { x: box.left - gap, y: c.y },
    right: { x: box.right + gap, y: c.y },
    top: { x: c.x, y: box.top - gap },
    bottom: { x: c.x, y: box.bottom + gap },
  }[side];
};

// Where on a shape (as a share of its width and height) an elbow arrow's end is fixed. Not
// exactly the middle: Excalidraw keeps fixed points off 0.5 (normalizeFixedPoint).
const NEAR_HALF = 0.5001;
const FIXED_POINTS = {
  left: [0, NEAR_HALF],
  right: [1, NEAR_HALF],
  top: [NEAR_HALF, 0],
  bottom: [NEAR_HALF, 1],
};

// An elbow arrow's corners between two shapes or loose ends: straight when they line up,
// otherwise one step across halfway.
const elbowPath = (startShape, endShape, looseStart, looseEnd) => {
  const a = startShape ?? pointBox(looseStart);
  const b = endShape ?? pointBox(looseEnd);
  const [startSide, endSide] = elbowSides(a, b);
  const start = sidePoint(a, startSide, startShape ? ELBOW_GAP : 0);
  const end = sidePoint(b, endSide, endShape ? ELBOW_GAP : 0);
  const across = startSide === "left" || startSide === "right";
  let path;
  if (across) {
    const middle = (start.x + end.x) / 2;
    path =
      Math.abs(start.y - end.y) < 1
        ? [start, { x: end.x, y: start.y }]
        : [start, { x: middle, y: start.y }, { x: middle, y: end.y }, end];
  } else {
    const middle = (start.y + end.y) / 2;
    path =
      Math.abs(start.x - end.x) < 1
        ? [start, { x: start.x, y: end.y }]
        : [start, { x: start.x, y: middle }, { x: end.x, y: middle }, end];
  }
  return { path, startSide, endSide };
};

// What makes an arrow an elbow arrow to Excalidraw, with its ends fixed to the sides it uses.
const elbowFields = (arrow, { startSide, endSide }) => ({
  // marks the sides as picked for it, not by the user: they are picked again when its
  // shapes move (see resideElbows)
  customData: { ...arrow.customData, elbow: "auto" },
  elbowed: true,
  roundness: null,
  fixedSegments: null,
  startIsSpecial: null,
  endIsSpecial: null,
  ...(arrow.startBinding && {
    startBinding: { ...arrow.startBinding, gap: ELBOW_GAP, fixedPoint: FIXED_POINTS[startSide] },
  }),
  ...(arrow.endBinding && {
    endBinding: { ...arrow.endBinding, gap: ELBOW_GAP, fixedPoint: FIXED_POINTS[endSide] },
  }),
});

const pathFields = (path) => {
  const [origin] = path;
  const points = path.map((point) => [point.x - origin.x, point.y - origin.y]);
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);
  return {
    x: origin.x,
    y: origin.y,
    points,
    width: Math.max(...xs) - Math.min(...xs),
    height: Math.max(...ys) - Math.min(...ys),
  };
};

// Absolute points for an arrow: from the start shape's outline, through any route points
// (dagre's path around other nodes), to the end shape's outline. An end not bound to a
// shape stays where the spec put it.
const arrowPath = (spec, startShape, endShape) => {
  // An assistant's own waypoints are relative to x/y: the first and last are the loose ends,
  // the ones between are bends.
  const waypoints = spec.points?.map(([px, py]) => ({ x: spec.x + px, y: spec.y + py }));
  const route = spec.route ?? waypoints?.slice(1, -1) ?? [];
  const width = spec.width ?? 100;
  const height = spec.height ?? 0;
  const looseStart = waypoints?.[0] ?? { x: spec.x, y: spec.y };
  const looseEnd = waypoints?.at(-1) ?? { x: spec.x + width, y: spec.y + height };
  const aim = (fallback) => (shape) => (shape ? centerOf(shape) : fallback);
  const towardStart = route[0] ?? aim(looseEnd)(endShape);
  const towardEnd = route[route.length - 1] ?? aim(looseStart)(startShape);
  const start = startShape ? edgePoint(startShape, towardStart) : looseStart;
  const end = endShape ? edgePoint(endShape, towardEnd) : looseEnd;
  return [start, ...route, end];
};

// An assistant's element spec -> Excalidraw's element skeleton (the input of convertToExcalidrawElements).
// `from`/`to` are left out here and bound after conversion, so ends can attach to elements
// that already exist as well as to ones made in the same call.
const toSkeleton = (spec, shapeFor) => {
  const { label, from, to, text, group, fontFamily, curved, corners, elbowed, ...rest } = spec;
  const skeleton = { ...rest };
  // a freehand line is converted as a line, for its base fields, and made one after
  if (spec.type === "draw") skeleton.type = "line";
  // route and points are inputs to arrowPath; the converted element gets its own points
  delete skeleton.route;
  delete skeleton.points;
  // set by fillFrames, which also takes labels and arrows along
  delete skeleton.frameId;
  if (group) skeleton.groupIds = [group];
  if (fontFamily) skeleton.fontFamily = fontFamilyId(fontFamily);
  for (const end of ["startArrowhead", "endArrowhead"]) {
    if (spec[end] === "none") skeleton[end] = null;
  }
  if (spec.type === "frame") {
    // filled by fillFrames once everything is converted
    skeleton.children = [];
    // a frame's title is its name, drawn above it, not a label inside it
    if (label) skeleton.name = label;
  } else if (spec.type === "text") {
    skeleton.text = text ?? label ?? "";
  } else if (label) {
    skeleton.label = {
      text: label,
      ...(skeleton.fontFamily && { fontFamily: skeleton.fontFamily }),
      ...(spec.fontSize && { fontSize: spec.fontSize }),
    };
  }
  // Excalidraw's arrows are curved by default; bent arrows read better with sharp corners.
  if (spec.type === "arrow" || spec.type === "line") {
    const sharp = curved === false || (curved === undefined && (spec.points?.length ?? 0) > 2);
    skeleton.roundness = sharp || elbowed ? null : { type: 2 };
  }
  // Rounded corners, like the boxes draw_diagram makes, so mixed drawings look consistent;
  // sharp ones when asked. A diamond's are sharp unless asked.
  if (spec.type === "rectangle") skeleton.roundness = corners === "sharp" ? null : { type: 3 };
  if (spec.type === "diamond") skeleton.roundness = corners === "round" ? { type: 2 } : null;
  if (spec.type === "draw") {
    Object.assign(
      skeleton,
      pathFields(spec.points.map(([px, py]) => ({ x: spec.x + px, y: spec.y + py }))),
    );
  } else if (spec.type === "arrow" && elbowed) {
    const width = spec.width ?? 100;
    const loose = spec.points?.map(([px, py]) => ({ x: spec.x + px, y: spec.y + py }));
    const { path } = elbowPath(
      shapeFor(from),
      shapeFor(to),
      loose?.[0] ?? { x: spec.x, y: spec.y },
      loose?.at(-1) ?? { x: spec.x + width, y: spec.y + (spec.height ?? 0) },
    );
    Object.assign(skeleton, pathFields(path));
  } else if (spec.type === "arrow" || spec.type === "line") {
    Object.assign(skeleton, pathFields(arrowPath(spec, shapeFor(from), shapeFor(to))));
  }
  return skeleton;
};

const boundsOf = (elements) => {
  const live = getNonDeletedElements(elements);
  if (live.length === 0) return null;
  const [minX, minY, maxX, maxY] = getCommonBounds(live);
  return { minX, minY, maxX, maxY };
};

// Rough bounds of specs before conversion, without arrows (they follow the shapes) and frames
// that are sized by their children.
const specBounds = (specs) => {
  const boxes = specs.filter(
    (spec) => spec.type !== "arrow" && spec.type !== "line" && spec.x !== undefined,
  );
  if (boxes.length === 0) return null;
  return {
    minX: Math.min(...boxes.map((spec) => spec.x)),
    minY: Math.min(...boxes.map((spec) => spec.y)),
  };
};

const shiftSpecs = (specs, dx, dy) =>
  specs.map((spec) => ({
    ...spec,
    ...(spec.x !== undefined && { x: spec.x + dx }),
    ...(spec.y !== undefined && { y: spec.y + dy }),
    ...(spec.route && { route: spec.route.map((p) => ({ x: p.x + dx, y: p.y + dy })) }),
  }));

// Shifts new specs so they land to the right of the existing drawing, top-aligned,
// instead of on top of it.
const placeBesideExisting = (existing, specs) => {
  const current = boundsOf(existing);
  const incoming = specBounds(specs);
  if (!current || !incoming) return specs;
  return shiftSpecs(
    specs,
    current.maxX + PLACEMENT_GAP - incoming.minX,
    current.minY - incoming.minY,
  );
};

// Arrow ends may name a shape made in this call or one already in the drawing.
const checkReferences = (specs, existingById) => {
  const newIds = new Set(specs.map((spec) => spec.id).filter(Boolean));
  for (const spec of specs) {
    if (spec.type === "draw" && !(spec.points?.length >= 2)) {
      throw new Error('A "draw" element needs `points`: the stroke, relative to x/y.');
    }
    if (spec.elbowed && spec.type !== "arrow") {
      throw new Error(`Only an arrow can be elbowed; "${spec.id}" is a ${spec.type}.`);
    }
    for (const ref of [spec.from, spec.to]) {
      if (!ref) continue;
      if (spec.type !== "arrow" && spec.type !== "line") {
        throw new Error(`Only arrows and lines take "from"/"to"; "${spec.id}" is a ${spec.type}.`);
      }
      const target = newIds.has(ref)
        ? specs.find((candidate) => candidate.id === ref)
        : existingById.get(ref);
      if (!target) {
        throw new Error(
          `Arrow ${spec.id ?? "(no id)"} points at "${ref}", which is neither in this call nor ` +
            "in the drawing. Call read_drawing_json for the ids in the drawing.",
        );
      }
      if (!BINDABLE_TYPES.has(target.type)) {
        throw new Error(`Arrows cannot attach to "${ref}", a ${target.type}.`);
      }
    }
  }
};

// Records the binding on both sides, as Excalidraw does when you draw an arrow onto a shape.
const bindArrows = (specs, added, existing) => {
  const addedById = new Map(added.map((element) => [element.id, element]));
  const existingPatches = new Map();
  const addBound = (shapeId, arrowId) => {
    const target = addedById.get(shapeId);
    const entry = { id: arrowId, type: "arrow" };
    if (target) {
      addedById.set(shapeId, {
        ...target,
        boundElements: [...(target.boundElements ?? []), entry],
      });
    } else {
      const shape = existing.find((element) => element.id === shapeId);
      const prior = existingPatches.get(shapeId) ?? shape.boundElements ?? [];
      existingPatches.set(shapeId, [...prior, entry]);
    }
  };

  for (const spec of specs) {
    if (spec.type !== "arrow" || (!spec.from && !spec.to)) continue;
    const arrow = addedById.get(spec.id);
    const binding = (elementId) => ({ elementId, focus: 0, gap: BINDING_GAP });
    addedById.set(spec.id, {
      ...arrow,
      startBinding: spec.from ? binding(spec.from) : null,
      endBinding: spec.to ? binding(spec.to) : null,
    });
    if (spec.from) addBound(spec.from, spec.id);
    if (spec.to) addBound(spec.to, spec.id);
  }
  // An elbow arrow says so, and its ends are fixed to the sides of the shapes it runs between.
  const shapeOfId = (id) =>
    id ? (specs.find((spec) => spec.id === id) ?? existing.find((e) => e.id === id)) : null;
  for (const spec of specs) {
    if (spec.type !== "arrow" || !spec.elbowed) continue;
    const arrow = addedById.get(spec.id);
    const first = { x: arrow.x, y: arrow.y };
    const [lx, ly] = arrow.points.at(-1);
    const sides = elbowPath(shapeOfId(spec.from), shapeOfId(spec.to), first, {
      x: arrow.x + lx,
      y: arrow.y + ly,
    });
    addedById.set(spec.id, { ...arrow, ...elbowFields(arrow, sides) });
  }

  return {
    added: added.map((element) => addedById.get(element.id)),
    existing: existing.map((element) =>
      existingPatches.has(element.id)
        ? newElementWith(element, { boundElements: existingPatches.get(element.id) })
        : element,
    ),
  };
};

// Gives new frames their box and contents, and puts new elements in the frame they name.
const fillFrames = (elements, specs) => {
  const boxes = new Map();
  for (const spec of specs) {
    if (spec.type !== "frame") continue;
    const { x, y, width, height, children } = spec;
    const sized = [x, y, width, height].every((value) => value !== undefined);
    // an empty frame always has a position (see checkPositions); it is the size of a new slide
    const box =
      sized || !children?.length
        ? { x, y, width: width ?? NEW_SLIDE.width, height: height ?? NEW_SLIDE.height }
        : null;
    boxes.set(spec.id, box);
    if (box) elements = elements.map((e) => (e.id === spec.id ? { ...e, ...box } : e));
    if (children?.length) elements = setFrame(elements, children, spec.id);
  }
  const joining = Map.groupBy(
    specs.filter((spec) => spec.frameId),
    (spec) => spec.frameId,
  );
  for (const [frameId, members] of joining) {
    const ids = members.map((spec) => spec.id);
    elements = setFrame(elements, ids, frameId);
    if (!boxes.has(frameId))
      boxes.set(
        frameId,
        elements.find((e) => e.id === frameId),
      );
  }
  for (const [frameId, box] of boxes) elements = fitFrame(elements, frameId, box);
  return elements;
};

// A converted line as the freehand stroke Excalidraw's pen makes: the same points, drawn as
// one smooth stroke of even weight.
const asFreehand = (line) => {
  const base = { ...line };
  for (const key of ["startBinding", "endBinding", "startArrowhead", "endArrowhead", "polygon"]) {
    delete base[key];
  }
  return {
    ...base,
    type: "freedraw",
    roundness: null,
    pressures: [],
    simulatePressure: true,
    lastCommittedPoint: null,
  };
};

let generatedIdCount = 0;
const generatedId = () => `assistant-${Date.now().toString(36)}-${(generatedIdCount += 1)}`;

export const addElements = (existing, specs, { placement = "auto" } = {}) => {
  if (!Array.isArray(specs) || specs.length === 0) throw new Error("No elements to add.");
  const existingById = new Map(
    getNonDeletedElements(existing).map((element) => [element.id, element]),
  );
  for (const spec of specs) {
    if (spec.id && existingById.has(spec.id)) {
      throw new Error(`An element with id "${spec.id}" already exists in this drawing.`);
    }
  }
  // A deleted element keeps its id (for undo). Redrawing with that id replaces it, so an assistant
  // can delete something and draw it again under the same name.
  const reused = new Set(specs.map((spec) => spec.id).filter(Boolean));
  existing = existing.filter((element) => !(element.isDeleted && reused.has(element.id)));
  // Bindings and frames are recorded by id, so everything that uses them needs one.
  let prepared = specs.map((spec) =>
    spec.id ||
    !(
      spec.from ||
      spec.to ||
      spec.frameId ||
      spec.elbowed ||
      spec.type === "frame" ||
      spec.type === "draw"
    )
      ? spec
      : { ...spec, id: generatedId() },
  );
  checkPositions(prepared, specs);
  checkReferences(prepared, existingById);
  checkFrames(prepared, existingById);

  // Moving the new elements would detach them from the existing ones they connect to or frame.
  const connectsToExisting = prepared.some((spec) =>
    [spec.from, spec.to, spec.frameId, ...(spec.children ?? [])].some((id) => existingById.has(id)),
  );
  if (placement === "auto" && !connectsToExisting) {
    prepared = placeBesideExisting(existing, prepared);
  }

  const newShapes = new Map(prepared.filter((spec) => spec.id).map((spec) => [spec.id, spec]));
  const shapeFor = (id) => (id ? (newShapes.get(id) ?? existingById.get(id)) : null);
  const converted = convertToExcalidrawElements(
    prepared.map((spec) => toSkeleton(spec, shapeFor)),
    { regenerateIds: false },
  );
  const drawn = new Set(prepared.filter((spec) => spec.type === "draw").map((spec) => spec.id));
  const bound = bindArrows(
    prepared,
    converted.map((e) => (drawn.has(e.id) ? asFreehand(e) : e)),
    existing,
  );
  const elements = fillFrames([...bound.existing, ...bound.added], prepared);
  const addedIds = new Set(bound.added.map((element) => element.id));
  return { elements, added: elements.filter((element) => addedIds.has(element.id)) };
};

// Splits a long one-line label into balanced lines of at most about maxChars, at spaces.
export const wrapLabel = (text, maxChars) => {
  const value = String(text);
  if (value.includes("\n") || value.length <= maxChars) return value;
  const words = value.split(/\s+/);
  const lineCount = Math.ceil(value.length / maxChars);
  const target = Math.ceil(value.length / lineCount);
  const lines = [];
  let line = "";
  for (const word of words) {
    if (line && (line.length >= target || (line + " " + word).length > maxChars)) {
      lines.push(line);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(line);
  return lines.join("\n");
};

// Whether the segment a-b passes through the box (grown by `pad` on every side).
export const segmentHitsBox = (a, b, box, pad) => {
  const left = box.x - pad;
  const right = box.x + box.width + pad;
  const top = box.y - pad;
  const bottom = box.y + box.height + pad;
  // Liang-Barsky clipping: does any part of the segment fall inside the rectangle?
  let t0 = 0;
  let t1 = 1;
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const edges = [
    [-dx, a.x - left],
    [dx, right - a.x],
    [-dy, a.y - top],
    [dy, bottom - a.y],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const t = q / p;
    if (p < 0) t0 = Math.max(t0, t);
    else t1 = Math.min(t1, t);
    if (t0 > t1) return false;
  }
  return true;
};

// What a step is, as the shape people expect for it.
const KIND_SHAPES = { start: "ellipse", end: "ellipse", decision: "diamond" };
const shapeOf = (node) => node.shape ?? KIND_SHAPES[node.kind] ?? "rectangle";

// One background colour for each actor, in the order they first appear.
const ACTOR_COLORS = [
  "#a5d8ff",
  "#ffd8a8",
  "#b2f2bb",
  "#d0bfff",
  "#ffec99",
  "#ffc9c9",
  "#96f2d7",
  "#dee2e6",
];

// The colour each actor already has in the drawing, so that it keeps it on the next slide. A box
// drawn for an actor is marked with its name; of an actor's boxes, the colour most of them have
// counts, so one recoloured by hand to stand out doesn't change who the actor is. A drawing from
// before boxes were marked only says it in a slide's key.
export const actorColorsIn = (existing) => {
  const live = getNonDeletedElements(existing);
  const counts = new Map();
  const count = (actor, color) => {
    if (!actor || !color || color === "transparent") return;
    const colors = counts.get(actor) ?? counts.set(actor, new Map()).get(actor);
    colors.set(color, (colors.get(color) ?? 0) + 1);
  };
  for (const element of live) count(element.customData?.actor, element.backgroundColor);
  for (const element of live) {
    if (element.customData?.actor || !/(^|:)key-\d+$/.test(element.id)) continue;
    const label = live.find((other) => other.type === "text" && other.containerId === element.id);
    if (!counts.has(label?.text)) count(label?.text, element.backgroundColor);
  }
  return new Map(
    [...counts].map(([actor, colors]) => [
      actor,
      [...colors].reduce((most, next) => (next[1] > most[1] ? next : most))[0],
    ]),
  );
};

// nodes: [{ id, label, shape?, kind?, actor? }], edges: [{ from, to, label? }]
// `actorColors` is the colour an actor already has (see actorColorsIn); the others take the
// colours nobody has yet.
// With `slide` ({ id, title }), the whole diagram is one titled frame: its elements get the ids
// "<slide id>:<node id>", so two slides can both have a node called "start", and groups are
// drawn as dashed boxes (a frame can't hold frames).
export const layoutDiagram = ({
  nodes,
  edges = [],
  direction = "LR",
  groups = [],
  slide,
  actorColors = new Map(),
}) => {
  if (!Array.isArray(nodes) || nodes.length === 0) throw new Error("A diagram needs nodes.");
  const ids = new Set();
  for (const node of nodes) {
    if (ids.has(node.id)) throw new Error(`Duplicate node id "${node.id}".`);
    ids.add(node.id);
  }
  for (const edge of edges) {
    if (!ids.has(edge.from) || !ids.has(edge.to)) {
      throw new Error(`Edge ${edge.from} -> ${edge.to} refers to a node that does not exist.`);
    }
  }

  // Long one-line labels are wrapped, so a node isn't stretched into a long bar.
  const labelOf = (node) => wrapLabel(node.label ?? node.id, shapeOf(node) === "diamond" ? 9 : 16);
  const eid = (id) => (slide ? `${slide.id}:${id}` : id);
  const actors = [...new Set(nodes.map((node) => node.actor).filter(Boolean))];
  const taken = new Set(actorColors.values());
  const free = ACTOR_COLORS.filter((color) => !taken.has(color));
  const fills = new Map(
    actors.map((actor, index) => [
      actor,
      actorColors.get(actor) ?? free.shift() ?? ACTOR_COLORS[index % ACTOR_COLORS.length],
    ]),
  );
  const actorColor = (actor) => fills.get(actor);

  // Roughly fits Excalifont at 20px (about 11px a character, 26px a line), with padding.
  const textSize = (text) => {
    const lines = String(text).split("\n");
    const longest = Math.max(...lines.map((line) => line.length));
    return { width: longest * 11, height: lines.length * 26 };
  };

  const sizeOf = (node) => {
    const text = textSize(labelOf(node));
    const shape = shapeOf(node);
    if (shape === "diamond") {
      // Only the middle half of a diamond can hold text, so it needs about twice the room.
      return {
        width: Math.max(170, Math.min(360, text.width * 1.9 + 40)),
        height: Math.max(110, text.height * 2 + 40),
      };
    }
    if (shape === "ellipse") {
      return {
        width: Math.max(150, Math.min(340, text.width * 1.45 + 40)),
        height: Math.max(80, text.height * 1.45 + 34),
      };
    }
    return {
      width: Math.max(140, Math.min(300, text.width + 48)),
      height: Math.max(70, text.height + 40),
    };
  };

  // A note is a line or two beside its node: to the right when the flow runs down, below when
  // it runs across. The node's slot is widened on both sides, so it stays in line with the rest.
  const NOTE_GAP = 14;
  const sideways = direction === "LR" || direction === "RL";
  const noteOf = (node) => {
    if (!node.note) return null;
    const text = wrapLabel(node.note, 26);
    const lines = text.split("\n");
    return {
      text,
      width: Math.max(...lines.map((line) => line.length)) * 9,
      height: lines.length * 20,
    };
  };
  const slotOf = (node) => {
    const size = sizeOf(node);
    const note = noteOf(node);
    if (!note) return size;
    return sideways
      ? {
          width: Math.max(size.width, note.width),
          height: size.height + 2 * (NOTE_GAP + note.height),
        }
      : {
          width: size.width + 2 * (NOTE_GAP + note.width),
          height: Math.max(size.height, note.height),
        };
  };

  // A multigraph, so two edges between the same nodes keep their own labels and routes.
  // Groups ("Control plane", "Worker node 1") are dagre clusters: their nodes are laid out
  // together, and each becomes a titled frame around them.
  const groupOf = new Map();
  for (const group of groups) {
    if (ids.has(group.id)) throw new Error(`Group "${group.id}" has the same id as a node.`);
    for (const member of group.nodes ?? []) {
      if (!ids.has(member)) throw new Error(`Group "${group.id}" lists unknown node "${member}".`);
      if (groupOf.has(member)) throw new Error(`Node "${member}" is in more than one group.`);
      groupOf.set(member, group.id);
    }
  }

  const graph = new dagre.graphlib.Graph({ multigraph: true, compound: groups.length > 0 });
  graph.setGraph({
    rankdir: direction,
    nodesep: 70,
    edgesep: 30,
    ranksep: 90,
    marginx: 0,
    marginy: 0,
  });
  for (const node of nodes) graph.setNode(node.id, slotOf(node));
  for (const group of groups) graph.setNode(group.id, {});
  for (const [member, groupId] of groupOf) graph.setParent(member, groupId);
  // Labelled edges get room for the label, so dagre keeps nodes clear of it.
  edges.forEach((edge, index) => {
    const label = edge.label ? textSize(edge.label) : { width: 0, height: 0 };
    graph.setEdge(
      edge.from,
      edge.to,
      { width: label.width ? label.width + 40 : 0, height: label.height, labelpos: "c" },
      String(index),
    );
  });
  dagre.layout(graph);

  const boxes = new Map(
    nodes.map((node) => {
      const { x, y } = graph.node(node.id);
      const { width, height } = sizeOf(node);
      return [node.id, { x: x - width / 2, y: y - height / 2, width, height, cx: x, cy: y }];
    }),
  );

  // Groups that sit side by side across the flow (three worker nodes under one another) are
  // put in the order they were given. dagre orders them to cross the fewest arrows, which can
  // put "Worker node 3" over "Worker node 1"; a reader expects the order they are named in.
  // Each such group has a band of its own across the flow, so the bands are dealt out again in
  // the given order, keeping the gaps between them. Left alone: groups that share a band with
  // one another, and a run of bands with something else standing between them.
  const moved = new Set();
  {
    const [at, size, alongAt, alongSize] = sideways
      ? ["y", "height", "x", "width"]
      : ["x", "width", "y", "height"];
    // a node's room across the flow counts the note beside it
    const reach = (id, key, extent) => {
      const box = boxes.get(id);
      const slot = slotOf(nodes.find((node) => node.id === id));
      const middle = box[key] + box[extent] / 2;
      return [middle - slot[extent] / 2, middle + slot[extent] / 2];
    };
    const span = (members, key, extent) => {
      const reaches = members.map((id) => reach(id, key, extent));
      return [Math.min(...reaches.map(([lo]) => lo)), Math.max(...reaches.map(([, hi]) => hi))];
    };
    const overlap = ([lo1, hi1], [lo2, hi2]) => lo1 < hi2 && lo2 < hi1;
    const bands = groups
      .filter((group) => group.nodes?.length)
      .map((group, given) => ({
        given,
        members: group.nodes,
        across: span(group.nodes, at, size),
        along: span(group.nodes, alongAt, alongSize),
      }));
    // groups beside one another: those that overlap along the flow, one after another
    const runs = [];
    for (const band of bands) {
      const joined = runs.filter((run) => run.some((other) => overlap(other.along, band.along)));
      const run = [band, ...joined.flat()];
      for (const old of joined) runs.splice(runs.indexOf(old), 1);
      runs.push(run);
    }
    for (const run of runs) {
      const placed = [...run].sort((a, b) => a.across[0] - b.across[0]);
      const given = [...run].sort((a, b) => a.given - b.given);
      if (run.length < 2 || placed.every((band, index) => band === given[index])) continue;
      const apart = placed.every(
        (band, index) => index === 0 || placed[index - 1].across[1] <= band.across[0],
      );
      if (!apart) continue;
      const own = new Set(run.flatMap((band) => band.members));
      const whole = {
        across: [placed[0].across[0], placed.at(-1).across[1]],
        along: [
          Math.min(...run.map((band) => band.along[0])),
          Math.max(...run.map((band) => band.along[1])),
        ],
      };
      const between = nodes.some(
        (node) =>
          !own.has(node.id) &&
          overlap(reach(node.id, at, size), whole.across) &&
          overlap(reach(node.id, alongAt, alongSize), whole.along),
      );
      if (between) continue;
      let next = placed[0].across[0];
      given.forEach((band, index) => {
        const shift = next - band.across[0];
        next += band.across[1] - band.across[0];
        if (index < placed.length - 1)
          next += placed[index + 1].across[0] - placed[index].across[1];
        if (shift === 0) return;
        for (const id of band.members) {
          const box = boxes.get(id);
          box[at] += shift;
          box[sideways ? "cy" : "cx"] += shift;
          moved.add(id);
        }
      });
    }
  }

  const shapes = nodes.map((node) => {
    const { x, y, width, height } = boxes.get(node.id);
    const own = !node.backgroundColor && node.actor;
    const fill = node.backgroundColor ?? (node.actor ? actorColor(node.actor) : null);
    return {
      id: eid(node.id),
      type: shapeOf(node),
      x,
      y,
      width,
      height,
      label: labelOf(node),
      ...(fill && { backgroundColor: fill, fillStyle: "solid" }),
      // stored data (a file, a table, a saved run) rather than something that happens
      ...(node.kind === "data" && { strokeStyle: "dashed" }),
      // the one box the slide is about
      ...(node.highlight && { strokeColor: "#e03131", strokeWidth: 4 }),
      // who it is, for the next slide to give them the same colour
      ...(own && { customData: { actor: node.actor } }),
    };
  });

  const notes = nodes.flatMap((node) => {
    const note = noteOf(node);
    if (!note) return [];
    const box = boxes.get(node.id);
    return [
      {
        id: eid(`${node.id}-note`),
        type: "text",
        x: sideways ? box.cx - note.width / 2 : box.x + box.width + NOTE_GAP,
        y: sideways ? box.y + box.height + NOTE_GAP : box.cy - note.height / 2,
        text: note.text,
        fontSize: 16,
        strokeColor: "#495057",
      },
    ];
  });

  // Along the flow ("rank" axis) and across it.
  const horizontal = direction === "LR" || direction === "RL";
  const forwardSign = direction === "LR" || direction === "TB" ? 1 : -1;
  const along = (box) => (horizontal ? box.cx : box.cy);

  // Edges that run against the flow (loops back to an earlier step) would retrace the forward
  // edges. They detour below (or to the right of) every node they pass, each in its own lane.
  let backLanes = 0;
  // the farthest a loop reaches below the nodes, so the key goes under it
  let lowest = Math.max(
    ...[...boxes.values()].map((box) => box.y + box.height),
    ...notes.map((note) => note.y + note.text.split("\n").length * 20),
  );
  const detour = (from, to) => {
    const low = Math.min(along(from), along(to));
    const high = Math.max(along(from), along(to));
    const passed = [...boxes.values()].filter((box) => along(box) >= low && along(box) <= high);
    backLanes += 1;
    const offset = 50 + (backLanes - 1) * 36;
    // The loop leaves and enters a quarter of the way in from the centers, toward each other,
    // so it doesn't share the center line with an arrow drawn straight out of the same node.
    const toward = (box, other, key, size) =>
      box[key] + Math.sign(other[key] - box[key]) * box[size] * 0.25;
    if (horizontal) {
      const lane = Math.max(...passed.map((box) => box.y + box.height)) + offset;
      lowest = Math.max(lowest, lane);
      return [
        { x: toward(from, to, "cx", "width"), y: lane },
        { x: toward(to, from, "cx", "width"), y: lane },
      ];
    }
    const lane = Math.max(...passed.map((box) => box.x + box.width)) + offset;
    return [
      { x: lane, y: toward(from, to, "cy", "height") },
      { x: lane, y: toward(to, from, "cy", "height") },
    ];
  };

  // A straight line is the cleanest route whenever it doesn't cross another node.
  const crossesOtherNode = (from, to, ends) =>
    [...boxes.entries()].some(
      ([id, box]) =>
        !ends.includes(id) &&
        segmentHitsBox({ x: from.cx, y: from.cy }, { x: to.cx, y: to.cy }, box, 12),
    );

  const arrows = edges.map((edge, index) => {
    const from = boxes.get(edge.from);
    const to = boxes.get(edge.to);
    let route = [];
    if ((along(to) - along(from)) * forwardSign <= 0) {
      route = detour(from, to);
    } else if (crossesOtherNode(from, to, [edge.from, edge.to])) {
      // dagre's first and last points sit on the node boxes; the bends between them
      // route around the nodes in the way.
      const { points } = graph.edge(edge.from, edge.to, String(index));
      // dagre drew them for where it put the nodes: no use once either end was moved
      const stale = moved.has(edge.from) || moved.has(edge.to);
      route = stale ? [] : points.slice(1, -1).map(({ x, y }) => ({ x, y }));
    }
    return {
      id: eid(`${edge.from}-to-${edge.to}-${index}`),
      type: "arrow",
      x: from.cx,
      y: from.cy,
      from: eid(edge.from),
      to: eid(edge.to),
      ...(route.length > 0 && { route }),
      ...(edge.label && { label: edge.label }),
      ...(edge.style && edge.style !== "solid" && { strokeStyle: edge.style }),
      ...(edge.twoWay && { startArrowhead: "arrow" }),
    };
  });

  // Which colour is who: a row of small boxes under the diagram, when there is more than one actor.
  const left = Math.min(...[...boxes.values()].map((box) => box.x));
  const key = [];
  let keyX = left;
  for (const actor of actors.length > 1 ? actors : []) {
    const width = actor.length * 9 + 36;
    key.push({
      id: eid(`key-${actors.indexOf(actor) + 1}`),
      type: "rectangle",
      x: keyX,
      y: lowest + 60,
      width,
      height: 40,
      label: actor,
      fontSize: 16,
      backgroundColor: actorColor(actor),
      fillStyle: "solid",
      customData: { actor },
    });
    keyX += width + 16;
  }

  const named = groups.filter((group) => group.nodes?.length);
  if (!slide) {
    // Each group's frame wraps its nodes; it goes first so the nodes draw on top of it.
    const frames = named.map((group) => ({
      id: group.id,
      type: "frame",
      label: group.label ?? group.id,
      children: group.nodes,
    }));
    return [...frames, ...shapes, ...arrows, ...notes, ...key];
  }

  // On a slide, a group is a dashed box behind its nodes, with its name above the corner.
  const GROUP_PAD = 18;
  const groupBoxes = named.flatMap((group) => {
    const members = group.nodes.map((id) => boxes.get(id));
    const x = Math.min(...members.map((box) => box.x)) - GROUP_PAD;
    const y = Math.min(...members.map((box) => box.y)) - GROUP_PAD;
    const right = Math.max(...members.map((box) => box.x + box.width)) + GROUP_PAD;
    const bottom = Math.max(...members.map((box) => box.y + box.height)) + GROUP_PAD;
    return [
      {
        id: eid(group.id),
        type: "rectangle",
        x,
        y,
        width: right - x,
        height: bottom - y,
        strokeColor: "#868e96",
        strokeStyle: "dashed",
      },
      {
        id: eid(`${group.id}-name`),
        type: "text",
        x: x + 4,
        y: y - 26,
        text: group.label ?? group.id,
        fontSize: 16,
        strokeColor: "#868e96",
      },
    ];
  });
  return asSlide(slide, [...groupBoxes, ...shapes, ...arrows, ...notes, ...key]);
};

// Puts a slide's contents in its frame: a new titled frame around them, or, for a slide being
// redrawn, the frame that is already there.
const asSlide = (slide, contents) => {
  if (slide.existing) return contents.map((spec) => ({ ...spec, frameId: slide.id }));
  const frame = {
    id: slide.id,
    type: "frame",
    label: slide.title,
    children: contents.map((spec) => spec.id),
  };
  return [frame, ...contents];
};

const HEADER_COLOR = "#a5d8ff";
const CELL_GAP = 10;

// A table as a slide: a coloured header row over rows of boxes, columns as wide as their
// longest cell. For what is rows and columns rather than a flow: steps with what each found,
// two options compared, events in order. Cells are "r<row>c<column>", headers "h<column>".
export const layoutTable = ({ columns = [], rows = [], slide }) => {
  if (!Array.isArray(rows) || rows.length === 0) throw new Error("A table needs rows.");
  const count = Math.max(columns.length, ...rows.map((row) => row.length));
  const grid = [...(columns.length ? [columns] : []), ...rows].map((row) =>
    Array.from({ length: count }, (_, c) => wrapLabel(row[c] ?? "", 24)),
  );
  const linesOf = (text) => text.split("\n");
  const widths = Array.from({ length: count }, (_, c) =>
    Math.max(
      120,
      ...grid.map((row) => Math.max(...linesOf(row[c]).map((line) => line.length)) * 11 + 36),
    ),
  );
  const specs = [];
  let y = 0;
  grid.forEach((row, r) => {
    const header = columns.length > 0 && r === 0;
    const height = Math.max(56, ...row.map((cell) => linesOf(cell).length * 26 + 28));
    let x = 0;
    row.forEach((cell, c) => {
      if (cell) {
        specs.push({
          id: `${slide.id}:${header ? `h${c + 1}` : `r${r + (columns.length ? 0 : 1)}c${c + 1}`}`,
          type: "rectangle",
          x,
          y,
          width: widths[c],
          height,
          label: cell,
          ...(header && { backgroundColor: HEADER_COLOR, fillStyle: "solid" }),
        });
      }
      x += widths[c] + CELL_GAP;
    });
    y += height + CELL_GAP;
  });
  return asSlide(slide, specs);
};

const wordCount = (text) =>
  String(text ?? "")
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;

const slideIdFor = (existing) => {
  const taken = new Set(existing.map((element) => element.id));
  let n = existing.filter((element) => element.type === "frame").length + 1;
  while (taken.has(`slide-${n}`)) n += 1;
  return `slide-${n}`;
};

// Draws a diagram from nodes and edges. With a title it is one slide (a titled frame), and
// with `replace` it takes the place of a slide that is already there.
export const drawDiagram = (existing, { title, replace, continues, ...diagram }) => {
  const actorColors = actorColorsIn(existing);
  if (replace === undefined && !title) {
    return addElements(existing, layoutDiagram({ ...diagram, actorColors }));
  }
  return drawSlide(existing, { title, replace, continues }, (slide) =>
    layoutDiagram({ ...diagram, slide, actorColors }),
  );
};

// A table is always a slide.
export const drawTable = (existing, { title, replace, ...table }) => {
  if (replace === undefined && !title) throw new Error("A table needs a title.");
  return drawSlide(existing, { title, replace }, (slide) => layoutTable({ ...table, slide }));
};

// Draws what `layout` returns for a slide as a new titled frame, or with `replace` in the place
// of a slide that is already there: the frame stays, with its id and place among the slides,
// and what was in it goes.
// What a slide tool drew is marked as its own, so that a redraw replaces these and nothing
// else. Only when the slide `continues` another is a node the same thing as the node with its
// id there, which is what moves it to its new place when the two are presented (see carryKey):
// two diagrams or tables that happen to sit next to each other share nothing.
const asDrawn = (element, slideId, earlier) => {
  const data = { ...element.customData };
  delete data.carry;
  const twin = earlier?.get(element.id.slice(slideId.length + 1));
  return {
    ...element,
    customData: { ...data, drawn: true, ...(twin && { carry: carryKey(twin) }) },
  };
};

// What is on the slide this one continues, by the id each was drawn under.
const earlierOn = (existing, continues) => {
  if (continues === undefined) return null;
  const live = getNonDeletedElements(existing);
  if (!slidesOf(live).some((slide) => slide.id === continues))
    throw new Error(NOT_A_SLIDE(continues));
  return new Map(
    live
      .filter((element) => element.frameId === continues && element.id.startsWith(`${continues}:`))
      .map((element) => [element.id.slice(continues.length + 1), element]),
  );
};

const drawSlide = (existing, { title, replace, continues }, layout) => {
  const earlier = earlierOn(existing, continues);
  if (continues !== undefined && continues === replace) {
    throw new Error(`Slide "${replace}" can't continue itself.`);
  }
  if (replace === undefined) {
    const slide = { id: slideIdFor(existing), title };
    const { elements, added } = addElements(existing, layout(slide));
    // Last in the deck, like a slide the user adds. Every slide's place is written down, as
    // reading order alone would put a tall slide after shorter ones drawn later.
    const addedIds = new Set(added.map((element) => element.id));
    const deck = slidesOf(getNonDeletedElements(existing)).map((other) => other.id);
    const ordered = withOrder(elements, [...deck, slide.id]).map((element) =>
      addedIds.has(element.id) && element.id !== slide.id
        ? asDrawn(element, slide.id, earlier)
        : element,
    );
    return {
      elements: ordered,
      added: ordered.filter((element) => addedIds.has(element.id)),
      frameId: slide.id,
    };
  }
  const before = new Map(existing.map((element) => [element.id, element]));
  const frame = before.get(replace);
  if (frame?.type !== "frame" || frame.isDeleted) {
    throw new Error(
      `"${replace}" is not a slide in this drawing. read_drawing_json with scope "outline" lists them.`,
    );
  }
  // Only what a slide tool drew is redrawn: notes and shapes added to the slide by hand stay.
  // A slide drawn before elements were marked has none marked, so its own ids are used.
  const inside = existing.filter((element) => element.frameId === replace && !element.isDeleted);
  const marked = inside.some((element) => element.customData?.drawn);
  const kept = [];
  const old = [];
  for (const element of inside) {
    const drawn = marked ? element.customData?.drawn : element.id.startsWith(`${replace}:`);
    const label = inside.find((other) => other.id === element.containerId);
    if (
      drawn ||
      (label && (marked ? label.customData?.drawn : label.id.startsWith(`${replace}:`)))
    ) {
      old.push(element.id);
    } else kept.push(element);
  }
  const cleared = old.length ? deleteElements(existing, old) : existing;
  const laidOut = layout({ id: replace, existing: true });
  const corner = specBounds(laidOut);
  const specs = shiftSpecs(
    laidOut,
    frame.x + FRAME_PADDING - corner.minX,
    frame.y + FRAME_PADDING - corner.minY,
  );
  const { elements, added } = addElements(cleared, specs, { placement: "exact" });
  const addedIds = new Set(added.map((element) => element.id));
  const [x1, y1, x2, y2] = getCommonBounds([...added, ...kept]);
  // The frame keeps its corner and takes the size of what it now holds.
  const x = Math.min(frame.x, x1 - FRAME_PADDING);
  const y = Math.min(frame.y, y1 - FRAME_PADDING);
  const box = { x, y, width: x2 + FRAME_PADDING - x, height: y2 + FRAME_PADDING - y };
  const redrawn = elements.map((element) => {
    if (element.id === replace) {
      return newElementWith(element, { ...box, ...(title && { name: title }) });
    }
    // a node drawn again under its old id is the same element changing, so it must not
    // look older than the one it replaces
    if (!addedIds.has(element.id)) return element;
    const previous = before.get(element.id);
    const drawn = asDrawn(element, replace, earlier);
    return previous ? { ...drawn, version: previous.version + 2 } : drawn;
  });
  return {
    elements: redrawn,
    added: redrawn.filter((element) => addedIds.has(element.id)),
    frameId: replace,
  };
};

// Puts an element that is already in the scene on a slide. With `below` it goes under what the
// slide holds, at its left edge; otherwise it stays where it was put. The slide grows to hold it.
const SLIDE_ROW_GAP = 24;
export const putOnSlide = (existing, id, frameId, below) => {
  const frame = existing.find((element) => element.id === frameId);
  if (frame?.type !== "frame" || frame.isDeleted) {
    throw new Error(`"${frameId}" is not a frame in this drawing.`);
  }
  const members = existing.filter((element) => element.frameId === frameId && !element.isDeleted);
  const top = members.length
    ? getCommonBounds(members)[3] + SLIDE_ROW_GAP
    : frame.y + FRAME_PADDING;
  const placed = below
    ? existing.map((element) =>
        element.id === id
          ? newElementWith(element, { x: frame.x + FRAME_PADDING, y: top })
          : element,
      )
    : existing;
  return fitFrame(setFrame(placed, [id], frameId), frameId, frame);
};

// The other slides these slides lie over. A slide that grew (redrawn with more in it, or
// holding longer text) keeps its corner, so it can reach into its neighbours.
export const overlappedSlides = (elements, frameIds) => {
  const frames = getNonDeletedElements(elements).filter((element) => element.type === "frame");
  const mine = frames.filter((frame) => frameIds.includes(frame.id));
  const over = (a, b) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  return frames
    .filter((frame) => !frameIds.includes(frame.id) && mine.some((own) => over(own, frame)))
    .map((frame) => frame.id);
};

// A deck that was laid out in its rows is laid out again after a change to its order or
// sections (a slide dragged in the Slides panel, a new section, a slide deleted), so the canvas
// keeps matching the panel. A deck the user set out by hand is left as they set it out.
export const keepArranged = (before, after) => {
  if (after === before) return after;
  const placeOf = (elements) =>
    new Map(
      getNonDeletedElements(elements)
        .filter((element) => element.type === "frame")
        .map((frame) => [frame.id, `${Math.round(frame.x)},${Math.round(frame.y)}`]),
    );
  const was = placeOf(before);
  if (was.size === 0 || placeOf(after).size === 0) return after;
  const tidy = placeOf(arrangeSlides(before).elements);
  for (const [id, place] of was) if (tidy.get(id) !== place) return after;
  return arrangeSlides(after).elements;
};

// An edit never leaves a slide lying over another: when one of the slides these elements are
// on (or are) now does, the deck is arranged, keeping its order and sections.
export const keepSlidesClear = (elements, ids) => {
  const touched = new Set(ids);
  const frames = new Set();
  for (const element of getNonDeletedElements(elements)) {
    if (!touched.has(element.id)) continue;
    if (element.type === "frame") frames.add(element.id);
    else if (element.frameId) frames.add(element.frameId);
  }
  if (overlappedSlides(elements, [...frames]).length === 0) return { elements, arranged: false };
  return { elements: arrangeSlides(elements).elements, arranged: true };
};

// Puts right what the outline reports, in one step: labels that stick out of their shape are
// placed again (the shape grows to hold them), and what lies on a slide without being in its
// frame is put in it. Says which it changed.
export const tidyDrawing = (existing) => {
  const live = getNonDeletedElements(existing);
  const byId = new Map(live.map((element) => [element.id, element]));
  const refit = overflowing(live);
  const frames = live.filter((element) => element.type === "frame");
  const framed = [];
  const updates = refit.map((id) => {
    const bound = byId.get(id).boundElements.find((entry) => entry.type === "text");
    const label = byId.get(bound.id);
    return { id, label: label.originalText ?? label.text };
  });
  for (const element of live) {
    if (element.frameId || element.containerId || element.type === "frame") continue;
    if (isSectionLabel(element)) continue;
    const middle = centerOf(element);
    const home = frames.find(
      (frame) =>
        middle.x >= frame.x &&
        middle.x <= frame.x + frame.width &&
        middle.y >= frame.y &&
        middle.y <= frame.y + frame.height,
    );
    if (!home) continue;
    framed.push(element.id);
    updates.push({ id: element.id, frameId: home.id });
  }
  return {
    elements: updates.length ? updateElements(existing, updates) : existing,
    refit,
    framed,
    slides: frames.length,
  };
};

const NOT_A_SLIDE = (id) =>
  `"${id}" is not a slide in this drawing. read_drawing_json with scope "outline" lists them.`;

// Slides laid out in rows, without changing what is in them or which section they are in.
// `order` puts the named slides first in the deck (the rest follow as they were) and `rows`
// says which slides share a row. Otherwise each section is a row of its own, named by its
// title slide or else by a label above it, and slides in no section fill rows evenly.
// Everything in a slide moves with it. Arranged the same way twice, nothing moves.
const ARRANGE_GAP = 120;
export const arrangeSlides = (drawing, { order, rows, perRow, gap = ARRANGE_GAP } = {}) => {
  if (slidesOf(getNonDeletedElements(drawing)).length === 0)
    throw new Error("This drawing has no slides to arrange.");
  // A slide that doesn't hold all that is on it grows when it is next touched. Grown first,
  // the rows are set out by the sizes the slides end up with, so arranging once is enough.
  let existing = drawing;
  for (const slide of slidesOf(getNonDeletedElements(drawing))) {
    existing = fitFrame(existing, slide.id, slide);
  }
  const before = slidesOf(getNonDeletedElements(existing));
  const known = new Set(before.map((slide) => slide.id));
  const named = rows?.flat() ?? order ?? [];
  const seen = new Set();
  for (const id of named) {
    if (!known.has(id)) throw new Error(NOT_A_SLIDE(id));
    if (seen.has(id)) throw new Error(`Slide "${id}" is listed twice.`);
    seen.add(id);
  }
  // labels name rows, so they are redrawn with the rows
  let elements = existing.map((element) =>
    isSectionLabel(element) ? newElementWith(element, { isDeleted: true }) : element,
  );
  const rest = before.map((slide) => slide.id).filter((id) => !seen.has(id));
  // every slide gets its place, so the order no longer depends on where slides sit
  elements = withOrder(elements, [...named, ...rest]);
  const slides = slidesOf(getNonDeletedElements(elements));
  const sections = sectionsOf(slides);
  const evenly = (ids) =>
    chunk(ids, Math.max(1, Math.round(perRow ?? Math.ceil(Math.sqrt(ids.length)))));
  let layout;
  if (rows?.length) {
    const widest = Math.max(...rows.map((row) => row.length));
    layout = [
      ...rows.filter((row) => row.length),
      ...chunk(rest, Math.max(1, Math.round(perRow ?? widest))),
    ];
  } else if (sections.length) {
    // the deck in order: each section a row (wrapped at perRow), and each run of slides
    // between sections in even rows
    const inSection = new Map(
      sections.flatMap((section) => section.ids.map((id) => [id, section])),
    );
    layout = [];
    let loose = [];
    const flush = () => {
      layout.push(...evenly(loose));
      loose = [];
    };
    for (const slide of slides) {
      const section = inSection.get(slide.id);
      if (!section) loose.push(slide.id);
      else if (section.ids[0] === slide.id) {
        flush();
        layout.push(...chunk(section.ids, Math.max(1, Math.round(perRow ?? Infinity))));
      }
    }
    flush();
  } else {
    layout = evenly(slides.map((slide) => slide.id));
  }

  const frames = new Map(slides.map((slide) => [slide.id, slide]));
  // a row that starts a section is named: by its title slide, or else by a label over it
  const unnamed = new Map(
    sections.filter((section) => !section.titleId).map((section) => [section.ids[0], section.name]),
  );
  const left = Math.min(...before.map((slide) => slide.x));
  // the top of the deck includes the label over its first row, so that arranging the same way
  // twice leaves everything where it is
  let y = Math.min(
    ...before.map((slide) => slide.y),
    ...existing.filter(isSectionLabel).map((label) => label.y),
  );
  const updates = [];
  const labels = [];
  for (const ids of layout) {
    if (unnamed.has(ids[0])) {
      labels.push(newSectionLabel(unnamed.get(ids[0]), left, y));
      y += SECTION_LABEL_SPACE;
    }
    const row = ids.map((id) => frames.get(id));
    let x = left;
    for (const frame of row) {
      if (frame.x !== x || frame.y !== y) updates.push({ id: frame.id, x, y });
      x += frame.width + gap;
    }
    y += Math.max(...row.map((frame) => frame.height)) + gap;
  }
  // What lies on a slide without being in its frame (a caption dropped on it by hand) goes
  // along with it, instead of being left where the slide was.
  const moves = new Map(updates.map((update) => [update.id, update]));
  for (const element of getNonDeletedElements(existing)) {
    if (element.frameId || element.containerId || element.type === "frame") continue;
    if (isSectionLabel(element)) continue;
    const middle = centerOf(element);
    const home = before.find(
      (slide) =>
        middle.x >= slide.x &&
        middle.x <= slide.x + slide.width &&
        middle.y >= slide.y &&
        middle.y <= slide.y + slide.height,
    );
    const to = home && moves.get(home.id);
    if (to) {
      updates.push({ id: element.id, x: element.x + to.x - home.x, y: element.y + to.y - home.y });
    }
  }
  if (updates.length) elements = updateElements(elements, updates);
  return { elements: [...elements, ...labels], ids: layout.flat() };
};

// The deck's order (the same list with `ids` moved together to start at `at`).
const reorder = (elements, ids, at) => {
  const moving = new Set(ids);
  const others = slidesOf(getNonDeletedElements(elements))
    .map((slide) => slide.id)
    .filter((id) => !moving.has(id));
  const index = Math.max(0, Math.min(others.length, at));
  return withOrder(elements, [...others.slice(0, index), ...ids, ...others.slice(index)]);
};

// What a deck says about its slides, without moving any of them: which section a slide is in,
// whether it is skipped when presenting, and where it comes in the order. `sections` works on
// a whole section: who is in it, skipping it, its title slide, its name.
export const updateSlides = (existing, { slides = [], sections = [] } = {}) => {
  const listed = () => slidesOf(getNonDeletedElements(elements));
  let elements = existing;
  const known = new Set(listed().map((slide) => slide.id));
  const check = (id) => {
    if (!known.has(id)) throw new Error(NOT_A_SLIDE(id));
  };
  const touched = [];
  let placed = null;
  for (const { id, section, skip, after } of slides) {
    check(id);
    touched.push(id);
    if (after !== undefined) {
      if (after !== null) check(after);
      if (after === id) throw new Error(`Slide "${id}" can't come after itself.`);
      const others = listed()
        .map((slide) => slide.id)
        .filter((other) => other !== id);
      elements = reorder(elements, [id], after === null ? 0 : others.indexOf(after) + 1);
      // like a slide dragged in the panel, it joins the section it lands in
      if (section === undefined) elements = joinSection(elements, id);
    }
    if (section !== undefined) elements = setSlideSection(elements, [id], section);
    if (typeof skip === "boolean") elements = setSlideSkipped(elements, id, skip);
  }
  for (const change of sections) {
    const title = change.title?.trim();
    if (!title) throw new Error("Every section needs a title.");
    const current = sectionsOf(listed()).find((section) => section.name === title);
    if (!current && !change.slides?.length) {
      throw new Error(`There is no section called "${title}". Give its slides to make it.`);
    }
    if (change.slides?.length) {
      const wanted = new Set(change.slides);
      if (wanted.size !== change.slides.length)
        throw new Error(`Section "${title}" lists a slide twice.`);
      change.slides.forEach(check);
      // its title slide stays in front; slides no longer listed leave the section
      const titleId = current?.titleId && !wanted.has(current.titleId) ? current.titleId : null;
      const members = [...(titleId ? [titleId] : []), ...change.slides];
      const order = listed().map((slide) => slide.id);
      const others = order.filter((id) => !members.includes(id));
      // sections given together follow each other in the order given; the first, or one given
      // alone, stays where it is
      const ahead = sectionsOf(listed())
        .find((section) => section.name === placed)
        ?.ids.findLast((id) => !members.includes(id));
      const start = order.indexOf(current?.ids[0] ?? change.slides[0]);
      const at = ahead
        ? others.indexOf(ahead) + 1
        : order.slice(0, start).filter((id) => !members.includes(id)).length;
      placed = title;
      const leaving = (current?.ids ?? []).filter((id) => !members.includes(id));
      elements = setSlideSection(elements, leaving, null);
      elements = setSlideSection(elements, members, title);
      elements = reorder(elements, members, at);
    }
    const section = () => sectionsOf(listed()).find((one) => one.name === title);
    if (typeof change.skip === "boolean") {
      elements = setSectionSkipped(elements, section().ids[0], change.skip);
    }
    if (change.titleSlide === true && !section().titleId) {
      const added = addSectionTitle(elements, section().ids[0]);
      elements = added.elements;
      known.add(added.id);
    }
    if (change.titleSlide === false && section().titleId) {
      known.delete(section().titleId);
      elements = deleteSlide(elements, section().titleId);
    }
    touched.push(...(section()?.ids ?? []));
    if (change.rename !== undefined) {
      elements = renameSection(elements, section().ids[0], change.rename ?? "");
    }
  }
  return { elements, ids: [...new Set(touched)] };
};

const chunk = (list, size) =>
  Number.isFinite(size)
    ? Array.from({ length: Math.ceil(list.length / size) }, (_, i) =>
        list.slice(i * size, (i + 1) * size),
      )
    : list.length
      ? [list]
      : [];

// The slides of a drawing and how much each holds, for drawings too big to list in full.
export const outlineDrawing = (elements) => {
  const live = getNonDeletedElements(elements);
  // one pass over the drawing, however many slides it has
  const counts = new Map();
  for (const element of live) {
    // a section's name above its row is the app's own, not something left outside a slide
    if (element.type === "frame" || isSectionLabel(element)) continue;
    const key = element.frameId ?? null;
    const tally = counts.get(key) ?? { boxes: 0, arrows: 0, words: 0 };
    if (["rectangle", "ellipse", "diamond"].includes(element.type)) tally.boxes += 1;
    else if (element.type === "arrow") tally.arrows += 1;
    else if (element.type === "text") tally.words += wordCount(element.text);
    counts.set(key, tally);
  }
  const count = (frameId) => counts.get(frameId) ?? { boxes: 0, arrows: 0, words: 0 };
  // what is in no frame, by id: a few can be found and framed, many is a drawing without slides
  const loose = live
    .filter((element) => !element.frameId && !element.containerId && element.type !== "frame")
    .filter((element) => !isSectionLabel(element))
    .map((element) => element.id);
  const frames = live.filter((element) => element.type === "frame");
  return {
    slides: slidesOf(live).map((frame) => ({
      id: frame.id,
      title: frame.name ?? "",
      ...(frame.section && { section: frame.section }),
      ...(frame.title && { titleSlide: true }),
      ...(frame.skipped && { skipped: true }),
      x: Math.round(frame.x),
      y: Math.round(frame.y),
      width: Math.round(frame.width),
      height: Math.round(frame.height),
      ...count(frame.id),
    })),
    unframed: {
      ...count(null),
      ...(loose.length > 0 && loose.length <= UNFRAMED_IDS_LIMIT && { ids: loose }),
    },
    // the two things that look wrong in a deck, said outright so that no picture is needed to
    // check: pairs of slides lying over each other, and shapes whose label sticks out of them
    overlaps: frames.flatMap((frame, i) =>
      overlappedSlides(frames.slice(i), [frame.id]).map((other) => [frame.id, other]),
    ),
    overflow: overflowing(live),
  };
};

const UNFRAMED_IDS_LIMIT = 30;

// Shapes whose label sticks out of them: too big for the shape, or sitting off its middle (as
// after an edit that changed the words without placing them again). Words that only eat into
// the shape's padding still look inside, and aren't listed.
const overflowing = (live) => {
  const byId = new Map(live.map((element) => [element.id, element]));
  return live
    .filter((element) => element.type === "text" && element.containerId)
    .filter((label) => {
      const container = byId.get(label.containerId);
      if (!container || isLinear(container)) return false;
      const room = innerBox(container);
      const spare = BOUND_TEXT_PADDING + 1;
      return (
        label.x < room.x - spare ||
        label.y < room.y - spare ||
        label.x + label.width > room.x + room.width + spare ||
        label.y + label.height > room.y + room.height + spare
      );
    })
    .map((label) => label.containerId);
};

// Fields an assistant may change on an existing element. Geometry, text and style only:
// ids, bindings and Excalidraw's bookkeeping stay under Excalidraw's control.
const EDITABLE_FIELDS = [
  "x",
  "y",
  "width",
  "height",
  "angle",
  "strokeColor",
  "backgroundColor",
  "fillStyle",
  "strokeWidth",
  "strokeStyle",
  "roughness",
  "opacity",
  "fontSize",
  "text",
  "textAlign",
  "startArrowhead",
  "endArrowhead",
  "locked",
];

// A picture cut down to part of itself, as Excalidraw's crop tool does. The part is given in
// shares of the whole picture and kept in the picture's own pixels (`natural`, measured by
// the caller the first time; a cropped picture already knows them). What is kept stays where
// it is on the canvas and at the scale it has; "none" shows the whole picture again.
const cropped = (image, crop, natural) => {
  if (image.type !== "image") {
    throw new Error(`Element "${image.id}" is a ${image.type}; only an image can be cropped.`);
  }
  const was = image.crop;
  if (crop === "none" && !was) return {};
  const whole = was
    ? { width: was.naturalWidth, height: was.naturalHeight }
    : { width: natural?.width, height: natural?.height };
  if (!(whole.width > 0 && whole.height > 0)) {
    throw new Error(`The size of picture "${image.id}" couldn't be read, so it can't be cropped.`);
  }
  const now = was ?? { x: 0, y: 0, width: whole.width, height: whole.height };
  // canvas pixels per picture pixel, and where the whole picture's corner would be
  const scaleX = image.width / now.width;
  const scaleY = image.height / now.height;
  const left = image.x - now.x * scaleX;
  const top = image.y - now.y * scaleY;
  if (crop === "none") {
    return {
      crop: null,
      x: left,
      y: top,
      width: whole.width * scaleX,
      height: whole.height * scaleY,
    };
  }
  const share = (value) => typeof value === "number" && Number.isFinite(value);
  if (![crop.x, crop.y, crop.width, crop.height].every(share)) {
    throw new Error(
      'crop needs x, y, width and height as shares of the picture (0 to 1), or "none".',
    );
  }
  if (crop.x < 0 || crop.y < 0 || crop.width <= 0 || crop.height <= 0) {
    throw new Error("crop's x and y are from 0, and its width and height more than 0.");
  }
  if (crop.x + crop.width > 1.0001 || crop.y + crop.height > 1.0001) {
    throw new Error("The crop runs off the picture: x + width and y + height are at most 1.");
  }
  const next = {
    x: crop.x * whole.width,
    y: crop.y * whole.height,
    width: Math.min(crop.width, 1 - crop.x) * whole.width,
    height: Math.min(crop.height, 1 - crop.y) * whole.height,
    naturalWidth: whole.width,
    naturalHeight: whole.height,
  };
  const all =
    next.x === 0 && next.y === 0 && next.width === whole.width && next.height === whole.height;
  return {
    crop: all ? null : next,
    x: left + next.x * scaleX,
    y: top + next.y * scaleY,
    width: next.width * scaleX,
    height: next.height * scaleY,
  };
};

// Where an element comes among the others it is drawn with: over them or under them.
const LAYERS = ["front", "back", "forward", "backward"];
const restack = (elements, moves) => {
  let order = [...elements];
  for (const [id, layer] of moves) {
    const element = order.find((each) => each.id === id);
    if (element.type === "frame") {
      throw new Error(
        `"${id}" is a slide: where it comes in the deck is set with update_slides or arrange_slides.`,
      );
    }
    // its label moves with it, staying right over it
    const along = (each) => each.id === id || each.containerId === id;
    const first = order.findIndex(along);
    // moved elements get a new place in Excalidraw's own ordering (their `index`), which it
    // gives them from where they now are in the list
    const moving = order.filter(along).map((each) => newElementWith(each, { index: null }));
    const rest = order.filter((each) => !along(each));
    // it moves among the other things on its slide, or among the things on no slide
    const peers = rest.flatMap((each, at) =>
      !each.isDeleted &&
      each.type !== "frame" &&
      (each.frameId ?? null) === (element.frameId ?? null)
        ? [at]
        : [],
    );
    if (peers.length === 0) continue;
    // one step is past a whole neighbour: a shape and the label over it
    const heads = peers.filter((at) => !rest[at].containerId);
    let to;
    if (layer === "front") to = peers.at(-1) + 1;
    else if (layer === "back") to = peers[0];
    else if (layer === "forward") {
      const next = heads.find((at) => at >= first);
      if (next === undefined) continue;
      to = next + 1;
      while (to < rest.length && rest[to].containerId === rest[next].id) to += 1;
    } else {
      const previous = heads.filter((at) => at < first).at(-1);
      if (previous === undefined) continue;
      to = previous;
    }
    order = [...rest.slice(0, to), ...moving, ...rest.slice(to)];
  }
  return order;
};

const sameSpot = (a, b) => Boolean(a && b) && a[0] === b[0] && a[1] === b[1];
const pickedForIt = (binding) =>
  !binding || Object.values(FIXED_POINTS).some((spot) => sameSpot(spot, binding.fixedPoint));

// After the user moves a shape, Excalidraw keeps an elbow arrow on the sides it was attached
// to, which can send it the long way round. An arrow an assistant drew is put back on the
// sides that face each other, as it was drawn. One the user attached somewhere themselves is
// theirs and is left alone. Gives the same list back when nothing needs to change.
export const resideElbows = (elements) => {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const shape = (binding) => {
    const found = binding && byId.get(binding.elementId);
    return found && !found.isDeleted ? found : null;
  };
  const fixes = new Map();
  for (const arrow of elements) {
    if (arrow.type !== "arrow" || !arrow.elbowed || arrow.isDeleted) continue;
    if (arrow.customData?.elbow !== "auto") continue;
    if (!pickedForIt(arrow.startBinding) || !pickedForIt(arrow.endBinding)) continue;
    const start = shape(arrow.startBinding);
    const end = shape(arrow.endBinding);
    if (!start && !end) continue;
    const [lx, ly] = arrow.points.at(-1);
    const sides = elbowPath(
      start,
      end,
      { x: arrow.x, y: arrow.y },
      { x: arrow.x + lx, y: arrow.y + ly },
    );
    const facing =
      (!start || sameSpot(arrow.startBinding.fixedPoint, FIXED_POINTS[sides.startSide])) &&
      (!end || sameSpot(arrow.endBinding.fixedPoint, FIXED_POINTS[sides.endSide]));
    if (facing) continue;
    const moved = newElementWith(arrow, {
      ...pathFields(sides.path),
      ...elbowFields(arrow, sides),
    });
    fixes.set(arrow.id, moved);
    const label = elements.find((t) => t.containerId === arrow.id && !t.isDeleted);
    if (label) {
      const to = arrowMidpoint(moved);
      fixes.set(
        label.id,
        newElementWith(label, { x: to.x - label.width / 2, y: to.y - label.height / 2 }),
      );
    }
  }
  return fixes.size ? elements.map((element) => fixes.get(element.id) ?? element) : elements;
};

// Puts every elbow arrow whose shapes moved or changed size back on a right-angle path
// between them; its label follows.
const rerouteElbows = (elements, before) => {
  // which shapes moved or changed size: an element left as it was is the very same object,
  // so most of a large drawing is passed over at a glance
  const changed = new Set();
  for (const now of elements) {
    const was = before.get(now.id);
    if (!was || was === now) continue;
    if (
      now.x !== was.x ||
      now.y !== was.y ||
      now.width !== was.width ||
      now.height !== was.height
    ) {
      changed.add(now.id);
    }
  }
  if (changed.size === 0) return elements;
  const byId = new Map(elements.map((element) => [element.id, element]));
  const fixes = new Map();
  for (const arrow of elements) {
    if (arrow.type !== "arrow" || !arrow.elbowed || arrow.isDeleted) continue;
    const startId = arrow.startBinding?.elementId;
    const endId = arrow.endBinding?.elementId;
    if (!changed.has(startId) && !changed.has(endId)) continue;
    // a loose end stays where it was before anything moved
    const old = before.get(arrow.id) ?? arrow;
    const [lx, ly] = old.points.at(-1);
    const sides = elbowPath(
      byId.get(startId),
      byId.get(endId),
      { x: old.x, y: old.y },
      { x: old.x + lx, y: old.y + ly },
    );
    const moved = newElementWith(arrow, {
      ...pathFields(sides.path),
      ...elbowFields(arrow, sides),
    });
    fixes.set(arrow.id, moved);
    const label = elements.find((t) => t.containerId === arrow.id && !t.isDeleted);
    if (label) {
      const to = arrowMidpoint(moved);
      fixes.set(
        label.id,
        newElementWith(label, { x: to.x - label.width / 2, y: to.y - label.height / 2 }),
      );
    }
  }
  return fixes.size ? elements.map((element) => fixes.get(element.id) ?? element) : elements;
};

export const updateElements = (existing, updates) => {
  const byId = new Map(existing.map((element) => [element.id, element]));
  const changes = new Map();
  const framing = new Map();
  const layers = [];
  for (const {
    id,
    label,
    frameId,
    linkTo,
    link,
    description,
    source,
    group,
    corners,
    layer,
    crop,
    naturalSize,
    ...fields
  } of updates) {
    const element = byId.get(id);
    if (!element || element.isDeleted) throw new Error(`No element with id "${id}".`);
    if (layer !== undefined) {
      if (!LAYERS.includes(layer)) {
        throw new Error(`"${layer}" isn't a layer move. Use one of: ${LAYERS.join(", ")}.`);
      }
      layers.push([id, layer]);
    }
    if (link !== undefined && linkTo !== undefined) {
      throw new Error(`"${id}" is given both link and linkTo: an element has one link.`);
    }
    if (corners !== undefined && element.type !== "rectangle" && element.type !== "diamond") {
      throw new Error(
        `Element "${id}" is a ${element.type}; only a rectangle or diamond has corners.`,
      );
    }
    if (linkTo !== undefined && linkTo !== "none") {
      const target = byId.get(linkTo);
      if (!target || target.isDeleted)
        throw new Error(`No element with id "${linkTo}" to link to.`);
      if (linkTo === id) throw new Error(`"${id}" can't link to itself.`);
    }
    if (frameId !== undefined) {
      const frame = byId.get(frameId);
      if (frameId !== "none" && (frame?.type !== "frame" || frame.isDeleted)) {
        throw new Error(`"${frameId}" is not a frame in this drawing.`);
      }
      if (element.type === "frame") throw new Error("A frame can't be inside another frame.");
      framing.set(frameId, [...(framing.get(frameId) ?? []), id]);
    }
    const patch = {};
    for (const key of EDITABLE_FIELDS) if (fields[key] !== undefined) patch[key] = fields[key];
    if (linkTo !== undefined) patch.link = linkTo === "none" ? null : linkToElement(linkTo);
    if (link !== undefined) patch.link = link === "none" || link === "" ? null : link;
    // a place given in the same update is where the cropped picture goes
    if (crop !== undefined)
      Object.assign(patch, { ...cropped(element, crop, naturalSize), ...patch });
    if (group !== undefined) patch.groupIds = group === "none" || group === "" ? [] : [group];
    if (corners !== undefined) {
      const round = { type: element.type === "rectangle" ? 3 : 2 };
      patch.roundness = corners === "round" ? round : null;
    }
    // What a picture shows and where it is from are kept on it, next to anything else it keeps
    // (a formula's LaTeX). "" removes one.
    const noted = Object.entries({ description, source }).filter(
      ([, value]) => value !== undefined,
    );
    if (noted.length) {
      if (element.type !== "image") {
        throw new Error(
          `Element "${id}" is a ${element.type}; only an image has a ${noted[0][0]}.`,
        );
      }
      const { image: was, ...others } = element.customData ?? {};
      const note = { ...was };
      for (const [key, value] of noted) {
        if (value) note[key] = value;
        else delete note[key];
      }
      patch.customData = { ...others, ...(Object.keys(note).length && { image: note }) };
    }
    // text is text, whichever name it is given under
    if (element.type === "text" && label !== undefined && patch.text === undefined) {
      patch.text = label;
    }
    if (patch.text !== undefined && element.type !== "text") {
      throw new Error(`Element "${id}" is a ${element.type}; set "label" to change its text.`);
    }
    if (patch.text !== undefined) patch.originalText = patch.text;
    for (const end of ["startArrowhead", "endArrowhead"]) {
      if (patch[end] === "none") patch[end] = null;
    }
    if (fields.fontFamily !== undefined) patch.fontFamily = fontFamilyId(fields.fontFamily);
    // A line or arrow is drawn from its points, so a new size stretches those: its width and
    // height alone are only what its points span.
    if (isLinear(element) && (patch.width !== undefined || patch.height !== undefined)) {
      patch.points = stretchPoints(element, patch.width, patch.height);
    }

    // On a labelled shape, text styling belongs to its label (a separate text element).
    const boundLabel = element.boundElements?.find((entry) => entry.type === "text");
    if (element.type !== "text" && boundLabel) {
      const textPatch = {};
      for (const key of ["fontFamily", "fontSize", "textAlign"]) {
        if (key in patch) {
          textPatch[key] = patch[key];
          delete patch[key];
        }
      }
      if (Object.keys(textPatch).length) {
        changes.set(boundLabel.id, { ...(changes.get(boundLabel.id) ?? {}), ...textPatch });
      }
    }
    // a label is grouped and locked with its shape, as when a user does either
    if (boundLabel && ("groupIds" in patch || "locked" in patch)) {
      const same = {
        ...("groupIds" in patch && { groupIds: patch.groupIds }),
        ...("locked" in patch && { locked: patch.locked }),
      };
      changes.set(boundLabel.id, { ...(changes.get(boundLabel.id) ?? {}), ...same });
    }
    changes.set(id, { ...(changes.get(id) ?? {}), ...patch });

    // A frame's label is its name.
    if (label !== undefined && element.type === "frame") {
      changes.set(id, { ...(changes.get(id) ?? {}), name: label });
      continue;
    }
    // A shape's label is a separate text element bound to it.
    if (label !== undefined && element.type !== "text") {
      const bound = element.boundElements?.find((entry) => entry.type === "text");
      if (!bound) throw new Error(`Element "${id}" has no label to change.`);
      changes.set(bound.id, { ...(changes.get(bound.id) ?? {}), text: label, originalText: label });
    }
  }
  carryMoves(existing, changes);
  const updated = existing.map((element) =>
    changes.has(element.id) ? newElementWith(element, changes.get(element.id)) : element,
  );
  // A resized shape's label is rewrapped to the new width and placed again, like a resize by
  // hand in Excalidraw; without this it keeps its old size and position.
  const resized = [...changes]
    .filter(([id, patch]) => ("width" in patch || "height" in patch) && !isLinear(byId.get(id)))
    .map(([id]) => byId.get(id)?.boundElements?.find((entry) => entry.type === "text")?.id)
    .filter(Boolean);
  // (a label can already be in changes, e.g. carried along when its shape also moved)
  const textChanged = [...changes]
    .filter(([, patch]) => "text" in patch || "fontFamily" in patch || "fontSize" in patch)
    .map(([id]) => id);
  const remeasured = remeasureText(
    updated,
    [...new Set([...textChanged, ...resized])].map((id) => [id, {}]),
  );
  // New words in a shape are placed again too, and the shape grows when they need more room.
  const reworded = textChanged.filter((id) => {
    const container = byId.get(byId.get(id)?.containerId);
    return container && !isLinear(container);
  });
  const toPlace = new Set([...resized, ...reworded]);
  const placed = toPlace.size ? placeLabels(remeasured, toPlace) : remeasured;

  // Arrows attached to a shape whose size changed (by an assistant, or grown to fit its label) are
  // put back on its new outline. An arrow an assistant placed itself in this call is left alone.
  const before = new Map(existing.map((element) => [element.id, element]));
  const reshaped = new Set(
    placed
      .filter((element) => !isLinear(element) && before.has(element.id))
      .filter((element) => {
        const old = before.get(element.id);
        return old.width !== element.width || old.height !== element.height;
      })
      .map((element) => element.id),
  );
  const placedByAssistant = new Set(
    updates.filter((u) => u.x !== undefined || u.y !== undefined).map((u) => u.id),
  );
  let result = reshaped.size ? resnapArrows(placed, reshaped, placedByAssistant) : placed;
  for (const [frameId, ids] of framing) {
    result = setFrame(result, ids, frameId === "none" ? null : frameId);
  }
  // sized last, once everything that is leaving a frame has left it: the frames things were
  // put in, and the frames of what changed (longer text, a bigger or moved shape)
  const fitted = new Set(framing.keys());
  for (const id of changes.keys()) {
    const frameId = byId.get(id)?.frameId;
    if (frameId) fitted.add(frameId);
  }
  for (const frameId of fitted) {
    const frame = result.find((element) => element.id === frameId);
    if (frame?.type === "frame") result = fitFrame(result, frameId, frame);
  }
  result = rerouteElbows(result, before);
  return layers.length ? restack(result, layers) : result;
};

const isLinear = (element) => element?.type === "arrow" || element?.type === "line";

// A line's points stretched to a new width and height, from its first point. A flat line has
// no height to stretch (or an upright one no width), so its far end moves out instead.
const stretchPoints = (line, width, height) => {
  const stretch = (size, old) =>
    size === undefined
      ? (value) => value
      : old > 0
        ? (value) => (value * size) / old
        : (value, last) => (last ? size : value);
  const along = stretch(width, line.width);
  const down = stretch(height, line.height);
  const end = line.points.length - 1;
  return line.points.map(([x, y], i) => [along(x, i === end), down(y, i === end)]);
};

// Where Excalidraw draws an arrow's label: the middle point, or the middle of the middle segment.
const arrowMidpoint = (arrow) => {
  const { points } = arrow;
  const half = (points.length - 1) / 2;
  const a = points[Math.floor(half)];
  const b = points[Math.ceil(half)];
  return { x: arrow.x + (a[0] + b[0]) / 2, y: arrow.y + (a[1] + b[1]) / 2 };
};

// Moves the attached ends of arrows bound to the given shapes onto those shapes' outlines,
// each aimed at the arrow's next point, keeping any bends. The arrow's label follows.
const resnapArrows = (elements, shapeIds, skip) => {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const fixes = new Map();
  for (const arrow of elements) {
    if (arrow.type !== "arrow" || arrow.isDeleted || skip.has(arrow.id)) continue;
    const startShape = shapeIds.has(arrow.startBinding?.elementId)
      ? byId.get(arrow.startBinding.elementId)
      : null;
    const endShape = shapeIds.has(arrow.endBinding?.elementId)
      ? byId.get(arrow.endBinding.elementId)
      : null;
    if (!startShape && !endShape) continue;
    const absolute = arrow.points.map(([px, py]) => ({ x: arrow.x + px, y: arrow.y + py }));
    const last = absolute.length - 1;
    // aim at the neighbouring bend, or at the far shape's centre for a straight arrow
    const farShape = (binding) => binding && byId.get(binding.elementId);
    const aimFromStart =
      last > 1
        ? absolute[1]
        : farShape(arrow.endBinding)
          ? centerOf(farShape(arrow.endBinding))
          : absolute[last];
    const aimFromEnd =
      last > 1
        ? absolute[last - 1]
        : farShape(arrow.startBinding)
          ? centerOf(farShape(arrow.startBinding))
          : absolute[0];
    if (startShape) absolute[0] = edgePoint(startShape, aimFromStart);
    if (endShape) absolute[last] = edgePoint(endShape, aimFromEnd);
    const [origin] = absolute;
    const points = absolute.map(({ x, y }) => [x - origin.x, y - origin.y]);
    const xs = points.map(([px]) => px);
    const ys = points.map(([, py]) => py);
    const moved = newElementWith(arrow, {
      x: origin.x,
      y: origin.y,
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
    fixes.set(arrow.id, moved);
    const label = elements.find((t) => t.containerId === arrow.id && !t.isDeleted);
    if (label) {
      const from = arrowMidpoint(arrow);
      const to = arrowMidpoint(moved);
      fixes.set(
        label.id,
        newElementWith(label, { x: label.x + to.x - from.x, y: label.y + to.y - from.y }),
      );
    }
  }
  return elements.map((element) => fixes.get(element.id) ?? element);
};

// Excalidraw's own rules for a label inside a shape (element/textElement.ts, not exported):
// 5px padding, and for ellipses and diamonds the box inscribed in the shape.
const BOUND_TEXT_PADDING = 5;
const innerBox = (container) => {
  const { type, x, y, width, height } = container;
  const half = (size) =>
    type === "ellipse"
      ? Math.round((size / 2) * Math.SQRT2)
      : type === "diamond"
        ? Math.round(size / 2)
        : size;
  const inset = (size) =>
    type === "ellipse" ? (size / 2) * (1 - Math.SQRT2 / 2) : type === "diamond" ? size / 4 : 0;
  return {
    x: x + BOUND_TEXT_PADDING + inset(width),
    y: y + BOUND_TEXT_PADDING + inset(height),
    width: half(width) - BOUND_TEXT_PADDING * 2,
    height: half(height) - BOUND_TEXT_PADDING * 2,
  };
};
// The container height that fits text of this height (computeContainerDimensionForBoundText).
const heightToFit = (textHeight, type) => {
  const padded = Math.ceil(textHeight) + BOUND_TEXT_PADDING * 2;
  if (type === "ellipse") return Math.round((padded / Math.SQRT2) * 2);
  if (type === "diamond") return 2 * padded;
  return padded;
};

// Grows each label's container to fit it if needed, then aligns the label inside it.
const placeLabels = (elements, labelIds) => {
  const byId = new Map(elements.map((element) => [element.id, element]));
  const fixes = new Map();
  for (const labelId of labelIds) {
    const label = byId.get(labelId);
    let container = label && byId.get(label.containerId);
    if (!container) continue;
    if (innerBox(container).height < label.height) {
      container = newElementWith(container, { height: heightToFit(label.height, container.type) });
      fixes.set(container.id, container);
    }
    const box = innerBox(container);
    const x =
      label.textAlign === "left"
        ? box.x
        : label.textAlign === "right"
          ? box.x + box.width - label.width
          : box.x + (box.width - label.width) / 2;
    const y =
      label.verticalAlign === "top"
        ? box.y
        : label.verticalAlign === "bottom"
          ? box.y + box.height - label.height
          : box.y + (box.height - label.height) / 2;
    fixes.set(label.id, newElementWith(label, { x, y }));
  }
  return elements.map((element) => fixes.get(element.id) ?? element);
};

// Moving a shape takes its label along, moving a frame takes everything in it, and arrows
// attached to anything that moved follow: the attached end moves with it, or the whole arrow
// when both ends (or the arrow's own frame) moved by the same amount.
const carryMoves = (existing, changes) => {
  const byId = new Map(existing.map((element) => [element.id, element]));
  // what an assistant itself said where to put: it stays there whatever else moves
  const told = new Set(
    [...changes]
      .filter(([, patch]) => patch.x !== undefined || patch.y !== undefined)
      .map(([id]) => id),
  );
  const moved = new Map();
  const shift = (element, dx, dy) => {
    if (moved.has(element.id)) return;
    moved.set(element.id, { dx, dy });
    const patch = changes.get(element.id) ?? {};
    // an element an assistant moved explicitly keeps the position it was given
    if (patch.x === undefined) patch.x = element.x + dx;
    if (patch.y === undefined) patch.y = element.y + dy;
    changes.set(element.id, patch);
  };
  // puts an element this far from where it was, over anything it was carried by
  const put = (element, dx, dy, more = {}) => {
    moved.set(element.id, { dx, dy });
    changes.set(element.id, {
      ...(changes.get(element.id) ?? {}),
      x: element.x + dx,
      y: element.y + dy,
      ...more,
    });
  };

  // What rides along with what, looked up once: a drawing of thousands of elements is
  // otherwise searched from end to end for every element that moves. Each list is in the
  // drawing's own order.
  let labelsOf = null;
  let contentsOf = null;
  const index = () => {
    labelsOf = new Map();
    contentsOf = new Map();
    const list = (map, key, value) => {
      const held = map.get(key);
      if (held) held.push(value);
      else map.set(key, [value]);
    };
    existing.forEach((other, at) => {
      if (other.isDeleted) return;
      if (other.containerId) list(labelsOf, other.containerId, { other, at });
      if (other.frameId) list(contentsOf, other.frameId, { other, at });
    });
  };
  const labels = (id) => (labelsOf.get(id) ?? []).map((entry) => entry.other);
  const carriedBy = (element) => {
    const bound = labelsOf.get(element.id) ?? [];
    const held = element.type === "frame" ? (contentsOf.get(element.id) ?? []) : [];
    if (held.length === 0) return bound.map((entry) => entry.other);
    return [...bound, ...held].sort((a, b) => a.at - b.at).map((entry) => entry.other);
  };

  // Shapes before slides: a shape told where to go takes its label there, before the slide it
  // is on (moved in the same step) carries the rest of its contents another way.
  const slidesLast = [...changes].sort(
    ([a], [b]) => (byId.get(a)?.type === "frame") - (byId.get(b)?.type === "frame"),
  );
  for (const [id, patch] of slidesLast) {
    const element = byId.get(id);
    if (!element || element.type === "arrow" || element.type === "line") continue;
    const dx = patch.x !== undefined ? patch.x - element.x : 0;
    const dy = patch.y !== undefined ? patch.y - element.y : 0;
    if (dx === 0 && dy === 0) continue;
    moved.set(id, { dx, dy });
    if (!labelsOf) index();
    for (const other of carriedBy(element)) {
      shift(other, dx, dy);
      for (const label of labels(other.id)) shift(label, dx, dy);
    }
  }
  // nothing moved: no arrow has an end to follow
  if (moved.size === 0) return;
  if (!labelsOf) index();

  // An arrow's end that is on a shape goes where the shape went (nowhere, when the shape
  // stayed), and a loose end goes where the arrow's own slide went.
  const STILL = { dx: 0, dy: 0 };
  for (const arrow of existing) {
    if (arrow.type !== "arrow" || arrow.isDeleted || told.has(arrow.id)) continue;
    const carried = moved.get(arrow.id) ?? STILL;
    const wentWith = (binding) => {
      const shape = binding && byId.get(binding.elementId);
      return shape && !shape.isDeleted ? (moved.get(shape.id) ?? STILL) : carried;
    };
    const start = wentWith(arrow.startBinding);
    const end = wentWith(arrow.endBinding);
    if (start.dx === end.dx && start.dy === end.dy) {
      // the whole arrow goes one way, bends and all: already there if its slide took it
      if (start.dx === carried.dx && start.dy === carried.dy) continue;
      put(arrow, start.dx, start.dy);
      for (const label of labels(arrow.id)) put(label, start.dx, start.dy);
      continue;
    }
    // Its ends went different ways: each end point moves with its own. The origin is the
    // first point, so moving the start shifts the origin and pulls the other points back by
    // the same amount. Bends from the old route would now zigzag back to where things were,
    // so the arrow is straightened.
    const original = arrow.points;
    const points = (original.length > 2 ? [original[0], original.at(-1)] : original).map(
      ([px, py]) => [px, py],
    );
    for (let i = 1; i < points.length; i += 1) {
      points[i] = [points[i][0] - start.dx, points[i][1] - start.dy];
    }
    const last = points.length - 1;
    points[last] = [points[last][0] + end.dx, points[last][1] + end.dy];
    const xs = points.map(([px]) => px);
    const ys = points.map(([, py]) => py);
    put(arrow, start.dx, start.dy, {
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
    // the arrow's own label rides along with the arrow's middle
    for (const label of labels(arrow.id)) {
      put(label, (start.dx + end.dx) / 2, (start.dy + end.dy) / 2);
    }
  }
};

// New text needs a new size (and a label, its container's wrapping); Excalidraw redoes both
// when restoring with refreshDimensions. Only the changed text and its container are passed.
const remeasureText = (elements, changedText) => {
  if (changedText.length === 0) return elements;
  const textIds = new Set(changedText.map(([id]) => id));
  const byId = new Map(elements.map((element) => [element.id, element]));
  const subset = [...textIds].flatMap((id) => {
    const text = byId.get(id);
    const container = text.containerId ? byId.get(text.containerId) : null;
    return container ? [container, text] : [text];
  });
  const remeasured = new Map(
    // refreshDimensions only runs alongside repairBindings. That pass may also edit the
    // container's bindings (it can't see the arrows), so only the text is kept from it.
    restoreElements(subset, null, { refreshDimensions: true, repairBindings: true })
      .filter((element) => textIds.has(element.id))
      // nor can it see the frame, so it takes the text out of it
      .map((element) => [element.id, { ...element, frameId: byId.get(element.id).frameId }]),
  );
  return elements.map((element) => remeasured.get(element.id) ?? element);
};

export const deleteElements = (existing, ids) => {
  const wanted = new Set(ids);
  const known = new Set(existing.filter((e) => !e.isDeleted).map((e) => e.id));
  for (const id of wanted) if (!known.has(id)) throw new Error(`No element with id "${id}".`);
  // A frame's id means the slide: deleting it deletes what is in it, as it does in the Slides
  // panel. Deleting a shape also deletes its label.
  for (const element of existing) {
    if (!element.isDeleted && wanted.has(element.frameId)) wanted.add(element.id);
  }
  for (const element of existing) {
    if (element.containerId && wanted.has(element.containerId)) wanted.add(element.id);
  }
  return existing.map((element) =>
    wanted.has(element.id) && !element.isDeleted
      ? newElementWith(element, { isDeleted: true })
      : element,
  );
};
