import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";

const { addElements, summarizeElements } = await import("./sceneOps");
const { describeSelection, describeView, highlightState, MAX_LISTED } = await import("./selection");

const box = (id, x, y, label, extra = {}) => ({
  id,
  type: "rectangle",
  x,
  y,
  width: 100,
  height: 60,
  label,
  ...extra,
});

// A small architecture sketch: two grouped services in a frame, a database outside it, and a
// loose note far to the right.
const scene = () =>
  addElements(
    [],
    [
      box("api", 0, 0, "API", { group: "svc" }),
      box("worker", 0, 200, "Worker", { group: "svc" }),
      { id: "backend", type: "frame", label: "Backend", children: ["api", "worker"] },
      box("db", 400, 0, "Postgres"),
      { id: "api-db", type: "arrow", x: 0, y: 0, from: "api", to: "db", label: "SQL" },
      { id: "note", type: "text", x: 3000, y: 0, text: "TODO: caching" },
    ],
    { placement: "exact" },
  ).elements;

const selecting = (...ids) => ({
  selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])),
});

const view = (x, y, width, height, zoom = 1) => ({
  scrollX: -x,
  scrollY: -y,
  width: width * zoom,
  height: height * zoom,
  zoom: { value: zoom },
});

describe("describeSelection", () => {
  it("identifies selected elements by type, label, text, group and frame", () => {
    const elements = scene();
    const result = describeSelection(
      elements,
      summarizeElements(elements),
      selecting("db", "api", "note"),
    );
    // in drawing order, not the order Excalidraw happened to record them
    expect(result).toEqual({
      selection: [
        { id: "api", type: "rectangle", label: "API", groupIds: ["svc"], frameId: "backend" },
        { id: "db", type: "rectangle", label: "Postgres" },
        { id: "note", type: "text", text: "TODO: caching" },
      ],
    });
  });

  it("reports arrows with their ends and frames with their title", () => {
    const elements = scene();
    const { selection } = describeSelection(
      elements,
      summarizeElements(elements),
      selecting("api-db", "backend"),
    );
    expect(selection).toEqual([
      { id: "backend", type: "frame", label: "Backend" },
      { id: "api-db", type: "arrow", label: "SQL", from: "api", to: "db" },
    ]);
  });

  it("reports a selected label as the shape it belongs to, once", () => {
    const elements = scene();
    const label = elements.find((element) => element.containerId === "db");
    const { selection } = describeSelection(
      elements,
      summarizeElements(elements),
      selecting(label.id, "db"),
    );
    expect(selection.map((entry) => entry.id)).toEqual(["db"]);
  });

  it("is empty when nothing (or only deleted elements) is selected", () => {
    const elements = scene().map((element) =>
      element.id === "db" ? { ...element, isDeleted: true } : element,
    );
    const summaries = summarizeElements(elements);
    expect(describeSelection(elements, summaries, {})).toEqual({ selection: [] });
    expect(describeSelection(elements, summaries, selecting("db", "gone"))).toEqual({
      selection: [],
    });
  });

  it("caps a large selection and says how many were selected", () => {
    const many = addElements(
      [],
      Array.from({ length: MAX_LISTED + 5 }, (_, i) => box(`b${i}`, i * 150, 0)),
      { placement: "exact" },
    ).elements;
    const result = describeSelection(
      many,
      summarizeElements(many),
      selecting(...many.map((element) => element.id)),
    );
    expect(result.selection).toHaveLength(MAX_LISTED);
    expect(result.selectedCount).toBe(MAX_LISTED + 5);
  });
});

describe("describeView", () => {
  it("gives the visible area in scene coordinates and which elements are in it", () => {
    // the left half of the drawing at 50% zoom: frame, database and arrow, not the far note
    const result = describeView(scene(), view(-100, -100, 1000, 800, 0.5));
    expect(result).toEqual({
      x: -100,
      y: -100,
      width: 1000,
      height: 800,
      zoom: 0.5,
      inView: ["api", "worker", "backend", "db", "api-db"],
    });
  });

  it('says "all" when the whole drawing is visible', () => {
    expect(describeView(scene(), view(-200, -200, 4000, 1000)).inView).toBe("all");
  });

  it("lists nothing when looking at empty canvas", () => {
    expect(describeView(scene(), view(10000, 10000, 500, 500)).inView).toEqual([]);
  });

  it("counts instead of listing when many elements are in view", () => {
    const many = addElements(
      [],
      Array.from({ length: MAX_LISTED + 10 }, (_, i) => box(`b${i}`, i * 150, 0)),
      { placement: "exact" },
    ).elements;
    // everything except the last box
    const width = (MAX_LISTED + 9) * 150 - 10;
    expect(describeView(many, view(0, 0, width, 500)).inView).toEqual({
      count: MAX_LISTED + 9,
    });
  });
});

describe("highlightState", () => {
  it("selects the given elements without touching the elements themselves", () => {
    const elements = scene();
    const before = JSON.stringify(elements);
    expect(highlightState(elements, ["db", "note"])).toEqual({
      selectedElementIds: { db: true, note: true },
      selectedGroupIds: {},
      editingGroupId: null,
    });
    expect(JSON.stringify(elements)).toBe(before);
  });

  it("selects a whole group as a group, and labels as their shape", () => {
    const elements = scene();
    const label = elements.find((element) => element.containerId === "db");
    expect(highlightState(elements, ["api", "worker", label.id])).toEqual({
      selectedElementIds: { api: true, worker: true, db: true },
      selectedGroupIds: { svc: true },
      editingGroupId: null,
    });
    // part of a group is just those elements
    expect(highlightState(elements, ["api"]).selectedGroupIds).toEqual({});
  });

  it("skips unknown and deleted ids", () => {
    const elements = scene().map((element) =>
      element.id === "db" ? { ...element, isDeleted: true } : element,
    );
    expect(highlightState(elements, ["db", "nope", "api"]).selectedElementIds).toEqual({
      api: true,
    });
  });
});
