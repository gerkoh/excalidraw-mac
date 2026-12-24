import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";
import { cases } from "../../../test/cases.js";
import { fc, rule } from "../../../test/rules.js";

const {
  addElements,
  arrangeSlides,
  keepArranged,
  updateSlides,
  deleteElements,
  drawDiagram,
  drawTable,
  layoutDiagram,
  outlineDrawing,
  overlappedSlides,
  resideElbows,
  segmentHitsBox,
  summarizeElements,
  updateElements,
  wrapLabel,
} = await import("./sceneOps");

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

  it("rejects arrows to unknown or unbindable elements, and duplicate ids", () => {
    expect(() =>
      addElements([], [{ id: "x", type: "arrow", x: 0, y: 0, from: "nope", to: "nope" }]),
    ).toThrow(/neither in this call nor in the drawing/);
    const first = addElements([], [box("a", 0, 0)]).elements;
    expect(() => addElements(first, [box("a", 0, 0)])).toThrow(/already exists/);
    const withLine = addElements([], [{ id: "l", type: "line", x: 0, y: 0, width: 50 }]).elements;
    expect(() =>
      addElements(withLine, [{ id: "y", type: "arrow", x: 0, y: 0, from: "l" }]),
    ).toThrow(/cannot attach/);
    expect(() =>
      addElements(first, [{ id: "r", type: "rectangle", x: 0, y: 0, from: "a" }]),
    ).toThrow(/Only arrows and lines/);
  });

  it("connects a new arrow to shapes already in the drawing, recording both sides", () => {
    const first = addElements([], [box("a", 0, 0, "Old"), box("b", 400, 0, "Older")]).elements;
    const { elements, added } = addElements(first, [
      { type: "arrow", x: 0, y: 0, from: "a", to: "b", label: "calls" },
    ]);
    const arrow = added.find((element) => element.type === "arrow");
    expect(arrow.id).toMatch(/^assistant-/);
    expect(arrow.startBinding).toMatchObject({ elementId: "a" });
    expect(arrow.endBinding).toMatchObject({ elementId: "b" });
    const a = elements.find((element) => element.id === "a");
    const b = elements.find((element) => element.id === "b");
    expect(a.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    expect(b.boundElements).toContainEqual({ id: arrow.id, type: "arrow" });
    // starts just right of a (x 0..100) and ends just left of b (x 400..500), not moved aside
    expect(arrow.x).toBeGreaterThan(100);
    expect(arrow.x).toBeLessThan(110);
    expect(arrow.x + arrow.points.at(-1)[0]).toBeGreaterThan(390);
    expect(arrow.x + arrow.points.at(-1)[0]).toBeLessThan(400);
    expect(summarizeElements(elements).find((e) => e.id === arrow.id)).toMatchObject({
      from: "a",
      to: "b",
      label: "calls",
    });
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

  it("sizes diamonds for their text and routes a loop back around the other nodes", () => {
    const specs = layoutDiagram({
      nodes: [
        { id: "pay", label: "Payment" },
        { id: "ok", label: "Payment ok?", shape: "diamond" },
        { id: "done", label: "Done" },
        { id: "retry", label: "Retry payment" },
      ],
      edges: [
        { from: "pay", to: "ok" },
        { from: "ok", to: "done", label: "yes" },
        { from: "ok", to: "retry", label: "no" },
        { from: "retry", to: "pay" },
      ],
    });
    const diamond = specs.find((spec) => spec.id === "ok");
    expect(diamond.width).toBeGreaterThanOrEqual(170);
    expect(diamond.height).toBeGreaterThanOrEqual(110);

    const { added } = addElements([], specs);
    const arrows = added.filter((element) => element.type === "arrow");
    expect(arrows.every((arrow) => arrow.startBinding && arrow.endBinding)).toBe(true);
    // the loop back to Payment bends instead of cutting straight through the diamond
    const loop = arrows.find((arrow) => arrow.id.startsWith("retry-to-pay"));
    expect(loop.points.length).toBeGreaterThan(2);
  });

  it("routes a loop back below the nodes it passes, and keeps forward edges straight", () => {
    const specs = layoutDiagram({
      nodes: [
        { id: "cart", label: "Cart" },
        { id: "pay", label: "Payment" },
        { id: "ok", label: "Payment ok?", shape: "diamond" },
        { id: "done", label: "Done" },
      ],
      edges: [
        { from: "cart", to: "pay" },
        { from: "pay", to: "ok" },
        { from: "ok", to: "done", label: "yes" },
        { from: "ok", to: "pay", label: "no" },
      ],
    });
    const node = (id) => specs.find((spec) => spec.id === id);
    const lowest = Math.max(...["pay", "ok"].map((id) => node(id).y + node(id).height));
    const loop = specs.find((spec) => spec.id.startsWith("ok-to-pay"));
    expect(loop.route).toHaveLength(2);
    expect(loop.route.every((point) => point.y > lowest)).toBe(true);
    expect(specs.find((spec) => spec.id.startsWith("pay-to-ok")).route).toBeUndefined();
    // "Payment ok?" is wrapped, so the diamond isn't stretched wide
    expect(node("ok").label).toBe("Payment\nok?");
    expect(node("ok").width).toBeLessThanOrEqual(200);
  });

  it("rejects edges to unknown nodes and duplicate node ids", () => {
    expect(() => layoutDiagram({ nodes: [{ id: "a" }], edges: [{ from: "a", to: "z" }] })).toThrow(
      /does not exist/,
    );
    expect(() => layoutDiagram({ nodes: [{ id: "a" }, { id: "a" }] })).toThrow(/Duplicate/);
  });
});

describe("updateElements and deleteElements", () => {
  const labelOf = (elements, id) =>
    elements.find((e) => e.type === "text" && e.containerId === id && !e.isDeleted);
  const centre = (e) => ({ x: e.x + e.width / 2, y: e.y + e.height / 2 });

  it("keeps a shape's label centred when the shape is resized", () => {
    const before = addElements([], [box("a", 0, 0, "Client")]).elements;
    const after = updateElements(before, [{ id: "a", width: 300, height: 140 }]);
    const shape = after.find((e) => e.id === "a");
    const label = labelOf(after, "a");
    expect(centre(label).x).toBeCloseTo(centre(shape).x, 0);
    expect(centre(label).y).toBeCloseTo(centre(shape).y, 0);
  });

  it("rewraps and centres a label when its shape is moved and resized at once", () => {
    const before = addElements(
      [],
      [
        {
          id: "u",
          type: "ellipse",
          x: 0,
          y: 0,
          width: 360,
          height: 100,
          label: "Users (web / mobile)",
        },
      ],
    ).elements;
    const after = updateElements(before, [{ id: "u", x: 60, y: 20, width: 160, height: 80 }]);
    const shape = after.find((e) => e.id === "u");
    const label = labelOf(after, "u");
    expect(label.width).toBeLessThanOrEqual(shape.width);
    expect(label.y + label.height).toBeLessThanOrEqual(shape.y + shape.height);
    expect(centre(label).x).toBeCloseTo(centre(shape).x, 0);
    expect(centre(label).y).toBeCloseTo(centre(shape).y, 0);
  });

  const arrowEnds = (arrow) => ({
    start: { x: arrow.x + arrow.points[0][0], y: arrow.y + arrow.points[0][1] },
    end: { x: arrow.x + arrow.points.at(-1)[0], y: arrow.y + arrow.points.at(-1)[1] },
  });

  it("keeps an attached arrow on the edge of a shape that is resized", () => {
    const before = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 400, 0, "B"),
        { id: "ab", type: "arrow", x: 0, y: 0, from: "a", to: "b", label: "calls" },
      ],
      { placement: "exact" },
    ).elements;
    const after = updateElements(before, [{ id: "a", width: 200 }]);
    const { start, end } = arrowEnds(after.find((e) => e.id === "ab"));
    // starts just past A's new right edge (x = 200), still ends at B's left edge (x = 400)
    expect(start.x).toBeGreaterThan(200);
    expect(start.x).toBeLessThan(215);
    expect(start.y).toBeCloseTo(30, 0);
    expect(end.x).toBeLessThan(400);
    expect(end.x).toBeGreaterThan(385);
    // the arrow's label stays on the arrow, between the two ends
    const label = labelOf(after, "ab");
    expect(centre(label).x).toBeGreaterThan(start.x);
    expect(centre(label).x).toBeLessThan(end.x);
  });

  it("keeps an attached arrow on an ellipse that is moved and resized at once", () => {
    const before = addElements(
      [],
      [
        { id: "u", type: "ellipse", x: 440, y: -90, width: 320, height: 110, label: "Users" },
        box("lb", 550, 150, "LB"),
        { id: "https", type: "arrow", x: 0, y: 0, from: "u", to: "lb", label: "HTTPS" },
      ],
      { placement: "exact" },
    ).elements;
    const after = updateElements(before, [{ id: "u", x: 500, y: -70, width: 200, height: 80 }]);
    const u = after.find((e) => e.id === "u");
    const { start } = arrowEnds(after.find((e) => e.id === "https"));
    // the start sits just below the ellipse's new bottom, near its centre line
    expect(start.y).toBeGreaterThan(u.y + u.height);
    expect(start.y).toBeLessThan(u.y + u.height + 15);
    expect(Math.abs(start.x - (u.x + u.width / 2))).toBeLessThan(25);
  });

  it("rewraps a label to fit when its shape gets narrower", () => {
    const before = addElements(
      [],
      [
        {
          id: "u",
          type: "ellipse",
          x: 0,
          y: 0,
          width: 360,
          height: 100,
          label: "Users (web / mobile)",
        },
      ],
    ).elements;
    const after = updateElements(before, [{ id: "u", width: 160 }]);
    const shape = after.find((e) => e.id === "u");
    const label = labelOf(after, "u");
    expect(label.width).toBeLessThanOrEqual(shape.width);
    expect(label.y).toBeGreaterThanOrEqual(shape.y);
    expect(label.y + label.height).toBeLessThanOrEqual(shape.y + shape.height);
    expect(centre(label).x).toBeCloseTo(centre(shape).x, 0);
  });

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

  it("re-measures a label when its text changes", () => {
    const before = scene();
    const labelOf = (elements) =>
      elements.find((element) => element.type === "text" && element.containerId === "a");
    const after = updateElements(before, [{ id: "a", label: "A much longer label" }]);
    expect(labelOf(after).width).toBeGreaterThan(labelOf(before).width);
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

describe("an image's description", () => {
  const image = (customData) => ({
    id: "img",
    type: "image",
    x: 0,
    y: 0,
    width: 100,
    height: 60,
    fileId: "f1",
    isDeleted: false,
    ...(customData && { customData }),
  });

  it("is kept on a picture the user pasted, and listed when the drawing is read", () => {
    const after = updateElements([image()], [{ id: "img", description: "Login page" }]);
    expect(after[0].customData).toEqual({ image: { description: "Login page" } });
    expect(summarizeElements(after)[0]).toMatchObject({ description: "Login page" });
  });

  it("leaves what else a picture keeps: its source, or a formula's LaTeX", () => {
    const formula = image({ latex: "x^2", color: "#1e1e1e" });
    const described = updateElements([formula], [{ id: "img", description: "The parabola" }]);
    expect(described[0].customData).toEqual({
      latex: "x^2",
      color: "#1e1e1e",
      image: { description: "The parabola" },
    });
    expect(summarizeElements(described)[0]).toMatchObject({
      latex: "x^2",
      description: "The parabola",
    });
    const sourced = image({ image: { description: "Old", source: "https://example.com" } });
    const cleared = updateElements([sourced], [{ id: "img", description: "" }]);
    expect(cleared[0].customData).toEqual({ image: { source: "https://example.com" } });
    const bare = updateElements(
      [image({ image: { description: "Old" } })],
      [{ id: "img", description: "" }],
    );
    expect(bare[0].customData).toEqual({});
  });

  it("is set together with where the picture is from", () => {
    const after = updateElements(
      [image()],
      [{ id: "img", description: "Login page", source: "https://example.com/login" }],
    );
    expect(summarizeElements(after)[0]).toMatchObject({
      description: "Login page",
      source: "https://example.com/login",
    });
    const unsourced = updateElements(after, [{ id: "img", source: "" }]);
    expect(unsourced[0].customData).toEqual({ image: { description: "Login page" } });
  });

  it("is refused on anything that isn't a picture", () => {
    const before = addElements([], [box("a", 0, 0, "Client")]).elements;
    expect(() => updateElements(before, [{ id: "a", description: "A box" }])).toThrow(
      /only an image has a description/,
    );
  });
});

describe("wrapLabel", () => {
  it("wraps long one-line labels into balanced lines and leaves the rest alone", () => {
    expect(wrapLabel("Payment ok?", 9)).toBe("Payment\nok?");
    expect(wrapLabel("Validate the shipping address", 16)).toBe("Validate the\nshipping address");
    expect(wrapLabel("Cart", 9)).toBe("Cart");
    expect(wrapLabel("Already\nsplit by hand", 5)).toBe("Already\nsplit by hand");
  });
});

describe("rectangle corners", () => {
  it("rounds rectangles by default, like draw_diagram's boxes", () => {
    const { added } = addElements([], [box("r", 0, 0)]);
    expect(added[0].roundness).toEqual({ type: 3 });
  });
});

describe("richer drawing", () => {
  it("groups elements, picks fonts and sets arrowheads", () => {
    const { added } = addElements(
      [],
      [
        { ...box("a", 0, 0, "API"), group: "svc", fontFamily: "code" },
        { ...box("b", 300, 0, "DB"), group: "svc" },
        {
          id: "ab",
          type: "arrow",
          x: 0,
          y: 0,
          from: "a",
          to: "b",
          startArrowhead: "dot",
          endArrowhead: "none",
        },
      ],
      { placement: "exact" },
    );
    const byId = (id) => added.find((element) => element.id === id);
    expect(byId("a").groupIds).toEqual(["svc"]);
    expect(byId("b").groupIds).toEqual(["svc"]);
    const apiLabel = added.find((element) => element.containerId === "a");
    expect(apiLabel.fontFamily).toBe(8);
    expect(byId("ab").startArrowhead).toBe("dot");
    expect(byId("ab").endArrowhead).toBeNull();
  });

  it("draws bent arrows through waypoints with sharp corners", () => {
    const { added } = addElements(
      [],
      [
        {
          id: "bend",
          type: "arrow",
          x: 10,
          y: 20,
          points: [
            [0, 0],
            [0, 80],
            [120, 80],
          ],
        },
      ],
      { placement: "exact" },
    );
    const arrow = added[0];
    expect(arrow.points).toHaveLength(3);
    expect(arrow.x).toBe(10);
    expect(Math.abs(arrow.points.at(-1)[0] - 120)).toBeLessThanOrEqual(1);
    expect(arrow.roundness).toBeNull();
  });

  it("sizes a titled frame around its children and puts them in it", () => {
    const { added } = addElements(
      [],
      [
        box("a", 0, 0, "kubelet"),
        box("b", 200, 0, "kube-proxy"),
        { id: "node1", type: "frame", label: "Worker node 1", children: ["a", "b"] },
      ],
      { placement: "exact" },
    );
    const frame = added.find((element) => element.id === "node1");
    expect(frame.name).toBe("Worker node 1");
    expect(frame.x).toBeLessThan(0);
    expect(frame.x + frame.width).toBeGreaterThan(300);
    for (const id of ["a", "b"]) {
      expect(added.find((element) => element.id === id).frameId).toBe("node1");
    }
    expect(summarizeElements(added).find((element) => element.id === "a").frameId).toBe("node1");
  });

  it("asks for positions except on frames sized by their children", () => {
    expect(() => addElements([], [{ id: "x", type: "rectangle", width: 10, height: 10 }])).toThrow(
      /Element "x" needs x and y/,
    );
    // one without an id is named by its place in the list, not by an id made up for it
    expect(() =>
      addElements([], [box("a", 0, 0), { type: "frame", label: "Slide", width: 10, height: 10 }]),
    ).toThrow(/Element 2 \(frame\) needs x and y/);
    expect(() => addElements([], [{ id: "f", type: "frame", children: ["missing"] }])).toThrow(
      /neither in this call nor in the drawing/,
    );
  });

  it("lays out diagram groups as frames, with dashed and two-way edges", () => {
    const specs = layoutDiagram({
      direction: "TB",
      nodes: [
        { id: "api", label: "API server" },
        { id: "etcd", label: "etcd", shape: "ellipse" },
        { id: "kubelet", label: "kubelet" },
        { id: "pod", label: "Pod" },
      ],
      edges: [
        { from: "api", to: "etcd", twoWay: true },
        { from: "kubelet", to: "api", style: "dashed", label: "watches" },
        { from: "kubelet", to: "pod" },
      ],
      groups: [
        { id: "control", label: "Control plane", nodes: ["api", "etcd"] },
        { id: "worker", label: "Worker node", nodes: ["kubelet", "pod"] },
      ],
    });
    const { added } = addElements([], specs);
    const frames = added.filter((element) => element.type === "frame");
    expect(frames.map((frame) => frame.name).sort()).toEqual(["Control plane", "Worker node"]);
    const inFrame = (id) => added.find((element) => element.id === id).frameId;
    expect(inFrame("api")).toBe("control");
    expect(inFrame("pod")).toBe("worker");
    // the two frames don't overlap
    const [f1, f2] = frames;
    const apart =
      f1.x + f1.width <= f2.x ||
      f2.x + f2.width <= f1.x ||
      f1.y + f1.height <= f2.y ||
      f2.y + f2.height <= f1.y;
    expect(apart).toBe(true);
    const arrow = (prefix) => added.find((element) => element.id.startsWith(prefix));
    expect(arrow("api-to-etcd").startArrowhead).toBe("arrow");
    expect(arrow("kubelet-to-api").strokeStyle).toBe("dashed");
  });

  it("rejects groups with unknown or shared nodes", () => {
    const nodes = [{ id: "a" }, { id: "b" }];
    expect(() => layoutDiagram({ nodes, groups: [{ id: "g", nodes: ["z"] }] })).toThrow(/unknown/);
    expect(() =>
      layoutDiagram({
        nodes,
        groups: [
          { id: "g1", nodes: ["a"] },
          { id: "g2", nodes: ["a"] },
        ],
      }),
    ).toThrow(/more than one group/);
  });
});

describe("updating style", () => {
  it("restyles a shape's label and arrowheads", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "Server"),
        box("b", 300, 0, "Client"),
        { id: "ab", type: "arrow", x: 0, y: 0, from: "a", to: "b" },
      ],
      { placement: "exact" },
    );
    const after = updateElements(elements, [
      { id: "a", fontFamily: "code" },
      { id: "ab", startArrowhead: "dot", endArrowhead: "none" },
    ]);
    const label = after.find((element) => element.containerId === "a");
    expect(label.fontFamily).toBe(8);
    expect(after.find((element) => element.id === "a").fontFamily).toBeUndefined();
    const arrow = after.find((element) => element.id === "ab");
    expect(arrow.startArrowhead).toBe("dot");
    expect(arrow.endArrowhead).toBeNull();
  });
});

