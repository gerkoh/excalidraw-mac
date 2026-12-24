import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../test/excalidrawTextStubs";

const { convertToExcalidrawElements } = await import("@excalidraw/excalidraw");
const { carryLinks, drawTransition, planTransition, playTransition } = await import("./transition");

const el = (id, frameId, more = {}) => ({ id, type: "rectangle", frameId, x: 0, y: 0, ...more });
const carried = (id, frameId, from, more = {}) =>
  el(id, frameId, { customData: { carry: from }, ...more });
const ids = (parts) => parts.map((part) => part.id);

describe("planTransition", () => {
  it("pairs what was carried over, with its label, and leaves the rest to fade", () => {
    const elements = [
      el("box", "a"),
      el("box-label", "a", { type: "text", containerId: "box" }),
      el("old", "a"),
      carried("box2", "b", "box"),
      carried("box2-label", "b", "box-label", { type: "text", containerId: "box2" }),
      el("new", "b"),
      el("new-label", "b", { type: "text", containerId: "new" }),
      el("gone", "b", { isDeleted: true }),
      el("elsewhere", "c"),
    ];
    const plan = planTransition(elements, "a", "b");
    expect(plan.pairs).toHaveLength(1);
    expect(ids(plan.pairs[0].from)).toEqual(["box", "box-label"]);
    expect(ids(plan.pairs[0].to)).toEqual(["box2", "box2-label"]);
    expect(ids(plan.restFrom)).toEqual(["old"]);
    expect(ids(plan.restTo)).toEqual(["new", "new-label"]);
    // and the same pair on the way back
    const back = planTransition(elements, "b", "a");
    expect(ids(back.pairs[0].from)).toEqual(["box2", "box2-label"]);
    expect(ids(back.restTo)).toEqual(["old"]);
  });

  it("leaves arrows and lines to fade, as a picture of one can't change shape", () => {
    const elements = [
      el("box", "a"),
      el("arrow", "a", { type: "arrow" }),
      carried("box2", "b", "box"),
      carried("arrow2", "b", "arrow", { type: "arrow" }),
    ];
    const plan = planTransition(elements, "a", "b");
    expect(plan.pairs).toHaveLength(1);
    expect(ids(plan.restFrom)).toEqual(["arrow"]);
    expect(ids(plan.restTo)).toEqual(["arrow2"]);
  });

  it("lists every link through the deck, slide to next slide", () => {
    const frame = (id, x) => ({ id, type: "frame", x, y: 0, width: 100, height: 100 });
    const elements = [
      frame("a", 0),
      frame("b", 200),
      frame("c", 400),
      el("box", "a"),
      carried("box2", "b", "box"),
      carried("box3", "c", "box"),
      el("only", "b"),
    ];
    expect(carryLinks(elements).map((link) => [link.from.id, link.to.id])).toEqual([
      ["box", "box2"],
      ["box2", "box3"],
    ]);
    expect(carryLinks([frame("a", 0), el("box", "a")])).toEqual([]);
  });

  it("doesn't count the links the slide tools once made without being asked", () => {
    const old = (id, frameId, name) =>
      el(id, frameId, { customData: { drawn: true, carry: name } });
    const elements = [
      old("slide-1:r1c1", "slide-1", "r1c1"),
      old("slide-2:r1c1", "slide-2", "r1c1"),
    ];
    expect(planTransition(elements, "slide-1", "slide-2")).toBeNull();
  });

  it("doesn't guess between two copies of one thing on the same slide", () => {
    const elements = [
      el("box", "a"),
      el("solo", "a"),
      carried("left", "b", "box"),
      carried("right", "b", "box"),
      carried("solo2", "b", "solo"),
    ];
    const plan = planTransition(elements, "a", "b");
    expect(plan.pairs.map((pair) => ids(pair.from))).toEqual([["solo"]]);
    expect(ids(plan.restFrom)).toEqual(["box"]);
    expect(ids(plan.restTo)).toEqual(["left", "right"]);
  });
});

describe("drawTransition", () => {
  const api = { getAppState: () => ({}), getFiles: () => ({}) };
  const shape = (x, y, width, height) =>
    convertToExcalidrawElements([{ type: "rectangle", x, y, width, height }]).map((element) => ({
      ...element,
      frameId: "slide",
    }));

  it("makes a picture of each side of each pair and of the rest, with where each sits", async () => {
    const plan = {
      pairs: [{ from: shape(100, 50, 200, 80), to: shape(400, 300, 100, 40) }],
      restFrom: shape(0, 0, 10, 10),
      restTo: [],
    };
    const drawn = await drawTransition(api, plan);
    // 12 px of room on every side, for strokes that go past the shape's own box
    expect(drawn.pairs[0].from.box).toEqual({ x: 88, y: 38, width: 224, height: 104 });
    expect(drawn.pairs[0].to.box).toEqual({ x: 388, y: 288, width: 124, height: 64 });
    expect(drawn.restFrom.box).toEqual({ x: -12, y: -12, width: 34, height: 34 });
    // nothing to draw is no picture
    expect(drawn.restTo).toBeNull();
    // a picture is stretched to whatever the move asks: it has no size of its own
    const { svg } = drawn.pairs[0].from;
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.getAttribute("preserveAspectRatio")).toBe("none");
    expect(svg.hasAttribute("width")).toBe(false);
    expect(svg.hasAttribute("height")).toBe(false);
    expect(svg.getAttribute("viewBox")).toBe("0 0 224 104");
  });
});

