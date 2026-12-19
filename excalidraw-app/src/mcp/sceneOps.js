import dagre from "@dagrejs/dagre";
import {
  FONT_FAMILY,
  convertToExcalidrawElements,
  restoreElements,
  getCommonBounds,
  getNonDeletedElements,
  newElementWith,
} from "@excalidraw/excalidraw";
import { NEW_SLIDE } from "../slides/slideModel";

// Scene edits Claude asks for over MCP, kept free of React and Electron so they can be tested.
// Each function takes the current scene elements and returns the elements to set.

// Space between what is already on the canvas and what Claude adds.
const PLACEMENT_GAP = 120;

const round = (value) => Math.round(value * 100) / 100;

// What Claude reads back: enough to refer to and reason about elements, without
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
        if (element.groupIds?.length) summary.groupIds = element.groupIds;
        if (element.frameId) summary.frameId = element.frameId;
        return summary;
      })
  );
};

// Fonts Claude can pick, by what they look like. Looked up when used, not at load, so code
// that stubs out Excalidraw (the App tests) can still import this module.
const FONT_NAMES = { "hand-drawn": "Excalifont", normal: "Nunito", code: "Comic Shanns" };
export const fontFamilyId = (name) => FONT_FAMILY[FONT_NAMES[name]];

// Space between a frame's edge and the elements inside it.
const FRAME_PADDING = 28;