describe("moving and redrawing", () => {
  const scene = () =>
    addElements(
      [],
      [
        box("a", 0, 0, "kubelet"),
        box("b", 200, 0, "Pod"),
        { id: "node", type: "frame", label: "Worker", children: ["a", "b"] },
        box("api", 0, 300, "API"),
        { id: "watch", type: "arrow", x: 0, y: 0, from: "a", to: "api" },
      ],
      { placement: "exact" },
    ).elements;
  const get = (elements, id) => elements.find((element) => element.id === id);

  it("moves a frame with everything in it, and the attached end of arrows", () => {
    const before = scene();
    const after = updateElements(before, [{ id: "node", x: get(before, "node").x + 500 }]);
    for (const id of ["a", "b"]) expect(get(after, id).x).toBe(get(before, id).x + 500);
    const label = after.find((element) => element.containerId === "a");
    expect(label.x).toBe(before.find((element) => element.containerId === "a").x + 500);
    expect(get(after, "api").x).toBe(get(before, "api").x);
    // the arrow's start followed kubelet; its end stayed on the API box
    const arrowBefore = get(before, "watch");
    const arrowAfter = get(after, "watch");
    expect(arrowAfter.x).toBe(arrowBefore.x + 500);
    const endAbs = (arrow) => arrow.x + arrow.points.at(-1)[0];
    expect(endAbs(arrowAfter)).toBeCloseTo(endAbs(arrowBefore), 5);
  });

  it("straightens a bent arrow when only one end moves", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 300, 200, "B"),
        {
          id: "ab",
          type: "arrow",
          x: 0,
          y: 0,
          from: "a",
          to: "b",
          points: [
            [0, 0],
            [150, 0],
            [150, 200],
            [300, 200],
          ],
        },
      ],
      { placement: "exact" },
    );
    expect(get(elements, "ab").points.length).toBeGreaterThan(2);
    const after = updateElements(elements, [{ id: "b", x: 600 }]);
    const arrow = get(after, "ab");
    expect(arrow.points).toHaveLength(2);
    // still starts at A and now ends 300 further right
    expect(arrow.x).toBe(get(elements, "ab").x);
    const endAbs = (el) => el.x + el.points.at(-1)[0];
    expect(endAbs(arrow)).toBeCloseTo(endAbs(get(elements, "ab")) + 300, 5);
  });

  it("moves a whole arrow when both of its ends moved together", () => {
    const before = scene();
    const after = updateElements(before, [
      { id: "node", x: get(before, "node").x + 40 },
      { id: "api", x: get(before, "api").x + 40 },
    ]);
    expect(get(after, "watch").x).toBe(get(before, "watch").x + 40);
    expect(get(after, "watch").points).toEqual(get(before, "watch").points);
  });

  it("lets a deleted element's id be drawn again", () => {
    const deleted = deleteElements(scene(), ["b"]);
    const { elements } = addElements(deleted, [box("b", 600, 0, "New pod")], {
      placement: "exact",
    });
    const matches = elements.filter((element) => element.id === "b");
    expect(matches).toHaveLength(1);
    expect(matches[0].isDeleted).toBe(false);
    expect(() => addElements(elements, [box("b", 0, 0)])).toThrow(/already exists/);
  });
});

describe("renaming frames", () => {
  it("renames a frame through its label, alongside other changes", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "kubelet"),
        { id: "node", type: "frame", label: "Worker 1", children: ["a"] },
      ],
      { placement: "exact" },
    );
    const before = elements.find((element) => element.id === "node");
    const after = updateElements(elements, [
      { id: "node", label: "Worker node 1", x: before.x + 10 },
    ]);
    const frame = after.find((element) => element.id === "node");
    expect(frame.name).toBe("Worker node 1");
    expect(frame.x).toBe(before.x + 10);
  });
});

describe("text in frames", () => {
  it("keeps text and labels in their frame when their text or size changes", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "kubelet"),
        { id: "t", type: "text", x: 0, y: 100, text: "Note" },
        { id: "node", type: "frame", label: "Worker 1", children: ["a", "t"] },
      ],
    );
    const after = updateElements(elements, [
      { id: "a", label: "kube-proxy", width: 140 },
      { id: "t", text: "A longer note" },
    ]);
    expect(after.filter((element) => element.frameId === "node")).toHaveLength(3);
  });

  it("stretches a line's points when it is given a new size", () => {
    const { elements } = addElements(
      [],
      [
        {
          id: "l",
          type: "line",
          x: 0,
          y: 0,
          points: [
            [0, 0],
            [300, 0],
            [600, 0],
          ],
        },
        {
          id: "d",
          type: "line",
          x: 0,
          y: 100,
          points: [
            [0, 0],
            [100, 50],
          ],
        },
      ],
    );
    const after = updateElements(elements, [
      { id: "l", width: 900 },
      { id: "d", width: 200, height: 25 },
    ]);
    const find = (id) => after.find((element) => element.id === id);
    expect(find("l").points).toEqual([
      [0, 0],
      [450, 0],
      [900, 0],
    ]);
    expect(find("l").width).toBe(900);
    expect(find("d").points).toEqual([
      [0, 0],
      [200, 25],
    ]);
    // a flat line given a height: its far end moves
    const lifted = updateElements(elements, [{ id: "l", height: 40 }]);
    expect(lifted.find((element) => element.id === "l").points.at(-1)).toEqual([600, 40]);
  });

  it("grows a box and its frame to hold longer words", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "Think"),
        { id: "t", type: "text", x: 0, y: 100, text: "Note" },
        { id: "s", type: "frame", label: "Slide", children: ["a", "t"] },
      ],
    );
    const find = (list, id) => list.find((element) => element.id === id);
    const inside = (list, id) => {
      const frame = find(list, "s");
      const it = find(list, id);
      return (
        it.x >= frame.x &&
        it.y >= frame.y &&
        it.x + it.width <= frame.x + frame.width &&
        it.y + it.height <= frame.y + frame.height
      );
    };
    const after = updateElements(elements, [
      { id: "a", label: "Think:\nsort\nthe\ncauses,\nthen\npick\none\nmove" },
      { id: "t", text: "A note that is a great deal longer than the slide it was written on" },
    ]);
    const label = after.find((element) => element.containerId === "a");
    // the words are inside the box, which got taller for them, and still in its middle
    expect(find(after, "a").height).toBeGreaterThan(60);
    expect(label.height).toBeLessThanOrEqual(find(after, "a").height);
    expect(label.y + label.height / 2).toBeCloseTo(
      find(after, "a").y + find(after, "a").height / 2,
    );
    // and the slide holds both
    expect(find(after, "s").width).toBeGreaterThan(find(elements, "s").width);
    expect(inside(after, "a")).toBe(true);
    expect(inside(after, "t")).toBe(true);
  });

  it("lists in the outline the shapes whose label doesn't fit", () => {
    const { elements } = addElements([], [box("a", 0, 0, "Fits"), box("b", 300, 0, "Also fits")]);
    // said outright when nothing sticks out, so that no picture is needed to be sure
    expect(outlineDrawing(elements).overflow).toEqual([]);
    // a label left taller than its box, as by a resize by hand
    const squeezed = elements.map((element) =>
      element.containerId === "b" ? { ...element, height: 90 } : element,
    );
    expect(outlineDrawing(squeezed).overflow).toEqual(["b"]);
    // which rewording or resizing the box puts right
    const fixed = updateElements(squeezed, [{ id: "b", label: "Fits again" }]);
    expect(outlineDrawing(fixed).overflow).toEqual([]);
    // a label that fits but was left off the middle, so that its last line hangs out
    const slipped = elements.map((element) =>
      element.containerId === "a" ? { ...element, y: element.y + 30 } : element,
    );
    expect(outlineDrawing(slipped).overflow).toEqual(["a"]);
  });

  it("names in the outline the slides that lie over each other", () => {
    const slide = (id, x) => [
      { id: `${id}-box`, type: "rectangle", x, y: 0, width: 200, height: 100 },
      { id, type: "frame", label: id, children: [`${id}-box`] },
    ];
    const { elements } = addElements(
      [],
      [...slide("one", 0), ...slide("two", 600), ...slide("three", 1200)],
    );
    expect(outlineDrawing(elements).overlaps).toEqual([]);
    const wider = updateElements(elements, [{ id: "one-box", width: 900 }]);
    expect(outlineDrawing(wider).overlaps).toEqual([["one", "two"]]);
  });

  it("takes a caption lying on a slide along when the slides are arranged", () => {
    const slide = (id, x) => [
      { id: `${id}-box`, type: "rectangle", x, y: 0, width: 200, height: 100 },
      { id, type: "frame", label: id, children: [`${id}-box`] },
    ];
    const { elements } = addElements(
      [],
      [
        ...slide("one", 0),
        ...slide("two", 1000),
        // on slide two, but in no frame; and one well away from any slide
        { id: "caption", type: "text", x: 1020, y: 40, text: "Loose" },
        { id: "far", type: "text", x: 5000, y: 5000, text: "Far" },
      ],
    );
    const find = (list, id) => list.find((element) => element.id === id);
    const before = { two: find(elements, "two"), caption: find(elements, "caption") };
    const { elements: after } = arrangeSlides(elements, { order: ["two", "one"] });
    const dx = find(after, "two").x - before.two.x;
    expect(dx).not.toBe(0);
    expect(find(after, "caption").x - before.caption.x).toBeCloseTo(dx);
    expect(find(after, "far")).toMatchObject({ x: 5000, y: 5000 });
    // and the outline names what is in no frame, so it can be found and framed
    expect(outlineDrawing(after).unframed.ids).toEqual(["caption", "far"]);
  });

  it("says in a read that a frame is skipped and which section it is in", () => {
    const { elements } = addElements(
      [],
      [box("a", 0, 0), { id: "s", type: "frame", label: "Slide", children: ["a"] }],
    );
    const { elements: after } = updateSlides(elements, {
      slides: [{ id: "s", skip: true, section: "Reference" }],
    });
    expect(summarizeElements(after).find((element) => element.id === "s")).toMatchObject({
      skipped: true,
      section: "Reference",
    });
    expect(summarizeElements(elements).find((element) => element.id === "s")).not.toHaveProperty(
      "skipped",
    );
  });

  it("says which slides a slide lies over", () => {
    const slide = (id, x) => [
      { id: `${id}-box`, type: "rectangle", x, y: 0, width: 200, height: 100 },
      { id, type: "frame", label: id, children: [`${id}-box`] },
    ];
    const { elements } = addElements([], [...slide("one", 0), ...slide("two", 600)]);
    expect(overlappedSlides(elements, ["one"])).toEqual([]);
    const wider = updateElements(elements, [{ id: "one-box", width: 900 }]);
    expect(overlappedSlides(wider, ["one"])).toEqual(["two"]);
  });
});

