import { describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import "../test/excalidrawTextStubs";

const { CaptureUpdateAction } = await import("@excalidraw/excalidraw");
const { addElements } = await import("./sceneOps");
const { default: useElbowSides } = await import("./useElbowSides");

// two boxes side by side with a right-angle arrow an assistant drew between them
const drawn = () =>
  addElements(
    [],
    [
      { id: "a", type: "rectangle", x: 0, y: 0, width: 100, height: 60 },
      { id: "b", type: "rectangle", x: 300, y: 0, width: 100, height: 60 },
      { id: "ab", type: "arrow", from: "a", to: "b", elbowed: true },
    ],
    { placement: "exact" },
  ).elements;

const canvas = (elements) => {
  const listeners = new Set();
  return {
    listeners,
    release: () => listeners.forEach((listener) => listener()),
    getSceneElementsIncludingDeleted: () => elements,
    updateScene: vi.fn(),
    onPointerUp: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

describe("useElbowSides", () => {
  it("puts an assistant's elbow arrow on the facing sides when the user lets go of a moved box", () => {
    // as a drag leaves it: the box under the other one, the arrow still on its old sides
    const moved = drawn().map((each) => (each.id === "b" ? { ...each, x: 0, y: 400 } : each));
    const api = canvas(moved);
    renderHook(() => useElbowSides(api));
    expect(api.updateScene).not.toHaveBeenCalled();
    api.release();
    expect(api.updateScene).toHaveBeenCalledTimes(1);
    const [{ elements, captureUpdate }] = api.updateScene.mock.calls[0];
    // one step with the drag, so one ⌘Z takes both back
    expect(captureUpdate).toBe(CaptureUpdateAction.IMMEDIATELY);
    const arrow = elements.find((each) => each.id === "ab");
    expect(arrow.startBinding.fixedPoint).toEqual([0.5001, 1]);
    expect(arrow.endBinding.fixedPoint).toEqual([0.5001, 0]);
    // everything else is the very same element
    expect(elements.find((each) => each.id === "a")).toBe(moved.find((each) => each.id === "a"));
  });

  it("changes nothing when the arrows already face their shapes", () => {
    const api = canvas(drawn());
    renderHook(() => useElbowSides(api));
    api.release();
    api.release();
    expect(api.updateScene).not.toHaveBeenCalled();
  });

  it("listens to one canvas at a time, and to none without one", () => {
    const first = canvas(drawn());
    const second = canvas(drawn());
    const hook = renderHook((api) => useElbowSides(api), { initialProps: first });
    expect(first.listeners.size).toBe(1);
    hook.rerender(second);
    expect(first.listeners.size).toBe(0);
    expect(second.listeners.size).toBe(1);
    hook.unmount();
    expect(second.listeners.size).toBe(0);
    // a canvas not ready yet, or one that can't say when the pointer comes up
    expect(() => renderHook(() => useElbowSides(null))).not.toThrow();
    expect(() => renderHook(() => useElbowSides({}))).not.toThrow();
  });
});
