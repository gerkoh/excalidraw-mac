import { describe, expect, it } from "vitest";
import "../test/excalidrawTextStubs";

const { carryLinks, planTransition } = await import("./transition");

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

  it("follows a thing through copies of copies", () => {
    const elements = [carried("second", "b", "first"), carried("third", "c", "first")];
    expect(planTransition(elements, "b", "c").pairs).toHaveLength(1);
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

  it("is nothing when the slides share nothing", () => {
    expect(planTransition([el("x", "a"), el("y", "b")], "a", "b")).toBeNull();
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