describe("frames as slides", () => {
  const get = (elements, id) => elements.find((element) => element.id === id);
  const labelOf = (elements, id) => elements.find((element) => element.containerId === id);
  const arrow = (id, from, to) => ({ id, type: "arrow", x: 0, y: 0, from, to });
  const drawing = () =>
    addElements(
      [],
      [box("a", 0, 0, "One"), box("b", 300, 0, "Two"), box("c", 900, 0), arrow("ab", "a", "b")],
    ).elements;
  const framed = () =>
    addElements(drawing(), [{ id: "s", type: "frame", label: "Slide", children: ["a", "b"] }])
      .elements;

  it("frames what is already drawn, with its labels and the arrows between", () => {
    const before = drawing();
    const { elements, added } = addElements(before, [
      { id: "s", type: "frame", label: "Slide", children: ["a", "b"] },
    ]);
    expect(added.map((element) => element.id)).toEqual(["s"]);
    for (const id of ["a", "b", "ab"]) expect(get(elements, id).frameId).toBe("s");
    expect(labelOf(elements, "a").frameId).toBe("s");
    expect(get(elements, "c").frameId).toBeNull();
    expect(get(elements, "a").x).toBe(get(before, "a").x);
    expect(get(elements, "s")).toMatchObject({ name: "Slide", x: -28, y: -28, height: 116 });
    expect(get(elements, "s").width).toBe(456);
  });

  it("takes lines as children and covers them", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0),
        { id: "l", type: "line", x: 0, y: 200, width: 400, height: 0 },
        { id: "s", type: "frame", children: ["a", "l"] },
      ],
    );
    expect(get(elements, "l").frameId).toBe("s");
    // The line is 400 wide and the frame leaves 28 on each side: 456. But a line is measured
    // as it is drawn, with the hand-drawn wobble its random seed gives it, so its width comes
    // out a pixel or two either way (455.5 to 459.3 over 400 runs). Without the line the frame
    // would be 156.
    expect(get(elements, "s").width).toBeGreaterThan(450);
    expect(get(elements, "s").width).toBeLessThan(462);
  });

  it("keeps a larger size it is given, and an empty frame's position", () => {
    const size = { x: -100, y: -100, width: 960, height: 540 };
    const { elements } = addElements(drawing(), [
      { id: "s", type: "frame", children: ["a", "b"], ...size },
    ]);
    expect(get(elements, "s")).toMatchObject(size);
    const empty = addElements([], [{ id: "e", type: "frame", x: 5, y: 6 }]).elements;
    expect(get(empty, "e")).toMatchObject({ x: 5, y: 6, width: 960, height: 540 });
  });

  it("puts a new element in an existing frame, which grows to hold it", () => {
    const { elements } = addElements(framed(), [{ ...box("d", 0, 300, "New"), frameId: "s" }]);
    expect(get(elements, "d")).toMatchObject({ frameId: "s", x: 0, y: 300 });
    expect(labelOf(elements, "d").frameId).toBe("s");
    expect(get(elements, "s")).toMatchObject({ x: -28, y: -28, height: 416 });
  });

  it("moves elements in and out of a frame, and arrows with them", () => {
    const out = updateElements(framed(), [{ id: "b", frameId: "none" }]);
    expect(get(out, "b").frameId).toBeNull();
    expect(labelOf(out, "b").frameId).toBeNull();
    expect(get(out, "ab").frameId).toBeNull();
    expect(get(out, "a").frameId).toBe("s");
    const back = updateElements(out, [{ id: "b", frameId: "s" }]);
    expect(get(back, "ab").frameId).toBe("s");
  });

  it("refuses frames in frames and things that aren't frames", () => {
    const scene = framed();
    expect(() => addElements(scene, [{ type: "frame", children: ["s"] }])).toThrow(/inside/);
    expect(() => addElements(scene, [{ ...box("d", 0, 0), frameId: "a" }])).toThrow(/not a frame/);
    expect(() => updateElements(scene, [{ id: "c", frameId: "a" }])).toThrow(/not a frame/);
  });

  it("deletes a frame as a slide: what is in it goes too", () => {
    const elements = deleteElements(framed(), ["s"]);
    expect(get(elements, "s").isDeleted).toBe(true);
    expect(get(elements, "a").isDeleted).toBe(true);
    // what is outside it stays
    expect(get(elements, "c").isDeleted).toBe(false);
  });
});

describe("arrows attached at both ends", () => {
  it("need no position, and say so when one is missing", () => {
    const { added } = addElements(
      [],
      [box("a", 0, 0, "A"), box("b", 300, 0, "B"), { id: "ab", type: "arrow", from: "a", to: "b" }],
    );
    const arrow = added.find((e) => e.id === "ab");
    expect(arrow.startBinding.elementId).toBe("a");
    expect(arrow.x).toBeGreaterThan(100);
    expect(arrow.x + arrow.width).toBeLessThan(300);
    expect(() => addElements([], [box("a", 0, 0), { type: "arrow", from: "a" }])).toThrow(
      /both from and to/,
    );
  });
});

describe("a diagram as a slide", () => {
  const flow = {
    title: "How a ticket is handled",
    direction: "TB",
    nodes: [
      { id: "ticket", label: "Ticket", kind: "start", actor: "Customer" },
      { id: "work", label: "Agent investigates", actor: "Agent" },
      { id: "sure", label: "Sure?", kind: "decision", actor: "Agent" },
      { id: "run", label: "Saved run", kind: "data" },
    ],
    edges: [
      { from: "ticket", to: "work" },
      { from: "work", to: "sure" },
      { from: "sure", to: "run", label: "no" },
    ],
  };
  const byId = (elements) => new Map(elements.map((e) => [e.id, e]));

  it("draws it in one titled frame, with shapes by kind and a colour for each actor", () => {
    const { elements, frameId } = drawDiagram([], flow);
    expect(frameId).toBe("slide-1");
    const all = byId(elements);
    expect(all.get("slide-1")).toMatchObject({ type: "frame", name: "How a ticket is handled" });
    // everything is in the frame, under ids that can't clash with another slide's
    expect(elements.filter((e) => e.id !== "slide-1").every((e) => e.frameId === "slide-1")).toBe(
      true,
    );
    expect(all.get("slide-1:ticket").type).toBe("ellipse");
    expect(all.get("slide-1:sure").type).toBe("diamond");
    expect(all.get("slide-1:run").strokeStyle).toBe("dashed");
    expect(all.get("slide-1:work").backgroundColor).toBe(all.get("slide-1:sure").backgroundColor);
    expect(all.get("slide-1:work").backgroundColor).not.toBe(
      all.get("slide-1:ticket").backgroundColor,
    );
    // top to bottom, in one column
    expect(all.get("slide-1:work").y).toBeGreaterThan(all.get("slide-1:ticket").y);
    // a key says which colour is who, below the diagram
    const key = summarizeElements(elements).filter((e) => e.id.startsWith("slide-1:key-"));
    expect(key.map((e) => e.label)).toEqual(["Customer", "Agent"]);
    expect(key[0].y).toBeGreaterThan(all.get("slide-1:run").y);
    const arrow = all.get("slide-1:sure-to-run-2");
    expect(arrow.startBinding.elementId).toBe("slide-1:sure");
  });

  it("outlines the one highlighted box in red", () => {
    const nodes = [{ id: "a", highlight: true }, { id: "b" }];
    const all = byId(drawDiagram([], { title: "T", nodes }).elements);
    expect(all.get("slide-1:a")).toMatchObject({ strokeColor: "#e03131", strokeWidth: 4 });
    expect(all.get("slide-1:b").strokeColor).toBe("#1e1e1e");
  });

  it("draws a second slide beside the first, with the same node ids", () => {
    const first = drawDiagram([], flow).elements;
    const { elements, frameId } = drawDiagram(first, flow);
    expect(frameId).toBe("slide-2");
    const all = byId(elements);
    expect(all.get("slide-2").x).toBeGreaterThan(all.get("slide-1").x + all.get("slide-1").width);
  });

  it("keeps slides in the order they were drawn, whatever their heights", () => {
    const short = { title: "Short", nodes: [{ id: "a" }] };
    let elements = drawDiagram([], short).elements;
    elements = drawDiagram(elements, flow).elements;
    elements = drawDiagram(elements, short).elements;
    expect(outlineDrawing(elements).slides.map((slide) => slide.id)).toEqual([
      "slide-1",
      "slide-2",
      "slide-3",
    ]);
  });

  it("redraws only what it drew: a note added to the slide by hand stays", () => {
    const drawn = drawDiagram([], flow).elements;
    const frame = byId(drawn).get("slide-1");
    const withNote = addElements(
      drawn,
      [
        {
          id: "mine",
          type: "text",
          x: frame.x + 10,
          y: frame.y + frame.height + 40,
          text: "Ask Sam",
        },
        {
          id: "box",
          type: "rectangle",
          x: frame.x + 10,
          y: frame.y + frame.height + 90,
          label: "Mine",
        },
      ].map((spec) => ({ ...spec, frameId: "slide-1" })),
      { placement: "exact" },
    ).elements;
    const redraw = { replace: "slide-1", nodes: [{ id: "ticket", label: "Ticket" }] };
    const live = (elements) => byId(elements.filter((e) => !e.isDeleted));
    const after = live(drawDiagram(withNote, redraw).elements);
    expect(after.has("slide-1:work")).toBe(false);
    expect(after.get("mine")).toMatchObject({ text: "Ask Sam", frameId: "slide-1" });
    expect(after.get("box").frameId).toBe("slide-1");
    expect([...after.values()].filter((e) => e.containerId === "box")).toHaveLength(1);
    // the frame still holds it
    const redrawn = after.get("slide-1");
    expect(redrawn.y + redrawn.height).toBeGreaterThan(
      after.get("box").y + after.get("box").height,
    );
    // a slide drawn before its elements were marked: its own ids say what the tool drew
    const unmarked = withNote.map((e) => {
      if (!e.customData?.drawn) return e;
      return { ...e, customData: { ...e.customData, drawn: undefined } };
    });
    const legacy = live(drawDiagram(unmarked, redraw).elements);
    expect(legacy.has("mine")).toBe(true);
    expect([...legacy.keys()].filter((id) => id.startsWith("slide-1:"))).toEqual([
      "slide-1:ticket",
    ]);
    expect([...legacy.values()].filter((e) => e.frameId === "slide-1")).toHaveLength(
      [...after.values()].filter((e) => e.frameId === "slide-1").length,
    );
  });

  it("links a node to the node with its id on the slide it continues, and only then", () => {
    const one = drawDiagram([], flow).elements;
    const apart = drawDiagram(one, { ...flow, title: "Another" }).elements;
    expect(byId(apart).get("slide-2:ticket").customData).toEqual({ drawn: true });
    const two = drawDiagram(apart, { ...flow, title: "Next", continues: "slide-1" }).elements;
    const all = byId(two);
    expect(all.get("slide-1:ticket").customData.carry).toBeUndefined();
    expect(all.get("slide-3:ticket").customData.carry).toBe("slide-1:ticket");
    // a third stage follows the same thing on, and the read shows which are which
    const three = drawDiagram(two, { ...flow, title: "Last", continues: "slide-3" }).elements;
    expect(byId(three).get("slide-4:ticket").customData.carry).toBe("slide-1:ticket");
    const read = new Map(summarizeElements(three).map((element) => [element.id, element.sameAs]));
    expect(read.get("slide-3:ticket")).toBe("slide-1:ticket");
    expect(read.get("slide-4:ticket")).toBe("slide-1:ticket");
    expect(read.get("slide-2:ticket")).toBeUndefined();
    // redrawn without it, the slide is on its own again
    const again = drawDiagram(three, { replace: "slide-3", nodes: [{ id: "ticket" }] }).elements;
    expect(byId(again).get("slide-3:ticket").customData).toEqual({ drawn: true });
    expect(() => drawDiagram(one, { ...flow, title: "x", continues: "nope" })).toThrow(
      /not a slide/,
    );
    expect(() => drawDiagram(one, { ...flow, replace: "slide-1", continues: "slide-1" })).toThrow(
      /continue itself/,
    );
  });

  it("never links two tables", () => {
    const table = { title: "T", columns: ["a", "b"], rows: [["1", "2"]] };
    const two = drawTable(drawTable([], table).elements, table).elements;
    expect(two.filter((element) => element.customData?.carry)).toEqual([]);
  });

  it("redraws a slide in place, keeping the frame and dropping what was in it", () => {
    const first = drawDiagram([], flow).elements;
    const frame = byId(first).get("slide-1");
    const { elements, frameId, added } = drawDiagram(first, {
      replace: "slide-1",
      nodes: [
        { id: "ticket", label: "Ticket" },
        { id: "done", label: "Done" },
      ],
      edges: [{ from: "ticket", to: "done" }],
    });
    expect(frameId).toBe("slide-1");
    const live = elements.filter((e) => !e.isDeleted);
    const all = byId(live);
    expect(all.get("slide-1")).toMatchObject({ x: frame.x, y: frame.y, name: frame.name });
    expect(all.get("slide-1").height).toBeLessThan(frame.height);
    expect(all.has("slide-1:work")).toBe(false);
    expect(all.get("slide-1:ticket")).toMatchObject({ type: "rectangle", frameId: "slide-1" });
    // the same element changing, never an older copy of it
    expect(all.get("slide-1:ticket").version).toBeGreaterThan(
      byId(first).get("slide-1:ticket").version,
    );
    expect(added.every((e) => e.frameId === "slide-1")).toBe(true);
    expect(summarizeElements(elements).filter((e) => e.frameId === "slide-1")).toHaveLength(3);
    expect(() => drawDiagram(first, { replace: "slide-1:work", nodes: flow.nodes })).toThrow(
      /not a slide/,
    );
  });

  it("draws groups on a slide as dashed boxes, since a frame can't hold frames", () => {
    const { elements } = drawDiagram([], {
      title: "Cluster",
      nodes: [{ id: "api" }, { id: "db" }],
      edges: [{ from: "api", to: "db" }],
      groups: [{ id: "plane", label: "Control plane", nodes: ["api"] }],
    });
    const all = byId(elements);
    expect(elements.filter((e) => e.type === "frame")).toHaveLength(1);
    expect(all.get("slide-1:plane")).toMatchObject({ type: "rectangle", strokeStyle: "dashed" });
    expect(all.get("slide-1:plane-name").text).toBe("Control plane");
  });

  it("stays unframed without a title, as before", () => {
    const { elements, frameId } = drawDiagram([], { nodes: [{ id: "a" }, { id: "b" }] });
    expect(frameId).toBeUndefined();
    expect(elements.some((e) => e.type === "frame")).toBe(false);
    expect(elements.some((e) => e.id === "a")).toBe(true);
  });
});

