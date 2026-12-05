import dagre from "@dagrejs/dagre";
import {
  convertToExcalidrawElements,
  getCommonBounds,
  getNonDeletedElements,
  newElementWith,
} from "@excalidraw/excalidraw";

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
        const label = labelOf(element);
        if (label !== undefined) summary.label = label;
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

// Claude's element spec -> Excalidraw's element skeleton (the input of convertToExcalidrawElements).
const toSkeleton = (spec) => {
  const { label, from, to, text, ...rest } = spec;
  const skeleton = { ...rest };
  if (spec.type === "text") skeleton.text = text ?? label ?? "";
  else if (label) skeleton.label = { text: label };
  if (from) skeleton.start = { id: from };
  if (to) skeleton.end = { id: to };
  if ((spec.type === "arrow" || spec.type === "line") && skeleton.width == null) {
    skeleton.width = 100;
  }
  return skeleton;
};

const boundsOf = (elements) => {
  const live = getNonDeletedElements(elements);
  if (live.length === 0) return null;
  const [minX, minY, maxX, maxY] = getCommonBounds(live);
  return { minX, minY, maxX, maxY };
};

// Shifts new elements so they sit to the right of the existing drawing, top-aligned,
// instead of landing on top of it.
const placeBesideExisting = (existing, added) => {
  const current = boundsOf(existing);
  const incoming = boundsOf(added);
  if (!current || !incoming) return added;
  const dx = current.maxX + PLACEMENT_GAP - incoming.minX;
  const dy = current.minY - incoming.minY;
  return added.map((element) => ({ ...element, x: element.x + dx, y: element.y + dy }));
};

// Arrows may only point at elements made in the same call: Excalidraw binds them while
// converting, and an unknown id would leave a dangling binding.
const checkReferences = (specs) => {
  const ids = new Set(specs.map((spec) => spec.id).filter(Boolean));
  for (const spec of specs) {
    for (const ref of [spec.from, spec.to]) {
      if (ref && !ids.has(ref)) {
        throw new Error(
          `Arrow ${spec.id ?? "(no id)"} points at "${ref}", which is not in this call. ` +
            "Arrows can only connect elements created in the same add_elements call.",
        );
      }
    }
  }
};

export const addElements = (existing, specs, { placement = "auto" } = {}) => {
  if (!Array.isArray(specs) || specs.length === 0) throw new Error("No elements to add.");
  const existingIds = new Set(existing.map((element) => element.id));
  for (const spec of specs) {
    if (spec.id && existingIds.has(spec.id)) {
      throw new Error(`An element with id "${spec.id}" already exists in this drawing.`);
    }
  }
  checkReferences(specs);
  let added = convertToExcalidrawElements(specs.map(toSkeleton), { regenerateIds: false });
  if (placement === "auto") added = placeBesideExisting(existing, added);
  return { elements: [...existing, ...added], added };
};

// nodes: [{ id, label, shape? }], edges: [{ from, to, label? }]
export const layoutDiagram = ({ nodes, edges = [], direction = "LR" }) => {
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

  const sizeOf = (node) => {
    // Roughly fits Excalifont at 20px: wide enough for the longest line, tall enough for all.
    const lines = String(node.label ?? node.id).split("\n");
    const longest = Math.max(...lines.map((line) => line.length));
    return {
      width: Math.max(140, Math.min(320, longest * 11 + 48)),
      height: Math.max(70, lines.length * 26 + 40),
    };
  };

  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: direction,
    nodesep: 60,
    ranksep: 110,
    marginx: 0,
    marginy: 0,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const node of nodes) graph.setNode(node.id, sizeOf(node));
  for (const edge of edges) graph.setEdge(edge.from, edge.to);
  dagre.layout(graph);

  const shapes = nodes.map((node) => {
    const { x, y, width, height } = graph.node(node.id);
    return {
      id: node.id,
      type: node.shape ?? "rectangle",
      x: x - width / 2,
      y: y - height / 2,
      width,
      height,
      label: node.label ?? node.id,
      ...(node.backgroundColor && {
        backgroundColor: node.backgroundColor,
        fillStyle: "solid",
      }),
      ...(node.shape !== "ellipse" && node.shape !== "diamond" && { roundness: { type: 3 } }),
    };
  });

  const arrows = edges.map((edge, index) => {
    const a = graph.node(edge.from);
    const b = graph.node(edge.to);
    return {
      id: `${edge.from}-to-${edge.to}-${index}`,
      type: "arrow",
      x: a.x,
      y: a.y,
      width: b.x - a.x,
      height: b.y - a.y,
      from: edge.from,
      to: edge.to,
      ...(edge.label && { label: edge.label }),
    };
  });

  return [...shapes, ...arrows];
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
];

export const updateElements = (existing, updates) => {
  const byId = new Map(existing.map((element) => [element.id, element]));
  const changes = new Map();
  for (const { id, label, ...fields } of updates) {
    const element = byId.get(id);
    if (!element || element.isDeleted) throw new Error(`No element with id "${id}".`);
    const patch = {};
    for (const key of EDITABLE_FIELDS) if (fields[key] !== undefined) patch[key] = fields[key];
    if (patch.text !== undefined && element.type !== "text") {
      throw new Error(`Element "${id}" is a ${element.type}; set "label" to change its text.`);
    }
    if (patch.text !== undefined) patch.originalText = patch.text;
    changes.set(id, { ...(changes.get(id) ?? {}), ...patch });

    // A shape's label is a separate text element bound to it.
    if (label !== undefined) {
      const bound = element.boundElements?.find((entry) => entry.type === "text");
      if (!bound) throw new Error(`Element "${id}" has no label to change.`);
      changes.set(bound.id, { ...(changes.get(bound.id) ?? {}), text: label, originalText: label });
    }
  }
  return existing.map((element) =>
    changes.has(element.id) ? newElementWith(element, changes.get(element.id)) : element,
  );
};

export const deleteElements = (existing, ids) => {
  const wanted = new Set(ids);
  const known = new Set(existing.filter((e) => !e.isDeleted).map((e) => e.id));
  for (const id of wanted) if (!known.has(id)) throw new Error(`No element with id "${id}".`);
  // Deleting a shape also deletes its label.
  for (const element of existing) {
    if (element.containerId && wanted.has(element.containerId)) wanted.add(element.id);
  }
  return existing.map((element) =>
    wanted.has(element.id) ? newElementWith(element, { isDeleted: true }) : element,
  );
};
