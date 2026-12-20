import { getCommonBounds, getNonDeletedElements } from "@excalidraw/excalidraw";

// What the user is looking at and pointing at, so Claude can answer "explain this" without
// the user naming elements, and so Claude can point back ("these three").

// Beyond this many, read_drawing_json counts elements instead of listing them, so a big drawing
// doesn't double its reply.
export const MAX_LISTED = 40;

const round = (value) => Math.round(value * 100) / 100;

// The fields that tell Claude which element it is, out of read_drawing_json's fuller summary.
const IDENTITY_KEYS = ["id", "type", "text", "label", "from", "to", "groupIds", "frameId"];

const identify = (summary) =>
  Object.fromEntries(
    IDENTITY_KEYS.filter((key) => summary[key] !== undefined).map((key) => [key, summary[key]]),
  );

// Ids as Claude knows them: a shape's label stands for the shape, and deleted or unknown ids
// are dropped.
const resolveIds = (elements, ids) => {
  const live = new Map(getNonDeletedElements(elements).map((element) => [element.id, element]));
  const resolved = new Set();
  for (const id of ids) {
    const element = live.get(id);
    if (!element) continue;
    resolved.add(element.containerId && live.has(element.containerId) ? element.containerId : id);
  }
  return resolved;
};

const selectedIdsOf = (appState) =>
  Object.entries(appState?.selectedElementIds ?? {})
    .filter(([, selected]) => selected)
    .map(([id]) => id);

// The selected elements, in drawing order, as { selection, selectedCount? }.
// `summaries` is summarizeElements(elements), which read_drawing_json has already made.
export const describeSelection = (elements, summaries, appState) => {
  const ids = resolveIds(elements, selectedIdsOf(appState));
  const selected = summaries.filter((summary) => ids.has(summary.id));
  const result = { selection: selected.slice(0, MAX_LISTED).map(identify) };
  if (selected.length > MAX_LISTED) result.selectedCount = selected.length;
  return result;
};

// Ids read_drawing_json reports for the selection, for scope "selection": the selected elements
// and, for a selected frame, what is inside it.
export const selectionScopeIds = (elements, appState) => {
  const ids = resolveIds(elements, selectedIdsOf(appState));
  for (const element of getNonDeletedElements(elements)) {
    if (element.frameId && ids.has(element.frameId)) ids.add(element.id);
  }
  return ids;
};

// The part of the canvas the window shows, in scene coordinates ("0 -" so no scroll reads
// as 0, not -0).
const visibleArea = (appState) => {
  const zoom = appState.zoom?.value ?? 1;
  return {
    x: 0 - (appState.scrollX ?? 0),
    y: 0 - (appState.scrollY ?? 0),
    width: (appState.width ?? 0) / zoom,
    height: (appState.height ?? 0) / zoom,
    zoom,
  };
};

// Elements Claude can refer to (not shape labels) that overlap the visible area, in drawing
// order.
export const idsInView = (elements, appState) => {
  const area = visibleArea(appState);
  return getNonDeletedElements(elements)
    .filter((element) => !(element.type === "text" && element.containerId))
    .filter((element) => {
      const [x1, y1, x2, y2] = getCommonBounds([element]);
      return (
        x1 <= area.x + area.width && x2 >= area.x && y1 <= area.y + area.height && y2 >= area.y
      );
    })
    .map((element) => element.id);
};

// The visible area and what's in it: inView is "all", the ids in view, or { count } when
// there are too many to list.
export const describeView = (elements, appState) => {
  const area = visibleArea(appState);
  const visible = idsInView(elements, appState);
  const total = getNonDeletedElements(elements).filter(
    (element) => !(element.type === "text" && element.containerId),
  ).length;
  let inView;
  if (total > 0 && visible.length === total) inView = "all";
  else if (visible.length > MAX_LISTED) inView = { count: visible.length };
  else inView = visible;
  return {
    x: round(area.x),
    y: round(area.y),
    width: round(area.width),
    height: round(area.height),
    zoom: round(area.zoom),
    inView,
  };
};

// The appState that selects exactly these elements in Excalidraw's UI, so the user sees
// which ones Claude means. A group whose members are all given is selected as a group, the
// way clicking it would. Only selection changes; the elements are left alone.
export const highlightState = (elements, ids) => {
  const chosen = resolveIds(elements, ids);
  const live = getNonDeletedElements(elements);
  const selectedGroupIds = {};
  for (const element of live) {
    if (!chosen.has(element.id)) continue;
    // the outermost group, as Excalidraw selects it
    const group = element.groupIds?.at(-1);
    if (!group || selectedGroupIds[group]) continue;
    const members = live.filter((other) => other.groupIds?.includes(group));
    if (members.every((member) => chosen.has(member.id) || member.containerId)) {
      selectedGroupIds[group] = true;
    }
  }
  return {
    selectedElementIds: Object.fromEntries([...chosen].map((id) => [id, true])),
    selectedGroupIds,
    editingGroupId: null,
  };
};