describe("outlineDrawing", () => {
  it("lists the slides with how much each holds, and what is outside them", () => {
    const slide = drawDiagram([], {
      title: "Flow",
      nodes: [{ id: "a", label: "Read the file" }, { id: "b" }],
      edges: [{ from: "a", to: "b" }],
    }).elements;
    const { elements } = addElements(slide, [box("loose", 0, 0, "Outside")]);
    const outline = outlineDrawing(elements);
    expect(outline.slides).toHaveLength(1);
    expect(outline.slides[0]).toMatchObject({
      id: "slide-1",
      title: "Flow",
      boxes: 2,
      arrows: 1,
      words: 4,
    });
    expect(outline.unframed).toEqual({ boxes: 1, arrows: 0, words: 1, ids: ["loose"] });
  });
});

describe("notes beside nodes", () => {
  const nodes = [
    { id: "a", label: "Help article", note: "12-hour preview, not logged" },
    { id: "b", label: "Report" },
  ];
  const edges = [{ from: "a", to: "b" }];
  const byId = (elements) => new Map(elements.map((e) => [e.id, e]));

  it("go to the right of a node when the flow runs down, keeping the column straight", () => {
    const all = byId(drawDiagram([], { title: "T", direction: "TB", nodes, edges }).elements);
    const [a, b, note] = ["a", "b", "a-note"].map((id) => all.get(`slide-1:${id}`));
    expect(note.text).toBe("12-hour preview,\nnot logged");
    expect(note.x).toBeGreaterThan(a.x + a.width);
    expect(note.y).toBeLessThan(a.y + a.height);
    expect(a.x + a.width / 2).toBeCloseTo(b.x + b.width / 2);
    expect(note.frameId).toBe("slide-1");
  });

  it("go below a node when the flow runs across", () => {
    const all = byId(drawDiagram([], { title: "T", direction: "LR", nodes, edges }).elements);
    const [a, b, note] = ["a", "b", "a-note"].map((id) => all.get(`slide-1:${id}`));
    expect(note.y).toBeGreaterThan(a.y + a.height);
    expect(a.y + a.height / 2).toBeCloseTo(b.y + b.height / 2);
  });
});

describe("a table as a slide", () => {
  const table = {
    title: "What each check found",
    columns: ["Check", "Found"],
    rows: [
      ["Account access", "Not a member"],
      ["Album history", ""],
    ],
  };

  it("lays cells out in rows and columns under a coloured header", () => {
    const { elements, frameId } = drawTable([], table);
    expect(frameId).toBe("slide-1");
    const cells = new Map(summarizeElements(elements).map((e) => [e.id, e]));
    expect(cells.get("slide-1")).toMatchObject({ type: "frame", label: "What each check found" });
    expect(cells.get("slide-1:h2")).toMatchObject({ label: "Found", backgroundColor: "#a5d8ff" });
    const [check, found, history] = ["r1c1", "r1c2", "r2c1"].map((id) =>
      cells.get(`slide-1:${id}`),
    );
    expect(found).toMatchObject({ label: "Not a member", y: check.y });
    expect(found.x).toBeGreaterThan(check.x + check.width);
    expect(history).toMatchObject({ x: check.x, width: check.width });
    expect(history.y).toBeGreaterThan(check.y + check.height);
    expect(history.backgroundColor).toBeUndefined();
    // an empty cell is left out
    expect(cells.has("slide-1:r2c2")).toBe(false);
  });
});

describe("retexting", () => {
  it("takes label for a text element's text", () => {
    const { elements } = addElements([], [{ id: "t", type: "text", x: 0, y: 0, text: "Old" }]);
    const after = updateElements(elements, [{ id: "t", label: "New" }]);
    expect(after.find((e) => e.id === "t").text).toBe("New");
  });
});

