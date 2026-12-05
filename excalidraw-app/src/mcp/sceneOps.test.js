import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";

const { addElements, deleteElements, layoutDiagram, summarizeElements, updateElements } =
  await import("./sceneOps");

const box = (id, x, y, label) => ({ id, type: "rectangle", x, y, width: 100, height: 60, label });

describe("addElements", () => {
  it("binds arrows to shapes made in the same call and labels the shapes", () => {
    const { elements, added } = addElements(
      [],
      [
        box("a", 0, 0, "Client"),
        box("b", 300, 0, "Server"),
        { id: "ab", type: "arrow", x: 100, y: 30, width: 200, height: 0, from: "a", to: "b" },
      ],
    );
    expect(elements).toHaveLength(added.length);
    const arrow = added.find((e) => e.id === "ab");
    expect(arrow.startBinding.elementId).toBe("a");
    expect(arrow.endBinding.elementId).toBe("b");
    const summary = summarizeElements(added);
    expect(summary.find((e) => e.id === "a").label).toBe("Client");
    expect(summary.find((e) => e.id === "ab")).toMatchObject({ from: "a", to: "b" });
    // the label text element is folded into its shape
    expect(summary).toHaveLength(3);
  });

  it("places new elements to the right of the existing drawing", () => {
    const first = addElements([], [box("a", 0, 0, "One")]).elements;
    const { added } = addElements(first, [box("b", 0, 0, "Two")]);
    const shape = added.find((e) => e.id === "b");
    expect(shape.x).toBeGreaterThan(100);
    expect(shape.y).toBe(0);
  });

  it("keeps coordinates as given when placement is exact", () => {
    const first = addElements([], [box("a", 0, 0)]).elements;
    const { added } = addElements(first, [box("b", 5, 7)], { placement: "exact" });
    expect(added[0]).toMatchObject({ x: 5, y: 7 });
  });

  it("rejects arrows to elements outside the call and duplicate ids", () => {
    expect(() =>
      addElements([], [{ id: "x", type: "arrow", x: 0, y: 0, from: "nope", to: "nope" }]),
    ).toThrow(/same add_elements call/);
    const first = addElements([], [box("a", 0, 0)]).elements;
    expect(() => addElements(first, [box("a", 0, 0)])).toThrow(/already exists/);
  });
});

describe("layoutDiagram", () => {
  it("lays nodes out left to right with bound arrows", () => {
    const specs = layoutDiagram({
      nodes: [
        { id: "a", label: "Browser" },
        { id: "b", label: "API" },
        { id: "c", label: "Database", shape: "ellipse" },
      ],
      edges: [
        { from: "a", to: "b", label: "HTTPS" },
        { from: "b", to: "c" },
      ],
    });
    const { added } = addElements([], specs);
    const shape = (id) => added.find((e) => e.id === id);
    expect(shape("a").x).toBeLessThan(shape("b").x);
    expect(shape("b").x).toBeLessThan(shape("c").x);
    expect(shape("c").type).toBe("ellipse");
    const arrows = added.filter((e) => e.type === "arrow");
    expect(arrows).toHaveLength(2);
    expect(arrows[0].startBinding.elementId).toBe("a");
  });

  it("rejects edges to unknown nodes and duplicate node ids", () => {
    expect(() => layoutDiagram({ nodes: [{ id: "a" }], edges: [{ from: "a", to: "z" }] })).toThrow(
      /does not exist/,
    );
    expect(() => layoutDiagram({ nodes: [{ id: "a" }, { id: "a" }] })).toThrow(/Duplicate/);
  });
});

describe("updateElements and deleteElements", () => {
  const scene = () => addElements([], [box("a", 0, 0, "Old"), box("b", 300, 0, "Keep")]).elements;

  it("moves, restyles and relabels a shape, bumping its version", () => {
    const before = scene();
    const a = before.find((e) => e.id === "a");
    const after = updateElements(before, [
      { id: "a", x: 50, backgroundColor: "#a5d8ff", label: "New" },
    ]);
    const next = after.find((e) => e.id === "a");
    expect(next).toMatchObject({ x: 50, backgroundColor: "#a5d8ff" });
    expect(next.version).toBeGreaterThan(a.version);
    expect(summarizeElements(after).find((e) => e.id === "a").label).toBe("New");
  });

  it("refuses unknown ids and text on shapes", () => {
    expect(() => updateElements(scene(), [{ id: "zzz", x: 1 }])).toThrow(/No element/);
    expect(() => updateElements(scene(), [{ id: "a", text: "hi" }])).toThrow(/set "label"/);
  });

  it("deletes a shape together with its label", () => {
    const after = deleteElements(scene(), ["a"]);
    const summary = summarizeElements(after);
    expect(summary.map((e) => e.id)).toEqual(["b"]);
    expect(after.filter((e) => e.isDeleted)).toHaveLength(2);
  });
});