describe("playTransition", () => {
  let host;
  let frames;
  let now;
  const picture = (box) => ({
    svg: document.createElementNS("http://www.w3.org/2000/svg", "svg"),
    box,
  });
  // a window 1000 wide showing 1000 of the drawing is one to one, centred on the camera
  const view = { width: 1000, height: 600 };
  const tick = (at) => {
    now = at;
    const run = frames.shift();
    run?.(at);
  };
  const styleOf = (node) => ({
    left: parseFloat(node.style.left),
    top: parseFloat(node.style.top),
    width: parseFloat(node.style.width),
    height: parseFloat(node.style.height),
    opacity: Number(node.style.opacity),
  });

  beforeEach(() => {
    host = document.createElement("div");
    host.hidden = true;
    frames = [];
    now = 0;
    vi.spyOn(window.performance, "now").mockImplementation(() => now);
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
      frames = [];
    });
  });
  afterEach(() => vi.restoreAllMocks());

  const drawn = () => ({
    pairs: [
      {
        from: picture({ x: 0, y: 0, width: 100, height: 50 }),
        to: picture({ x: 2000, y: 0, width: 400, height: 200 }),
      },
    ],
    restFrom: picture({ x: -100, y: -100, width: 20, height: 10 }),
    restTo: picture({ x: 2100, y: 300, width: 40, height: 20 }),
  });
  const cameras = {
    from: { x: 0, y: 0, span: 1000 },
    // twice as far out: half the size on screen
    to: { x: 2000, y: 0, span: 2000 },
  };

  it("starts with the old slide as it is: the rest of it solid, the new rest unseen", () => {
    const onDone = vi.fn();
    playTransition(host, drawn(), { ...cameras, view, duration: 400, onDone });
    expect(host.hidden).toBe(false);
    const [restFrom, restTo, old, next] = [...host.children].map(styleOf);
    expect(host.children).toHaveLength(4);
    expect([...host.children].every((node) => node.classList.contains("stage-sprite"))).toBe(true);
    // where the old camera shows them: the drawing's 0,0 is the middle of the window
    expect(restFrom).toEqual({ left: 400, top: 200, width: 20, height: 10, opacity: 1 });
    // where the new camera will show it, at half size, not yet seen
    expect(restTo).toEqual({ left: 550, top: 450, width: 20, height: 10, opacity: 0 });
    // both versions of what is carried start where the old one is
    expect(old).toEqual({ left: 500, top: 300, width: 100, height: 50, opacity: 1 });
    expect(next).toEqual({ ...old, opacity: 0 });
    expect(onDone).not.toHaveBeenCalled();
  });

  it("moves what is carried to its new place and size, the new self arriving over the old", () => {
    const onDone = vi.fn();
    playTransition(host, drawn(), { ...cameras, view, duration: 400, onDone });
    const sprites = () => [...host.children].map(styleOf);
    tick(200); // half way in time is half way along
    const [restFrom, restTo, old, next] = sprites();
    expect(old).toMatchObject({ left: 500, top: 300, width: 150, height: 75, opacity: 1 });
    expect(next).toMatchObject({ left: 500, top: 300, width: 150, height: 75, opacity: 0.5 });
    expect(restFrom.opacity).toBe(0.5);
    expect(restTo.opacity).toBe(0.5);
    // the rest of each slide stays where its own camera has it
    expect(restFrom).toMatchObject({ left: 400, top: 200 });
    expect(restTo).toMatchObject({ left: 550, top: 450 });
    tick(300); // three quarters: the old self is on its way out under the new
    expect(sprites()[2].opacity).toBeLessThan(0.5);
    expect(sprites()[3].opacity).toBeGreaterThan(0.9);
    expect(onDone).not.toHaveBeenCalled();
  });

  it("ends by taking the pictures away, and says so once", () => {
    const onDone = vi.fn();
    const stop = playTransition(host, drawn(), { ...cameras, view, duration: 400, onDone });
    tick(400);
    expect(host.hidden).toBe(true);
    expect(host.children).toHaveLength(0);
    expect(onDone).toHaveBeenCalledTimes(1);
    expect(frames).toHaveLength(0);
    // stopping what has ended does nothing more
    stop();
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("can be stopped part way: the pictures go and no frame is left waiting", () => {
    const onDone = vi.fn();
    const stop = playTransition(host, drawn(), { ...cameras, view, duration: 400, onDone });
    tick(100);
    expect(frames).toHaveLength(1);
    stop();
    expect(window.cancelAnimationFrame).toHaveBeenCalled();
    expect(host.hidden).toBe(true);
    expect(host.children).toHaveLength(0);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("plays with only the pictures there are, and without being told when it is done", () => {
    const only = {
      pairs: [],
      restFrom: null,
      restTo: picture({ x: 0, y: 0, width: 10, height: 10 }),
    };
    playTransition(host, only, { ...cameras, view, duration: 100 });
    expect(host.children).toHaveLength(1);
    // a clock that runs backwards doesn't play it backwards
    tick(-50);
    expect(styleOf(host.children[0]).opacity).toBe(0);
    expect(() => tick(100)).not.toThrow();
    expect(host.children).toHaveLength(0);
  });
});