describe("arrangeSlides", () => {
  const slide = (title, nodes) => ({ title, nodes: nodes.map((id) => ({ id })) });
  const deck = () => {
    let elements = drawDiagram([], slide("One", ["a"])).elements;
    elements = drawDiagram(elements, { ...slide("Two", ["a", "b"]), direction: "TB" }).elements;
    elements = drawDiagram(elements, slide("Three", ["a"])).elements;
    return drawDiagram(elements, slide("Four", ["a"])).elements;
  };
  const frames = (elements) =>
    new Map(elements.filter((e) => e.type === "frame").map((f) => [f.id, f]));

  it("after a change to the deck's order, lays out again a deck that was laid out", () => {
    const sectioned = updateSlides(deck(), {
      sections: [
        { title: "Start", slides: ["slide-1", "slide-2"] },
        { title: "End", slides: ["slide-3", "slide-4"] },
      ],
    }).elements;
    const toEnd = (elements) =>
      updateSlides(elements, { slides: [{ id: "slide-1", after: "slide-4", section: "End" }] })
        .elements;
    // set out by hand: the change is kept and nothing moves
    const byHand = toEnd(sectioned);
    expect(keepArranged(sectioned, byHand)).toBe(byHand);
    // laid out: the moved slide joins its new section's row
    const laidOut = arrangeSlides(sectioned).elements;
    const after = frames(keepArranged(laidOut, toEnd(laidOut)));
    expect(frames(laidOut).get("slide-1").y).not.toBe(frames(laidOut).get("slide-4").y);
    expect(after.get("slide-1").y).toBe(after.get("slide-4").y);
    expect(after.get("slide-1").x).toBeGreaterThan(after.get("slide-4").x);
    expect(keepArranged(laidOut, laidOut)).toBe(laidOut);
  });

  it("lays slides out in rows in the given order, and presents them in it", () => {
    const before = deck();
    const node = before.find((e) => e.id === "slide-3:a");
    const was = frames(before).get("slide-3");
    const { elements, ids } = arrangeSlides(before, {
      order: ["slide-3", "slide-1"],
      perRow: 2,
      gap: 100,
    });
    // slides left out follow in the order they had
    expect(ids).toEqual(["slide-3", "slide-1", "slide-2", "slide-4"]);
    expect(outlineDrawing(elements).slides.map((s) => s.id)).toEqual(ids);
    const at = frames(elements);
    const [third, first, second, fourth] = ids.map((id) => at.get(id));
    expect(first).toMatchObject({ x: third.x + third.width + 100, y: third.y });
    // the next row starts under the taller of the two, at the left edge
    expect(second).toMatchObject({
      x: third.x,
      y: third.y + Math.max(third.height, first.height) + 100,
    });
    expect(fourth).toMatchObject({ x: second.x + second.width + 100, y: second.y });
    // what is in a slide moves with it
    const moved = elements.find((e) => e.id === "slide-3:a");
    expect(moved.x - node.x).toBeCloseTo(third.x - was.x);
    expect(moved.y - node.y).toBeCloseTo(third.y - was.y);
  });

  it("takes rows of different lengths", () => {
    const { elements, ids } = arrangeSlides(deck(), {
      rows: [["slide-4", "slide-3", "slide-2"]],
    });
    expect(ids).toEqual(["slide-4", "slide-3", "slide-2", "slide-1"]);
    const at = frames(elements);
    const [fourth, third, second, first] = ids.map((id) => at.get(id));
    expect(new Set([fourth.y, third.y, second.y]).size).toBe(1);
    expect(second.x).toBeGreaterThan(third.x + third.width);
    // the slide left out starts a row of its own
    expect(first.x).toBe(fourth.x);
    expect(first.y).toBeGreaterThan(second.y + second.height);
  });

  const brief = (elements) =>
    outlineDrawing(elements).slides.map(({ id, title, section, skipped }) => [
      id,
      title,
      section,
      skipped,
    ]);
  const labelsOf = (elements) =>
    elements
      .filter((e) => !e.isDeleted && e.customData?.sectionLabel)
      .map((e) => [e.text, e.x, e.y]);

  // the two calls an agent makes to group a deck: say what is in each section, then lay it out
  const group = (elements, sections) =>
    arrangeSlides(updateSlides(elements, { sections }).elements);

  it("lays each section out as a row under its name", () => {
    const before = deck();
    const top = Math.min(
      ...frames(before)
        .values()
        .map((f) => f.y),
    );
    const { elements, ids } = group(before, [
      { title: "Story", slides: ["slide-3", "slide-1"] },
      { title: "Reference", slides: ["slide-4"], skip: true },
    ]);
    // a section's slides come together in the order given, where its first slide was
    expect(ids).toEqual(["slide-2", "slide-3", "slide-1", "slide-4"]);
    expect(brief(elements)).toEqual([
      ["slide-2", "Two", undefined, undefined],
      ["slide-3", "Three", "Story", undefined],
      ["slide-1", "One", "Story", undefined],
      ["slide-4", "Four", "Reference", true],
    ]);
    const at = frames(elements);
    const [second, third, first, fourth] = ids.map((id) => at.get(id));
    expect(second.y).toBe(top);
    expect(first.y).toBe(third.y);
    expect(third.x).toBe(second.x);
    expect(third.y).toBeGreaterThan(second.y + second.height);
    expect(fourth.y).toBeGreaterThan(third.y + Math.max(third.height, first.height));
    // each name sits above its row, clear of the slides
    const labels = labelsOf(elements);
    expect(labels.map(([text]) => text)).toEqual(["Story", "Reference"]);
    expect(labels[0][1]).toBe(third.x);
    expect(labels[0][2]).toBeLessThan(third.y - 40);
    expect(labels[1][2]).toBeLessThan(fourth.y - 40);
    expect(outlineDrawing(elements).unframed.words).toBe(0);
    // arranged again with nothing said, the deck keeps its sections and nothing moves
    const again = arrangeSlides(elements);
    const places = (all) => [...frames(all).values()].map((f) => [f.id, f.x, f.y]);
    expect(places(again.elements)).toEqual(places(elements));
    expect(labelsOf(again.elements)).toEqual(labels);
    expect(brief(again.elements)).toEqual(brief(elements));
    // rows given by hand keep the sections too
    const byHand = arrangeSlides(elements, { rows: [["slide-3", "slide-1", "slide-4"]] });
    expect(brief(byHand.elements).map(([id, , section]) => [id, section])).toEqual([
      ["slide-3", "Story"],
      ["slide-1", "Story"],
      ["slide-4", "Reference"],
      ["slide-2", undefined],
    ]);
  });

  it("gives a section a title slide without moving the others, and takes it away", () => {
    const grouped = group(deck(), [{ title: "Story", slides: ["slide-2", "slide-1"] }]).elements;
    expect(labelsOf(grouped).map(([text]) => text)).toEqual(["Story"]);
    const places = (all) => new Map([...frames(all).values()].map((f) => [f.id, [f.x, f.y]]));
    const titled = updateSlides(grouped, { sections: [{ title: "Story", titleSlide: true }] });
    const [titleId] = outlineDrawing(titled.elements).slides.map((slide) => slide.id);
    expect(outlineDrawing(titled.elements).slides[0]).toMatchObject({
      title: "Story",
      section: "Story",
      titleSlide: true,
    });
    for (const [id, place] of places(grouped))
      expect(places(titled.elements).get(id)).toEqual(place);
    // the title slide names the row, so the label over it goes
    expect(labelsOf(titled.elements)).toEqual([]);
    expect(titled.elements.find((e) => e.frameId === titleId).text).toBe("Story");
    // asked for again, there is still one; laid out, it leads its row
    const twice = updateSlides(titled.elements, {
      sections: [{ title: "Story", titleSlide: true }],
    });
    expect(outlineDrawing(twice.elements).slides.filter((slide) => slide.titleSlide)).toHaveLength(
      1,
    );
    const laid = arrangeSlides(titled.elements);
    expect(laid.ids.slice(0, 3)).toEqual([titleId, "slide-2", "slide-1"]);
    const at = frames(laid.elements);
    expect(at.get(titleId).y).toBe(at.get("slide-2").y);
    expect(at.get("slide-2").x).toBeGreaterThan(at.get(titleId).x + at.get(titleId).width);
    expect(labelsOf(laid.elements)).toEqual([]);
    // the section's slides can change around its title slide
    const fewer = updateSlides(laid.elements, {
      sections: [{ title: "Story", slides: ["slide-1"] }],
    });
    expect(brief(fewer.elements).map(([id, , section]) => [id, section])).toEqual([
      [titleId, "Story"],
      ["slide-1", "Story"],
      ["slide-2", undefined],
      ["slide-3", undefined],
      ["slide-4", undefined],
    ]);
    // the title slide of a skipped section is skipped with it, whichever was said first
    const quiet = updateSlides(grouped, { sections: [{ title: "Story", skip: true }] }).elements;
    const later = updateSlides(quiet, { sections: [{ title: "Story", titleSlide: true }] });
    expect(outlineDrawing(later.elements).slides[0]).toMatchObject({
      titleSlide: true,
      skipped: true,
    });
    const gone = updateSlides(laid.elements, { sections: [{ title: "Story", titleSlide: false }] });
    expect(outlineDrawing(gone.elements).slides.map((slide) => slide.id)).toEqual([
      "slide-2",
      "slide-1",
      "slide-3",
      "slide-4",
    ]);
  });

  it("changes a slide's section, skipping and place in the order without moving it", () => {
    const before = group(deck(), [{ title: "Story", slides: ["slide-1", "slide-2"] }]).elements;
    const places = (elements) => [...frames(elements).values()].map((f) => [f.id, f.x, f.y]);
    const { elements } = updateSlides(before, {
      slides: [
        { id: "slide-3", section: "Story" },
        { id: "slide-4", skip: true },
        { id: "slide-2", section: null },
      ],
    });
    expect(places(elements)).toEqual(places(before));
    expect(brief(elements)).toEqual([
      ["slide-1", "One", "Story", undefined],
      ["slide-2", "Two", undefined, undefined],
      ["slide-3", "Three", "Story", undefined],
      ["slide-4", "Four", undefined, true],
    ]);
    // after another slide, it joins that slide's section; after nothing, it is first
    const moved = updateSlides(before, { slides: [{ id: "slide-4", after: "slide-1" }] });
    expect(places(moved.elements)).toEqual(places(before));
    expect(brief(moved.elements).map(([id, , section]) => [id, section])).toEqual([
      ["slide-1", "Story"],
      ["slide-4", "Story"],
      ["slide-2", "Story"],
      ["slide-3", undefined],
    ]);
    const first = updateSlides(before, { slides: [{ id: "slide-4", after: null, section: null }] });
    expect(outlineDrawing(first.elements).slides[0]).toMatchObject({ id: "slide-4" });
    // a whole section: skipped, renamed (its label with it), removed
    const skipped = updateSlides(before, { sections: [{ title: "Story", skip: true }] });
    expect(brief(skipped.elements).map(([, , , skip]) => skip)).toEqual([
      true,
      true,
      undefined,
      undefined,
    ]);
    const renamed = updateSlides(before, { sections: [{ title: "Story", rename: "The story" }] });
    expect(
      brief(renamed.elements)
        .slice(0, 2)
        .map(([, , section]) => section),
    ).toEqual(["The story", "The story"]);
    expect(labelsOf(renamed.elements).map(([text]) => text)).toEqual(["The story"]);
    const removed = updateSlides(before, { sections: [{ title: "Story", rename: null }] });
    expect(brief(removed.elements).every(([, , section]) => section === undefined)).toBe(true);
    expect(labelsOf(removed.elements)).toEqual([]);
    expect(() => updateSlides(before, { sections: [{ title: "Nope", skip: true }] })).toThrow(
      /no section called "Nope"/,
    );
    expect(() => updateSlides(before, { slides: [{ id: "nope" }] })).toThrow(/not a slide/);
  });

  it("refuses ids that aren't slides, and drawings without any", () => {
    expect(() => arrangeSlides(deck(), { order: ["slide-1:a"] })).toThrow(/not a slide/);
    expect(() => arrangeSlides(deck(), { order: ["slide-1", "slide-1"] })).toThrow(/twice/);
    expect(() => arrangeSlides([], {})).toThrow(/no slides/);
  });
});

describe("layoutDiagram: groups beside one another", () => {
  const nodes = [
    { id: "api", label: "API server" },
    { id: "sched", label: "Scheduler" },
    { id: "etcd", label: "etcd" },
    { id: "k1", label: "kubelet" },
    { id: "p1", label: "Pod A" },
    { id: "p1b", label: "Pod B" },
    { id: "k2", label: "kubelet" },
    { id: "p2", label: "Pod C" },
    { id: "k3", label: "kubelet", note: "the last worker" },
    { id: "p3", label: "Pod D" },
  ];
  const groups = [
    { id: "cp", label: "Control plane", nodes: ["api", "sched", "etcd"] },
    { id: "w1", label: "Worker node 1", nodes: ["k1", "p1", "p1b"] },
    { id: "w2", label: "Worker node 2", nodes: ["k2", "p2"] },
    { id: "w3", label: "Worker node 3", nodes: ["k3", "p3"] },
  ];
  const edges = [
    { from: "api", to: "etcd" },
    { from: "sched", to: "api" },
    { from: "api", to: "k1" },
    { from: "api", to: "k2" },
    { from: "api", to: "k3" },
    { from: "k1", to: "p1" },
    { from: "k1", to: "p1b" },
    { from: "k2", to: "p2" },
    { from: "k3", to: "p3" },
  ];
  // arrows that make dagre put the last worker first, to cross fewer of them
  const tangled = [
    ...edges.map((edge, index) => (index % 2 ? { ...edge, label: "watches for changes" } : edge)),
    { from: "p2", to: "api", label: "status" },
    { from: "p3", to: "etcd" },
  ];
  const boxesOf = (specs) =>
    new Map(
      specs
        .filter((spec) => ["rectangle", "ellipse", "diamond"].includes(spec.type) && spec.label)
        .map((spec) => [spec.id.replace(/^.*:/, ""), spec]),
    );
  // where a group starts across the flow: down the page when the flow runs sideways
  const startOf = (specs, group, direction) => {
    const key = direction === "LR" || direction === "RL" ? "y" : "x";
    const boxes = boxesOf(specs);
    return Math.min(...group.nodes.map((id) => boxes.get(id)[key]));
  };
  const overlapping = (specs) => {
    const boxes = [...boxesOf(specs).values()];
    return boxes.flatMap((a, index) =>
      boxes
        .slice(index + 1)
        .filter(
          (b) =>
            a.x < b.x + b.width &&
            b.x < a.x + a.width &&
            a.y < b.y + b.height &&
            b.y < a.y + a.height,
        )
        .map((b) => `${a.id} over ${b.id}`),
    );
  };

  cases(
    Object.entries({
      "as dagre has them already": { edges, nodes },
      "the arrows listed backwards": { edges: [...edges].reverse(), nodes },
      "the nodes listed backwards": { edges, nodes: [...nodes].reverse() },
      "arrows back to the control plane": { edges: tangled, nodes },
      "on a slide": { edges: tangled, nodes, slide: { id: "s1", title: "Cluster" } },
    }),
  )("the workers come one after another in the order given", (_, spec) => {
    for (const direction of ["LR", "RL", "TB", "BT"]) {
      const specs = layoutDiagram({ ...spec, groups, direction });
      const starts = groups.slice(1).map((group) => startOf(specs, group, direction));
      expect(starts, direction).toEqual([...starts].sort((a, b) => a - b));
      expect(overlapping(specs), direction).toEqual([]);
    }
  });

  it("leaves groups alone when a node that is in none of them stands between them", () => {
    const loose = [
      { id: "a1" },
      { id: "a2" },
      { id: "mid" },
      { id: "b1" },
      { id: "b2" },
      { id: "start" },
    ];
    const spec = {
      nodes: loose,
      edges: [
        { from: "start", to: "b1" },
        { from: "start", to: "mid" },
        { from: "start", to: "a1" },
        { from: "b1", to: "b2" },
        { from: "a1", to: "a2" },
      ],
      groups: [
        // B is named first, but the loose node stands between the two
        { id: "B", nodes: ["b1", "b2"] },
        { id: "A", nodes: ["a1", "a2"] },
      ],
    };
    const specs = layoutDiagram(spec);
    const boxes = boxesOf(specs);
    // as dagre placed them: A, the loose node, then B
    expect(boxes.get("a1").y).toBeLessThan(boxes.get("mid").y);
    expect(boxes.get("mid").y).toBeLessThan(boxes.get("b1").y);
    expect(overlapping(specs)).toEqual([]);
  });

  it("never puts one node over another, whatever the diagram", () => {
    // the same diagrams every run: a small generator with a fixed start
    let seed = 20261224;
    const random = (below) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % below;
    };
    for (let round = 0; round < 300; round += 1) {
      const count = 3 + random(10);
      const made = Array.from({ length: count }, (_, at) => ({
        id: `n${at}`,
        label: "word ".repeat(1 + random(4)).trim(),
        ...(random(5) === 0 && { note: "a note beside it" }),
        ...(random(6) === 0 && { shape: "diamond" }),
      }));
      const links = Array.from({ length: random(count * 2) }, () => ({
        from: `n${random(count)}`,
        to: `n${random(count)}`,
        ...(random(3) === 0 && { label: "does a thing" }),
      })).filter((edge) => edge.from !== edge.to);
      // each node in at most one group, some in none
      const sets = Array.from({ length: 1 + random(4) }, (_, at) => ({ id: `g${at}`, nodes: [] }));
      for (const node of made) {
        const pick = random(sets.length + 1);
        if (pick < sets.length) sets[pick].nodes.push(node.id);
      }
      const direction = ["LR", "RL", "TB", "BT"][random(4)];
      const spec = { nodes: made, edges: links, groups: sets, direction };
      const specs = layoutDiagram(spec);
      expect(overlapping(specs), JSON.stringify(spec)).toEqual([]);
    }
  });
});