// Every element needs a position, except a frame drawn around its children.
const checkPositions = (specs) => {
  for (const spec of specs) {
    const sizedByChildren = spec.type === "frame" && spec.children?.length;
    if (!sizedByChildren && (typeof spec.x !== "number" || typeof spec.y !== "number")) {
      throw new Error(`Element ${spec.id ?? `(${spec.type})`} needs x and y.`);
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
            "the drawing. Call read_drawing for the ids in the drawing.",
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
  return elements.map((element) =>
    next.has(element.id) && (element.frameId ?? null) !== next.get(element.id)
      ? newElementWith(element, { frameId: next.get(element.id) })
      : element,
  );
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

// Absolute points for an arrow: from the start shape's outline, through any route points
// (dagre's path around other nodes), to the end shape's outline. An end not bound to a
// shape stays where the spec put it.
const arrowPath = (spec, startShape, endShape) => {
  // Claude's own waypoints are relative to x/y: the first and last are the loose ends,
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

// Claude's element spec -> Excalidraw's element skeleton (the input of convertToExcalidrawElements).
// `from`/`to` are left out here and bound after conversion, so ends can attach to elements
// that already exist as well as to ones made in the same call.
const toSkeleton = (spec, shapeFor) => {
  const { label, from, to, text, group, fontFamily, curved, ...rest } = spec;
  const skeleton = { ...rest };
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
    skeleton.roundness = sharp ? null : { type: 2 };
  }
  // Rounded corners, like the boxes draw_diagram makes, so mixed drawings look consistent.
  if (spec.type === "rectangle" && spec.roundness === undefined) skeleton.roundness = { type: 3 };
  if (spec.type === "arrow" || spec.type === "line") {
    const path = arrowPath(spec, shapeFor(from), shapeFor(to));
    const [origin] = path;
    const points = path.map((point) => [point.x - origin.x, point.y - origin.y]);
    const xs = points.map(([x]) => x);
    const ys = points.map(([, y]) => y);
    Object.assign(skeleton, {
      x: origin.x,
      y: origin.y,
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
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

// Shifts new specs so they land to the right of the existing drawing, top-aligned,
// instead of on top of it.
const placeBesideExisting = (existing, specs) => {
  const current = boundsOf(existing);
  const incoming = specBounds(specs);
  if (!current || !incoming) return specs;
  const dx = current.maxX + PLACEMENT_GAP - incoming.minX;
  const dy = current.minY - incoming.minY;
  return specs.map((spec) => ({
    ...spec,
    ...(spec.x !== undefined && { x: spec.x + dx }),
    ...(spec.y !== undefined && { y: spec.y + dy }),
    ...(spec.route && { route: spec.route.map((p) => ({ x: p.x + dx, y: p.y + dy })) }),
  }));
};

// Arrow ends may name a shape made in this call or one already in the drawing.
const checkReferences = (specs, existingById) => {
  const newIds = new Set(specs.map((spec) => spec.id).filter(Boolean));
  for (const spec of specs) {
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
            "in the drawing. Call read_drawing for the ids in the drawing.",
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

let generatedIdCount = 0;
const generatedId = () => `claude-${Date.now().toString(36)}-${(generatedIdCount += 1)}`;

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
  // A deleted element keeps its id (for undo). Redrawing with that id replaces it, so Claude
  // can delete something and draw it again under the same name.
  const reused = new Set(specs.map((spec) => spec.id).filter(Boolean));
  existing = existing.filter((element) => !(element.isDeleted && reused.has(element.id)));
  // Bindings and frames are recorded by id, so everything that uses them needs one.
  let prepared = specs.map((spec) =>
    spec.id || !(spec.from || spec.to || spec.frameId || spec.type === "frame")
      ? spec
      : { ...spec, id: generatedId() },
  );
  checkPositions(prepared);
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
  const bound = bindArrows(prepared, converted, existing);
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
const segmentHitsBox = (a, b, box, pad) => {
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

// nodes: [{ id, label, shape? }], edges: [{ from, to, label? }]
export const layoutDiagram = ({ nodes, edges = [], direction = "LR", groups = [] }) => {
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
  const labelOf = (node) => wrapLabel(node.label ?? node.id, node.shape === "diamond" ? 9 : 16);

  // Roughly fits Excalifont at 20px (about 11px a character, 26px a line), with padding.
  const textSize = (text) => {
    const lines = String(text).split("\n");
    const longest = Math.max(...lines.map((line) => line.length));
    return { width: longest * 11, height: lines.length * 26 };
  };

  const sizeOf = (node) => {
    const text = textSize(labelOf(node));
    if (node.shape === "diamond") {
      // Only the middle half of a diamond can hold text, so it needs about twice the room.
      return {
        width: Math.max(170, Math.min(360, text.width * 1.9 + 40)),
        height: Math.max(110, text.height * 2 + 40),
      };
    }
    if (node.shape === "ellipse") {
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
  for (const node of nodes) graph.setNode(node.id, sizeOf(node));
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
      const { x, y, width, height } = graph.node(node.id);
      return [node.id, { x: x - width / 2, y: y - height / 2, width, height, cx: x, cy: y }];
    }),
  );

  const shapes = nodes.map((node) => {
    const { x, y, width, height } = boxes.get(node.id);
    return {
      id: node.id,
      type: node.shape ?? "rectangle",
      x,
      y,
      width,
      height,
      label: labelOf(node),
      ...(node.backgroundColor && {
        backgroundColor: node.backgroundColor,
        fillStyle: "solid",
      }),
    };
  });

  // Along the flow ("rank" axis) and across it.
  const horizontal = direction === "LR" || direction === "RL";
  const forwardSign = direction === "LR" || direction === "TB" ? 1 : -1;
  const along = (box) => (horizontal ? box.cx : box.cy);

  // Edges that run against the flow (loops back to an earlier step) would retrace the forward
  // edges. They detour below (or to the right of) every node they pass, each in its own lane.
  let backLanes = 0;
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
      route = points.slice(1, -1).map(({ x, y }) => ({ x, y }));
    }
    return {
      id: `${edge.from}-to-${edge.to}-${index}`,
      type: "arrow",
      x: from.cx,
      y: from.cy,
      from: edge.from,
      to: edge.to,
      ...(route.length > 0 && { route }),
      ...(edge.label && { label: edge.label }),
      ...(edge.style && edge.style !== "solid" && { strokeStyle: edge.style }),
      ...(edge.twoWay && { startArrowhead: "arrow" }),
    };
  });

  // Each group's frame wraps its nodes; it goes first so the nodes draw on top of it.
  const frames = groups
    .filter((group) => group.nodes?.length)
    .map((group) => ({
      id: group.id,
      type: "frame",
      label: group.label ?? group.id,
      children: group.nodes,
    }));

  return [...frames, ...shapes, ...arrows];
};

// Fields Claude may change on an existing element. Geometry, text and style only:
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
];

export const updateElements = (existing, updates) => {
  const byId = new Map(existing.map((element) => [element.id, element]));
  const changes = new Map();
  const framing = new Map();
  for (const { id, label, frameId, ...fields } of updates) {
    const element = byId.get(id);
    if (!element || element.isDeleted) throw new Error(`No element with id "${id}".`);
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
    if (patch.text !== undefined && element.type !== "text") {
      throw new Error(`Element "${id}" is a ${element.type}; set "label" to change its text.`);
    }
    if (patch.text !== undefined) patch.originalText = patch.text;
    for (const end of ["startArrowhead", "endArrowhead"]) {
      if (patch[end] === "none") patch[end] = null;
    }
    if (fields.fontFamily !== undefined) patch.fontFamily = fontFamilyId(fields.fontFamily);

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
    changes.set(id, { ...(changes.get(id) ?? {}), ...patch });

    // A frame's label is its name.
    if (label !== undefined && element.type === "frame") {
      changes.set(id, { ...(changes.get(id) ?? {}), name: label });
      continue;
    }
    // A shape's label is a separate text element bound to it.
    if (label !== undefined) {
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
  const placed = resized.length ? placeLabels(remeasured, new Set(resized)) : remeasured;

  // Arrows attached to a shape whose size changed (by Claude, or grown to fit its label) are
  // put back on its new outline. An arrow Claude placed itself in this call is left alone.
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
  const placedByClaude = new Set(
    updates.filter((u) => u.x !== undefined || u.y !== undefined).map((u) => u.id),
  );
  let result = reshaped.size ? resnapArrows(placed, reshaped, placedByClaude) : placed;
  for (const [frameId, ids] of framing) {
    result = setFrame(result, ids, frameId === "none" ? null : frameId);
  }
  // sized last, once everything that is leaving a frame has left it
  for (const frameId of framing.keys()) {
    const frame = result.find((element) => element.id === frameId);
    if (frame) result = fitFrame(result, frameId, frame);
  }
  return result;
};

const isLinear = (element) => element?.type === "arrow" || element?.type === "line";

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
  const moved = new Map();
  const shift = (element, dx, dy) => {
    if (moved.has(element.id)) return;
    moved.set(element.id, { dx, dy });
    const patch = changes.get(element.id) ?? {};
    // an element Claude moved explicitly keeps the position it was given
    if (patch.x === undefined) patch.x = element.x + dx;
    if (patch.y === undefined) patch.y = element.y + dy;
    changes.set(element.id, patch);
  };

  for (const [id, patch] of [...changes]) {
    const element = byId.get(id);
    if (!element || element.type === "arrow" || element.type === "line") continue;
    const dx = patch.x !== undefined ? patch.x - element.x : 0;
    const dy = patch.y !== undefined ? patch.y - element.y : 0;
    if (dx === 0 && dy === 0) continue;
    moved.set(id, { dx, dy });
    const carried = existing.filter(
      (other) =>
        !other.isDeleted &&
        (other.containerId === id || (element.type === "frame" && other.frameId === id)),
    );
    for (const other of carried) {
      shift(other, dx, dy);
      for (const label of existing.filter((t) => t.containerId === other.id && !t.isDeleted)) {
        shift(label, dx, dy);
      }
    }
  }

  for (const arrow of existing) {
    if (arrow.type !== "arrow" || arrow.isDeleted || moved.has(arrow.id)) continue;
    const start = arrow.startBinding && moved.get(arrow.startBinding.elementId);
    const end = arrow.endBinding && moved.get(arrow.endBinding.elementId);
    if (!start && !end) continue;
    if (changes.get(arrow.id)?.x !== undefined || changes.get(arrow.id)?.y !== undefined) continue;
    if (start && end && start.dx === end.dx && start.dy === end.dy) {
      shift(arrow, start.dx, start.dy);
      continue;
    }
    // One end moved: move that point only. The origin is the first point, so moving the
    // start shifts the origin and pulls the other points back by the same amount. Bends from
    // the old route would now zigzag back to where things were, so the arrow is straightened.
    const original = arrow.points;
    const points = (original.length > 2 ? [original[0], original.at(-1)] : original).map(
      ([px, py]) => [px, py],
    );
    let { x, y } = arrow;
    if (start) {
      x += start.dx;
      y += start.dy;
      for (let i = 1; i < points.length; i += 1) {
        points[i] = [points[i][0] - start.dx, points[i][1] - start.dy];
      }
    }
    if (end) {
      const last = points.length - 1;
      points[last] = [points[last][0] + end.dx, points[last][1] + end.dy];
    }
    const xs = points.map(([px]) => px);
    const ys = points.map(([, py]) => py);
    changes.set(arrow.id, {
      ...(changes.get(arrow.id) ?? {}),
      x,
      y,
      points,
      width: Math.max(...xs) - Math.min(...xs),
      height: Math.max(...ys) - Math.min(...ys),
    });
    // the arrow's own label rides along with the arrow
    for (const label of existing.filter((t) => t.containerId === arrow.id && !t.isDeleted)) {
      const mid = {
        dx: ((start?.dx ?? 0) + (end?.dx ?? 0)) / 2,
        dy: ((start?.dy ?? 0) + (end?.dy ?? 0)) / 2,
      };
      shift(label, mid.dx, mid.dy);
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
  // Deleting a shape also deletes its label.
  for (const element of existing) {
    if (element.containerId && wanted.has(element.containerId)) wanted.add(element.id);
  }
  return existing.map((element) => {
    if (wanted.has(element.id)) return newElementWith(element, { isDeleted: true });
    // what was in a deleted frame stays in the drawing, no longer in a frame
    return wanted.has(element.frameId) ? newElementWith(element, { frameId: null }) : element;
  });
};