describe("what a user can draw, an assistant can", () => {
  const place = { placement: "exact" };
  const isRightAngled = (arrow) =>
    arrow.points
      .slice(1)
      .every(([x, y], at) => x === arrow.points[at][0] || y === arrow.points[at][1]);

  it("draws a freehand stroke through its points", () => {
    const points = [
      [0, 0],
      [10, 6],
      [22, 4],
      [30, -8],
    ];
    const { added } = addElements(
      [],
      [{ type: "draw", x: 50, y: 80, points, strokeColor: "#e03131", strokeWidth: 2 }],
      place,
    );
    const [stroke] = added;
    expect(stroke).toMatchObject({
      type: "freedraw",
      x: 50,
      y: 80,
      points,
      width: 30,
      height: 14,
      strokeColor: "#e03131",
      simulatePressure: true,
      pressures: [],
    });
    expect(stroke).not.toHaveProperty("endArrowhead");
    expect(summarizeElements(added)[0]).toMatchObject({ type: "draw", points: 4 });
    expect(() => addElements([], [{ type: "draw", x: 0, y: 0 }], place)).toThrow(/needs `points`/);
  });

  cases([
    {
      name: "side by side",
      to: [300, 0],
      sides: [
        [1, 0.5001],
        [0, 0.5001],
      ],
      corners: 2,
    },
    {
      name: "side by side and lower",
      to: [300, 200],
      sides: [
        [1, 0.5001],
        [0, 0.5001],
      ],
      corners: 4,
    },
    {
      name: "one under the other",
      to: [0, 300],
      sides: [
        [0.5001, 1],
        [0.5001, 0],
      ],
      corners: 2,
    },
    {
      name: "under and across",
      to: [150, 300],
      sides: [
        [0.5001, 1],
        [0.5001, 0],
      ],
      corners: 4,
    },
    {
      name: "to the left",
      to: [-300, 40],
      sides: [
        [0, 0.5001],
        [1, 0.5001],
      ],
      corners: 4,
    },
    {
      name: "above",
      to: [20, -300],
      sides: [
        [0.5001, 0],
        [0.5001, 1],
      ],
      corners: 4,
    },
  ])("an elbow arrow between boxes $name runs at right angles", ({ to, sides, corners }) => {
    const { added } = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", to[0], to[1], "B"),
        { id: "ab", type: "arrow", from: "a", to: "b", elbowed: true },
      ],
      place,
    );
    const arrow = added.find((e) => e.id === "ab");
    expect(arrow).toMatchObject({ elbowed: true, roundness: null, fixedSegments: null });
    expect(arrow.points).toHaveLength(corners);
    expect(isRightAngled(arrow)).toBe(true);
    expect(arrow.startBinding).toMatchObject({ elementId: "a", fixedPoint: sides[0] });
    expect(arrow.endBinding).toMatchObject({ elementId: "b", fixedPoint: sides[1] });
    expect(summarizeElements(added).find((e) => e.id === "ab").elbowed).toBe(true);
  });

  it("an elbow arrow with a loose end, and no elbow for anything but an arrow", () => {
    const { added } = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        {
          id: "out",
          type: "arrow",
          from: "a",
          x: 300,
          y: 200,
          elbowed: true,
          points: [
            [0, 0],
            [100, 150],
          ],
        },
      ],
      place,
    );
    const arrow = added.find((e) => e.id === "out");
    expect(isRightAngled(arrow)).toBe(true);
    expect(arrow.endBinding).toBeNull();
    const [lx, ly] = arrow.points.at(-1);
    // (Excalidraw's conversion can shift a line by half a pixel)
    expect(Math.abs(arrow.x + lx - 400)).toBeLessThan(1);
    expect(arrow.y + ly).toBe(350);
    expect(() =>
      addElements([], [{ id: "l", type: "line", x: 0, y: 0, elbowed: true }], place),
    ).toThrow(/Only an arrow can be elbowed/);
  });

  it("keeps an elbow arrow at right angles when its box is moved or resized", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 300, 0, "B"),
        { id: "ab", type: "arrow", from: "a", to: "b", elbowed: true, label: "calls" },
      ],
      place,
    );
    const moved = updateElements(elements, [{ id: "b", x: 40, y: 400 }]);
    const arrow = moved.find((e) => e.id === "ab");
    expect(isRightAngled(arrow)).toBe(true);
    expect(arrow.startBinding.fixedPoint).toEqual([0.5001, 1]);
    expect(arrow.endBinding.fixedPoint).toEqual([0.5001, 0]);
    const [lx, ly] = arrow.points.at(-1);
    // it ends just above the box's top side, in its middle
    expect([arrow.x + lx, arrow.y + ly]).toEqual([90, 395]);
    // its label is on the arrow's middle
    const label = moved.find((e) => e.containerId === "ab");
    expect(label.y + label.height / 2).toBeCloseTo((65 + 395) / 2, 0);
    const wider = updateElements(moved, [{ id: "a", width: 400 }]);
    expect(isRightAngled(wider.find((e) => e.id === "ab"))).toBe(true);
  });

  it("adds an element rotated, sharp-cornered, locked and linked", () => {
    const { added } = addElements(
      [],
      [
        {
          id: "r",
          type: "rectangle",
          x: 0,
          y: 0,
          width: 80,
          height: 40,
          angle: 0.5,
          corners: "sharp",
          locked: true,
          link: "https://example.com/a",
        },
        { id: "d", type: "diamond", x: 200, y: 0, width: 80, height: 80, corners: "round" },
        { id: "plain", type: "rectangle", x: 400, y: 0, width: 80, height: 40 },
      ],
      place,
    );
    const by = (id) => added.find((e) => e.id === id);
    expect(by("r")).toMatchObject({
      angle: 0.5,
      roundness: null,
      locked: true,
      link: "https://example.com/a",
    });
    expect(by("d").roundness).toEqual({ type: 2 });
    expect(by("plain").roundness).toEqual({ type: 3 });
    expect(summarizeElements(added).find((e) => e.id === "r")).toMatchObject({
      angle: 0.5,
      locked: true,
      link: "https://example.com/a",
    });
  });

  it("locks, groups, links and re-corners what is there, labels along", () => {
    const { elements } = addElements([], [box("a", 0, 0, "A"), box("b", 300, 0, "B")], place);
    const changed = updateElements(elements, [
      { id: "a", locked: true, group: "pair", corners: "sharp", link: "https://example.com" },
      { id: "b", group: "pair" },
    ]);
    const a = changed.find((e) => e.id === "a");
    const label = changed.find((e) => e.containerId === "a");
    expect(a).toMatchObject({
      locked: true,
      groupIds: ["pair"],
      roundness: null,
      link: "https://example.com",
    });
    expect(label).toMatchObject({ locked: true, groupIds: ["pair"] });
    expect(changed.find((e) => e.id === "b").groupIds).toEqual(["pair"]);
    const undone = updateElements(changed, [
      { id: "a", locked: false, group: "none", corners: "round", link: "none" },
    ]);
    expect(undone.find((e) => e.id === "a")).toMatchObject({
      locked: false,
      groupIds: [],
      roundness: { type: 3 },
      link: null,
    });
    expect(() => updateElements(changed, [{ id: "a", link: "https://x.y", linkTo: "b" }])).toThrow(
      /one link/,
    );
    expect(() => updateElements(changed, [{ id: label.id, corners: "sharp" }])).toThrow(
      /only a rectangle or diamond/,
    );
  });

  describe("layer order", () => {
    const { elements } = addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 50, 20, "B"),
        box("c", 100, 40, "C"),
        { id: "s", type: "frame", x: 600, y: 0, width: 400, height: 300, label: "Slide" },
        { ...box("in1", 620, 40, "One"), frameId: "s" },
        { ...box("in2", 640, 60, "Two"), frameId: "s" },
      ],
      place,
    );
    // shapes only, in the order they are drawn
    const stack = (scene) => scene.filter((e) => e.type === "rectangle").map((e) => e.id);

    cases([
      { name: "a to the front", move: ["a", "front"], free: ["b", "c", "a"] },
      { name: "c to the back", move: ["c", "back"], free: ["c", "a", "b"] },
      { name: "a one step forward", move: ["a", "forward"], free: ["b", "a", "c"] },
      { name: "c one step backward", move: ["c", "backward"], free: ["a", "c", "b"] },
      { name: "c forward, already in front", move: ["c", "forward"], free: ["a", "b", "c"] },
      { name: "a backward, already at the back", move: ["a", "backward"], free: ["a", "b", "c"] },
    ])("$name", ({ move: [id, layer], free }) => {
      const moved = updateElements(elements, [{ id, layer }]);
      expect(stack(moved).filter((each) => !each.startsWith("in"))).toEqual(free);
      expect(moved).toHaveLength(elements.length);
    });

    it("moves a thing on a slide among that slide's things only", () => {
      const moved = updateElements(elements, [{ id: "in2", layer: "back" }]);
      expect(stack(moved)).toEqual(["a", "b", "c", "in2", "in1"]);
      const fronted = updateElements(elements, [{ id: "in1", layer: "front" }]);
      expect(stack(fronted)).toEqual(["a", "b", "c", "in2", "in1"]);
    });

    it("refuses a slide and a word that isn't a move", () => {
      expect(() => updateElements(elements, [{ id: "s", layer: "front" }])).toThrow(/is a slide/);
      expect(() => updateElements(elements, [{ id: "a", layer: "top" }])).toThrow(
        /isn't a layer move/,
      );
    });
  });
});

describe("cropping a picture", () => {
  // drawn at half its own size: 800 x 400 pixels shown as 400 x 200
  const picture = {
    id: "img",
    type: "image",
    x: 100,
    y: 50,
    width: 400,
    height: 200,
    fileId: "f1",
    crop: null,
    isDeleted: false,
  };
  const naturalSize = { width: 800, height: 400 };
  const crop = (elements, part, extra = {}) =>
    updateElements(elements, [{ id: "img", crop: part, naturalSize, ...extra }])[0];
  const box = ({ x, y, width, height }) => ({ x, y, width, height });

  cases([
    {
      name: "the left half",
      part: { x: 0, y: 0, width: 0.5, height: 1 },
      at: { x: 100, y: 50, width: 200, height: 200 },
      kept: { x: 0, y: 0, width: 400, height: 400 },
    },
    {
      name: "the bottom right quarter",
      part: { x: 0.5, y: 0.5, width: 0.5, height: 0.5 },
      at: { x: 300, y: 150, width: 200, height: 100 },
      kept: { x: 400, y: 200, width: 400, height: 200 },
    },
    {
      name: "a strip in the middle",
      part: { x: 0.25, y: 0.4, width: 0.5, height: 0.2 },
      at: { x: 200, y: 130, width: 200, height: 40 },
      kept: { x: 200, y: 160, width: 400, height: 80 },
    },
  ])("keeps $name where it was, at the same scale", ({ part, at, kept }) => {
    const after = crop([picture], part);
    expect(box(after)).toEqual(at);
    expect(after.crop).toEqual({ ...kept, naturalWidth: 800, naturalHeight: 400 });
    expect(summarizeElements([after])[0].crop).toEqual(part);
  });

  it("crops again from the whole picture, not from what is left, and needs no measuring", () => {
    const half = crop([picture], { x: 0.5, y: 0, width: 0.5, height: 1 });
    const again = updateElements(
      [half],
      [{ id: "img", crop: { x: 0, y: 0, width: 0.25, height: 1 } }],
    )[0];
    expect(box(again)).toEqual({ x: 100, y: 50, width: 100, height: 200 });
    expect(again.crop).toMatchObject({ x: 0, width: 200 });
  });

  it("shows the whole picture again, back where it was", () => {
    const part = crop([picture], { x: 0.5, y: 0.5, width: 0.25, height: 0.25 });
    const whole = updateElements([part], [{ id: "img", crop: "none" }])[0];
    expect(box(whole)).toEqual(box(picture));
    expect(whole.crop).toBeNull();
    expect(summarizeElements([whole])[0]).not.toHaveProperty("crop");
    // nothing to undo on a picture that isn't cropped, and a crop of everything is none
    expect(updateElements([picture], [{ id: "img", crop: "none" }])[0].crop).toBeNull();
    expect(crop([picture], { x: 0, y: 0, width: 1, height: 1 }).crop).toBeNull();
  });

  it("goes where it is told when a place comes with the crop", () => {
    const after = crop([picture], { x: 0.5, y: 0, width: 0.5, height: 1 }, { x: 0, y: 0 });
    expect(box(after)).toEqual({ x: 0, y: 0, width: 200, height: 200 });
  });

  it("keeps the scale of a picture the user resized", () => {
    const stretched = { ...picture, width: 800, height: 800 };
    const after = crop([stretched], { x: 0, y: 0.5, width: 1, height: 0.5 });
    expect(box(after)).toEqual({ x: 100, y: 450, width: 800, height: 400 });
  });

  cases([
    {
      name: "a part that runs off the picture",
      part: { x: 0.6, y: 0, width: 0.5, height: 1 },
      error: /runs off the picture/,
    },
    {
      name: "a part with no width",
      part: { x: 0, y: 0, width: 0, height: 1 },
      error: /more than 0/,
    },
    {
      name: "a part with a side missing",
      part: { x: 0, y: 0, width: 0.5 },
      error: /needs x, y, width and height/,
    },
  ])("refuses $name", ({ part, error }) => {
    expect(() => crop([picture], part)).toThrow(error);
  });

  it("refuses what isn't a picture, and a picture whose size couldn't be read", () => {
    const { elements } = addElements(
      [],
      [{ id: "img", type: "rectangle", x: 0, y: 0, width: 50, height: 50 }],
    );
    expect(() => crop(elements, { x: 0, y: 0, width: 0.5, height: 1 })).toThrow(
      /only an image can be cropped/,
    );
    expect(() =>
      updateElements(
        [picture],
        [{ id: "img", crop: { x: 0, y: 0, width: 0.5, height: 1 }, naturalSize: null }],
      ),
    ).toThrow(/couldn't be read/);
  });
});

describe("an elbow arrow after the user moves its shape", () => {
  const drawn = () =>
    addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 300, 0, "B"),
        { id: "ab", type: "arrow", from: "a", to: "b", elbowed: true, label: "calls" },
      ],
      { placement: "exact" },
    ).elements;
  // what a drag by hand leaves: the shape somewhere else, the arrow still on its old sides
  const dragged = (elements, id, x, y) =>
    elements.map((element) => (element.id === id ? { ...element, x, y } : element));
  const arrowOf = (elements) => elements.find((element) => element.id === "ab");

  it("is left alone while its sides still face each other", () => {
    const elements = dragged(drawn(), "b", 320, 30);
    expect(resideElbows(elements)).toBe(elements);
  });

  cases([
    {
      name: "below",
      to: [0, 400],
      sides: [
        [0.5001, 1],
        [0.5001, 0],
      ],
    },
    {
      name: "to the left",
      to: [-400, 0],
      sides: [
        [0, 0.5001],
        [1, 0.5001],
      ],
    },
    {
      name: "above",
      to: [40, -400],
      sides: [
        [0.5001, 0],
        [0.5001, 1],
      ],
    },
  ])("takes the facing sides when its shape is dragged $name", ({ to, sides }) => {
    const after = resideElbows(dragged(drawn(), "b", ...to));
    const arrow = arrowOf(after);
    expect(arrow.startBinding.fixedPoint).toEqual(sides[0]);
    expect(arrow.endBinding.fixedPoint).toEqual(sides[1]);
    expect(
      arrow.points
        .slice(1)
        .every(([x, y], at) => x === arrow.points[at][0] || y === arrow.points[at][1]),
    ).toBe(true);
    const label = after.find((element) => element.containerId === "ab");
    const middle = arrow.points[Math.floor((arrow.points.length - 1) / 2)];
    expect(Math.abs(label.x + label.width / 2 - (arrow.x + middle[0]))).toBeLessThan(
      Math.abs(arrow.width) + 1,
    );
    // done once: the next look changes nothing
    expect(resideElbows(after)).toBe(after);
  });

  it("leaves an arrow the user attached somewhere themselves, and one they drew", () => {
    const moved = dragged(drawn(), "b", 0, 400);
    const theirs = moved.map((element) =>
      element.id === "ab"
        ? { ...element, startBinding: { ...element.startBinding, fixedPoint: [0.2, 1] } }
        : element,
    );
    expect(resideElbows(theirs)).toBe(theirs);
    const byHand = moved.map((element) =>
      element.id === "ab" ? { ...element, customData: undefined } : element,
    );
    expect(resideElbows(byHand)).toBe(byHand);
  });

  it("leaves a deleted arrow and one whose shapes are gone", () => {
    const moved = dragged(drawn(), "b", 0, 400);
    const gone = moved.map((element) =>
      element.id === "ab" ? { ...element, isDeleted: true } : element,
    );
    expect(resideElbows(gone)).toBe(gone);
    const alone = moved.map((element) =>
      element.id === "a" || element.id === "b" ? { ...element, isDeleted: true } : element,
    );
    expect(resideElbows(alone)).toBe(alone);
  });
});

// Rules that hold for any drawing and any move, tried on generated ones (test/rules.js).
describe("what belongs together moves together", () => {
  const place = { placement: "exact" };
  const step = fc.integer({ min: -300, max: 300 });
  const shift = fc.record({ dx: step, dy: step });
  const arrowKind = fc.constantFrom("straight", "bent", "elbow");
  // two labelled boxes on a slide, an arrow between them with words on it, an arrow from the
  // first box to nowhere, and a note that has nothing to do with any of it
  const scene = (kind, at) =>
    addElements(
      [],
      [
        { id: "a", type: "rectangle", x: 0, y: 0, width: 160, height: 80, label: "A" },
        { id: "b", type: "rectangle", x: at.x, y: at.y, width: 140, height: 90, label: "B" },
        {
          id: "ab",
          type: "arrow",
          from: "a",
          to: "b",
          label: "go",
          ...(kind === "elbow" && { elbowed: true }),
          ...(kind === "bent" && {
            x: 0,
            y: 0,
            points: [
              [0, 0],
              [40, -60],
              [90, 30],
            ],
          }),
        },
        { id: "out", type: "arrow", from: "a", x: -200, y: 300, width: 50, height: 40 },
        { id: "note", type: "text", x: -900, y: -900, text: "aside" },
        { id: "slide", type: "frame", label: "Slide", children: ["a", "b", "ab", "out"] },
      ],
      place,
    ).elements;
  const farApart = fc.constantFrom(
    { x: 420, y: 10 },
    { x: 30, y: 400 },
    { x: -500, y: -40 },
    { x: 380, y: 360 },
  );
  const byId = (elements) => new Map(elements.map((element) => [element.id, element]));
  const labelOf = (elements, id) => elements.find((element) => element.containerId === id);
  const ends = (arrow) =>
    [arrow.points[0], arrow.points.at(-1)].map(([px, py]) => ({
      x: arrow.x + px,
      y: arrow.y + py,
    }));
  const minus = (p, q) => ({ x: p.x - q.x, y: p.y - q.y });
  const near = (p, q, by = 0.01) => Math.abs(p.x - q.x) <= by && Math.abs(p.y - q.y) <= by;
  // how far a point is outside a box (0 on or inside it)
  const outside = (point, box) =>
    Math.hypot(
      Math.max(box.x - point.x, 0, point.x - box.x - box.width),
      Math.max(box.y - point.y, 0, point.y - box.y - box.height),
    );
  const strictlyInside = (point, box) =>
    point.x > box.x + 0.01 &&
    point.x < box.x + box.width - 0.01 &&
    point.y > box.y + 0.01 &&
    point.y < box.y + box.height - 0.01;
  const spans = (arrow) => {
    const xs = arrow.points.map(([x]) => x);
    const ys = arrow.points.map(([, y]) => y);
    // (Excalidraw draws a new arrow half a pixel short at each end of the size it records)
    expect(Math.abs(arrow.width - (Math.max(...xs) - Math.min(...xs)))).toBeLessThanOrEqual(1.01);
    expect(Math.abs(arrow.height - (Math.max(...ys) - Math.min(...ys)))).toBeLessThanOrEqual(1.01);
  };
  const middle = (arrow) => {
    const half = (arrow.points.length - 1) / 2;
    const p = arrow.points[Math.floor(half)];
    const q = arrow.points[Math.ceil(half)];
    return { x: arrow.x + (p[0] + q[0]) / 2, y: arrow.y + (p[1] + q[1]) / 2 };
  };
  const centre = (box) => ({ x: box.x + box.width / 2, y: box.y + box.height / 2 });

  rule(
    "a moved box takes its label and its arrows' ends with it, and nothing else",
    [
      arrowKind,
      farApart,
      fc.constantFrom("a", "b", "both"),
      shift,
      shift,
      fc.constantFrom("xy", "x", "y"),
    ],
    (kind, at, which, first, second, axes) => {
      const before = scene(kind, at);
      const was = byId(before);
      const told = (id, { dx, dy }) => ({
        id,
        ...(axes !== "y" && { x: was.get(id).x + dx }),
        ...(axes !== "x" && { y: was.get(id).y + dy }),
      });
      const updates = [];
      if (which !== "b") updates.push(told("a", first));
      if (which !== "a") updates.push(told("b", which === "both" ? second : first));
      const after = updateElements(before, updates);
      const now = byId(after);
      expect(after).toHaveLength(before.length);
      const delta = (id) => minus(now.get(id), was.get(id));
      for (const update of updates) {
        expect(now.get(update.id).x).toBe(update.x ?? was.get(update.id).x);
        expect(now.get(update.id).y).toBe(update.y ?? was.get(update.id).y);
      }
      for (const id of ["a", "b"]) {
        // the words in a box stay where they were in it
        const label = labelOf(after, id);
        expect(near(minus(label, now.get(id)), minus(labelOf(before, id), was.get(id)))).toBe(true);
      }
      for (const [id, startId, endId] of [
        ["ab", "a", "b"],
        ["out", "a", null],
      ]) {
        const arrow = now.get(id);
        spans(arrow);
        const moved = [startId, endId].map((shape) => (shape ? delta(shape) : { x: 0, y: 0 }));
        if (arrow.elbowed) {
          // right angles, and each end just outside the box it belongs to
          expect(
            arrow.points
              .slice(1)
              .every(([x, y], i) => x === arrow.points[i][0] || y === arrow.points[i][1]),
          ).toBe(true);
          ends(arrow).forEach((end, i) => {
            const box = now.get([startId, endId][i]);
            // (a new arrow is drawn half a pixel short of where it was put)
            expect(outside(end, box)).toBeGreaterThanOrEqual(4.99);
            expect(outside(end, box)).toBeLessThanOrEqual(5.51);
          });
          const words = labelOf(after, id);
          expect(near(centre(words), middle(arrow), 0.01)).toBe(true);
        } else {
          // each end goes as far as its box went; an end on nothing stays
          ends(arrow).forEach((end, i) => {
            expect(near(minus(end, ends(was.get(id))[i]), moved[i])).toBe(true);
          });
          const words = labelOf(after, id);
          if (words) {
            const half = { x: (moved[0].x + moved[1].x) / 2, y: (moved[0].y + moved[1].y) / 2 };
            expect(near(minus(words, labelOf(before, id)), half)).toBe(true);
          }
        }
      }
      // what has nothing to do with the boxes is the very same element
      expect(now.get("note")).toBe(was.get("note"));
    },
    { runs: 150 },
  );

  rule(
    "a moved slide takes everything on it along, as it was",
    [arrowKind, farApart, shift, fc.boolean()],
    (kind, at, { dx, dy }, alsoBox) => {
      fc.pre(dx !== 0 || dy !== 0);
      const before = scene(kind, at);
      const was = byId(before);
      const slide = was.get("slide");
      const updates = [{ id: "slide", x: slide.x + dx, y: slide.y + dy }];
      // a box told where to go in the same step goes there, not with the slide
      if (alsoBox) updates.push({ id: "b", x: was.get("b").x + 7, y: was.get("b").y - 9 });
      const after = updateElements(before, updates);
      const now = byId(after);
      const went = (element) => minus(now.get(element.id), was.get(element.id));
      for (const element of before) {
        if (element.id === "slide") continue;
        const onSlide =
          element.frameId === "slide" || was.get(element.containerId)?.frameId === "slide";
        if (!onSlide) {
          expect(went(element)).toEqual({ x: 0, y: 0 });
          continue;
        }
        const ofB = element.id === "b" || element.containerId === "b";
        const touchesB = element.id === "ab" || element.containerId === "ab";
        if (alsoBox && ofB) expect(near(went(element), { x: 7, y: -9 })).toBe(true);
        else if (!(alsoBox && touchesB)) expect(near(went(element), { x: dx, y: dy })).toBe(true);
      }
      // the arrow between the boxes has each end where its own box went
      if (kind !== "elbow") {
        const toward = [{ x: dx, y: dy }, alsoBox ? { x: 7, y: -9 } : { x: dx, y: dy }];
        ends(now.get("ab")).forEach((end, i) => {
          expect(near(minus(end, ends(was.get("ab"))[i]), toward[i])).toBe(true);
        });
      }
      // the slide still holds its boxes
      const frame = now.get("slide");
      for (const id of ["a", "b"]) {
        const box = now.get(id);
        expect(box.x).toBeGreaterThanOrEqual(frame.x);
        expect(box.y).toBeGreaterThanOrEqual(frame.y);
        expect(box.x + box.width).toBeLessThanOrEqual(frame.x + frame.width);
        expect(box.y + box.height).toBeLessThanOrEqual(frame.y + frame.height);
      }
    },
    { runs: 120 },
  );

  rule(
    "a resized box keeps its arrows on its outline and its label in its middle",
    [
      fc.constantFrom("straight", "bent"),
      farApart,
      fc.constantFrom("a", "b"),
      fc.integer({ min: 60, max: 500 }),
      fc.integer({ min: 40, max: 400 }),
      fc.constantFrom("both", "width", "height"),
    ],
    (kind, at, id, width, height, sides) => {
      const before = scene(kind, at);
      const was = byId(before);
      const after = updateElements(before, [
        { id, ...(sides !== "height" && { width }), ...(sides !== "width" && { height }) },
      ]);
      const now = byId(after);
      const box = now.get(id);
      // it may have grown to hold its words, never shrunk below what was asked
      if (sides !== "height") expect(box.width).toBeGreaterThanOrEqual(width);
      if (sides !== "width") expect(box.height).toBeGreaterThanOrEqual(height);
      expect(near(centre(labelOf(after, id)), centre(box), 1)).toBe(true);
      for (const [arrowId, startId, endId] of [
        ["ab", "a", "b"],
        ["out", "a", null],
      ]) {
        const arrow = now.get(arrowId);
        spans(arrow);
        ends(arrow).forEach((end, i) => {
          const shape = [startId, endId][i];
          if (!shape) {
            expect(near(end, ends(was.get(arrowId))[i])).toBe(true);
            return;
          }
          const edge = now.get(shape);
          expect(strictlyInside(end, edge)).toBe(false);
          expect(outside(end, edge)).toBeLessThanOrEqual(shape === id ? 6.01 : 6.51);
        });
        // the words on an arrow go where its middle went
        const words = labelOf(after, arrowId);
        if (words) {
          const wordsWere = labelOf(before, arrowId);
          expect(
            near(minus(words, wordsWere), minus(middle(arrow), middle(was.get(arrowId))), 0.01),
          ).toBe(true);
        }
      }
    },
    { runs: 150 },
  );
});

describe("whether a line crosses a box", () => {
  // worked out another way: an end inside the box, or the line crossing one of its four sides
  const turn = (p, q, r) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  const between = (p, q, r) =>
    Math.min(p.x, q.x) <= r.x &&
    r.x <= Math.max(p.x, q.x) &&
    Math.min(p.y, q.y) <= r.y &&
    r.y <= Math.max(p.y, q.y);
  const cross = (p, q, r, s) => {
    const [d1, d2, d3, d4] = [turn(r, s, p), turn(r, s, q), turn(p, q, r), turn(p, q, s)];
    if (d1 !== d2 && d3 !== d4) return true;
    return (
      (d1 === 0 && between(r, s, p)) ||
      (d2 === 0 && between(r, s, q)) ||
      (d3 === 0 && between(p, q, r)) ||
      (d4 === 0 && between(p, q, s))
    );
  };
  const hits = (a, b, box, pad) => {
    const [l, r, t, d] = [
      box.x - pad,
      box.x + box.width + pad,
      box.y - pad,
      box.y + box.height + pad,
    ];
    const within = (p) => l <= p.x && p.x <= r && t <= p.y && p.y <= d;
    const corners = [
      { x: l, y: t },
      { x: r, y: t },
      { x: r, y: d },
      { x: l, y: d },
    ];
    return (
      within(a) ||
      within(b) ||
      corners.some((corner, i) => cross(a, b, corner, corners[(i + 1) % 4]))
    );
  };
  const coordinate = fc.integer({ min: -12, max: 12 });
  const point = fc.record({ x: coordinate, y: coordinate });
  const box = fc.record({
    x: fc.integer({ min: -6, max: 6 }),
    y: fc.integer({ min: -6, max: 6 }),
    width: fc.integer({ min: 0, max: 8 }),
    height: fc.integer({ min: 0, max: 8 }),
  });

  rule(
    "agrees with the answer worked out side by side, for any line, box and margin",
    [point, point, box, fc.integer({ min: 0, max: 3 })],
    (a, b, shape, pad) => {
      expect(segmentHitsBox(a, b, shape, pad)).toBe(hits(a, b, shape, pad));
    },
    { runs: 3000 },
  );
});

describe("labels that stick out of their shape", () => {
  // a 200 x 100 box holds its words in the 190 x 90 inside its padding, and one pixel over
  // the padding still counts as inside
  const shape = {
    id: "s",
    type: "rectangle",
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    isDeleted: false,
  };
  const words = (box, extra = {}) => ({
    id: "t",
    type: "text",
    text: "words",
    containerId: "s",
    isDeleted: false,
    ...box,
    ...extra,
  });
  const listed = (elements) => outlineDrawing(elements).overflow ?? [];

  cases([
    { name: "words that fit", box: { x: 5, y: 5, width: 190, height: 90 }, sticks: false },
    {
      name: "words up to the edge of the allowance",
      box: { x: -1, y: -1, width: 202, height: 102 },
      sticks: false,
    },
    {
      name: "words past it on the left",
      box: { x: -2, y: 5, width: 100, height: 50 },
      sticks: true,
    },
    {
      name: "words past it at the top",
      box: { x: 5, y: -2, width: 100, height: 50 },
      sticks: true,
    },
    {
      name: "words past it on the right",
      box: { x: 5, y: 5, width: 197, height: 50 },
      sticks: true,
    },
    {
      name: "words past it at the bottom",
      box: { x: 5, y: 5, width: 100, height: 97 },
      sticks: true,
    },
  ])("$name", ({ box, sticks }) => {
    expect(listed([shape, words(box)])).toEqual(sticks ? ["s"] : []);
  });

  it("looks only at words that belong to a shape that is there", () => {
    const far = { x: 900, y: 900, width: 50, height: 20 };
    // loose text, words on an arrow, words whose shape is gone
    expect(listed([shape, words(far, { containerId: null })])).toEqual([]);
    const arrow = {
      ...shape,
      type: "arrow",
      points: [
        [0, 0],
        [200, 0],
      ],
    };
    expect(listed([arrow, words(far)])).toEqual([]);
    expect(listed([words(far)])).toEqual([]);
    // an ellipse and a diamond hold less than their box
    const fits = { x: 40, y: 20, width: 120, height: 55 };
    expect(listed([{ ...shape, type: "ellipse" }, words(fits)])).toEqual([]);
    expect(listed([{ ...shape, type: "diamond" }, words(fits)])).toEqual(["s"]);
  });
});

describe("any diagram laid out", () => {
  const word = fc.constantFrom("load", "check", "store", "send", "retry", "user", "queue");
  const label = fc.array(word, { minLength: 1, maxLength: 5 }).map((words) => words.join(" "));
  const diagram = fc.integer({ min: 2, max: 8 }).chain((count) =>
    fc.record({
      nodes: fc.tuple(
        ...Array.from({ length: count }, (_, at) =>
          fc.record({
            id: fc.constant(`n${at}`),
            label,
            shape: fc.constantFrom(undefined, undefined, "diamond", "ellipse"),
            actor: fc.constantFrom(undefined, "user", "server"),
            note: fc.constantFrom(undefined, undefined, "kept for a day"),
            group: fc.constantFrom(undefined, undefined, "g0", "g1"),
          }),
        ),
      ),
      // forward only: from an earlier node to a later one
      edges: fc.array(
        fc
          .tuple(fc.nat(count - 1), fc.nat(count - 1), fc.constantFrom(undefined, "then"))
          .filter(([a, b]) => a < b)
          .map(([a, b, words]) => ({ from: `n${a}`, to: `n${b}`, ...(words && { label: words }) })),
        { maxLength: count * 2 },
      ),
      back: fc.option(
        fc.tuple(fc.nat(count - 1), fc.nat(count - 1)).filter(([a, b]) => a > b),
        {
          nil: undefined,
        },
      ),
      direction: fc.constantFrom("LR", "RL", "TB", "BT"),
    }),
  );
  const tidy = (node) =>
    Object.fromEntries(Object.entries(node).filter(([, value]) => value !== undefined));
  const boxOfSpec = (spec) => ({ x: spec.x, y: spec.y, width: spec.width, height: spec.height });

  rule(
    "has a shape for every node and an arrow for every edge, set out the way it was asked",
    [diagram],
    ({ nodes, edges, back, direction }) => {
      const loop = back ? [{ from: `n${back[0]}`, to: `n${back[1]}`, label: "again" }] : [];
      const members = (id) => nodes.filter((node) => node.group === id).map((node) => node.id);
      const groups = ["g0", "g1"]
        .filter((id) => members(id).length)
        .map((id) => ({ id, label: `Part ${id}`, nodes: members(id) }));
      const plain = (node) => tidy({ ...node, group: undefined });
      const spec = { nodes: nodes.map(plain), edges: [...edges, ...loop], groups, direction };
      const specs = layoutDiagram(spec);
      // the same diagram is laid out the same way every time
      expect(layoutDiagram(spec)).toEqual(specs);
      // (two people or more also get a key of their colours, which is not a node)
      const wanted = new Set(nodes.map((node) => node.id));
      const shapes = new Map(
        specs.filter((each) => wanted.has(each.id)).map((each) => [each.id, each]),
      );
      const arrows = specs.filter((each) => each.type === "arrow");

      expect([...shapes.keys()]).toEqual(nodes.map((node) => node.id));
      // a part of the diagram is a frame around exactly its own nodes
      expect(
        specs
          .filter((each) => each.type === "frame")
          .map(({ id, label: title, children }) => ({ id, label: title, nodes: children })),
      ).toEqual(groups);
      for (const node of nodes) {
        const shape = shapes.get(node.id);
        expect(shape.type).toBe(node.shape ?? "rectangle");
        // its words, wrapped and nothing else
        expect(shape.label.replaceAll("\n", " ")).toBe(node.label);
        for (const value of [shape.x, shape.y, shape.width, shape.height]) {
          expect(Number.isFinite(value)).toBe(true);
        }
        const least = { rectangle: [140, 70], diamond: [170, 110], ellipse: [150, 80] }[shape.type];
        const most = { rectangle: 300, diamond: 360, ellipse: 340 }[shape.type];
        expect(shape.width).toBeGreaterThanOrEqual(least[0]);
        expect(shape.width).toBeLessThanOrEqual(most);
        expect(shape.height).toBeGreaterThanOrEqual(least[1]);
        // people are told apart by colour: the same one for the same person
        if (node.actor) expect(shape.fillStyle).toBe("solid");
        else expect(shape.backgroundColor).toBeUndefined();
        const note = specs.find((each) => each.id === `${node.id}-note`);
        expect(Boolean(note)).toBe(Boolean(node.note));
        if (note) expect(note.text.replaceAll("\n", " ")).toBe(node.note);
      }
      const colourOf = (actor) => [
        ...new Set(
          nodes
            .filter((node) => node.actor === actor)
            .map((node) => shapes.get(node.id).backgroundColor),
        ),
      ];
      for (const actor of ["user", "server"]) expect(colourOf(actor).length).toBeLessThanOrEqual(1);
      if (colourOf("user").length && colourOf("server").length) {
        expect(colourOf("user")[0]).not.toBe(colourOf("server")[0]);
      }

      expect(
        arrows.map(({ from, to, label: words }) => ({ from, to, ...(words && { label: words }) })),
      ).toEqual(spec.edges);
      // with no way back, every arrow points the way the diagram runs
      if (!back) {
        const along = direction === "LR" || direction === "RL" ? "x" : "y";
        const size = along === "x" ? "width" : "height";
        const forward = direction === "LR" || direction === "TB";
        for (const edge of edges) {
          const [from, to] = [shapes.get(edge.from), shapes.get(edge.to)];
          if (forward) expect(to[along]).toBeGreaterThanOrEqual(from[along] + from[size]);
          else expect(to[along] + to[size]).toBeLessThanOrEqual(from[along]);
        }
      }
      // an arrow sent the long way round goes round the other nodes, not through them
      for (const arrow of arrows.filter((each) => each.route)) {
        const others = [...shapes.values()].filter(
          (shape) => shape.id !== arrow.from && shape.id !== arrow.to,
        );
        arrow.route.slice(1).forEach((point, at) => {
          for (const shape of others) {
            expect(
              segmentHitsBox(arrow.route[at], point, boxOfSpec(shape), 0),
              `${arrow.id} through ${shape.id}`,
            ).toBe(false);
          }
        });
      }
    },
    { runs: 250 },
  );
});

// Breaks the rules above did not notice in how things are carried (npm run test:strength).
describe("what a move leaves alone", () => {
  const place = { placement: "exact" };
  const drawn = () =>
    addElements(
      [],
      [
        box("a", 0, 0, "A"),
        box("b", 400, 0, "B"),
        {
          id: "bent",
          type: "arrow",
          from: "a",
          to: "b",
          x: 0,
          y: 0,
          points: [
            [0, 0],
            [150, -90],
            [300, 0],
          ],
        },
        {
          id: "rule",
          type: "line",
          x: 0,
          y: 300,
          points: [
            [0, 0],
            [500, 0],
          ],
        },
        { id: "slide", type: "frame", label: "Slide", children: ["a", "b", "bent", "rule"] },
      ],
      place,
    ).elements;
  const get = (elements, id) => elements.find((element) => element.id === id);

  it("keeps an arrow's bends when both its boxes go the same way, and straightens it when one goes", () => {
    const before = drawn();
    const bends = get(before, "bent").points;
    expect(bends).toHaveLength(3);
    const together = updateElements(before, [
      { id: "a", x: 30, y: 70 },
      { id: "b", x: 430, y: 70 },
    ]);
    expect(get(together, "bent").points).toEqual(bends);
    expect(get(together, "bent").y - get(before, "bent").y).toBe(70);
    const apart = updateElements(before, [{ id: "b", y: 250 }]);
    expect(get(apart, "bent").points).toHaveLength(2);
    // nothing asked to move, nothing moves
    const still = updateElements(before, [{ id: "a", x: 0, y: 0 }]);
    expect(get(still, "bent")).toBe(get(before, "bent"));
  });

  it("puts an arrow or a line where it is told and takes nothing with it", () => {
    const before = drawn();
    const after = updateElements(before, [
      { id: "bent", x: 900, y: 900 },
      { id: "rule", x: -50, y: 640 },
      // its box moves in the same step: the arrow stays where it was told
      { id: "a", x: 10, y: 20 },
    ]);
    expect(get(after, "bent")).toMatchObject({
      x: 900,
      y: 900,
      points: get(before, "bent").points,
    });
    expect(get(after, "rule")).toMatchObject({ x: -50, y: 640 });
    expect(get(after, "b")).toBe(get(before, "b"));
  });

  it("leaves what was deleted where it lay when its slide or its box moves", () => {
    const before = drawn().map((element) =>
      element.id === "b" || element.containerId === "a" ? { ...element, isDeleted: true } : element,
    );
    const gone = before.filter((element) => element.isDeleted);
    expect(gone).toHaveLength(2);
    const slide = get(before, "slide");
    const after = updateElements(before, [{ id: "slide", x: slide.x + 100, y: slide.y + 50 }]);
    for (const element of gone) expect(get(after, element.id)).toBe(element);
    // what is still there went with the slide; the arrow's end on the deleted box went too
    expect(get(after, "a").x).toBe(100);
    expect(get(after, "rule").y).toBe(350);
    const [was, now] = [get(before, "bent"), get(after, "bent")];
    expect(now.x - was.x).toBeCloseTo(100, 6);
    expect(now.y - was.y).toBeCloseTo(50, 6);
    expect(now.points).toEqual(was.points);
  });
});
