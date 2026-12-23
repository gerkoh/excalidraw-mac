import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import EditHighlight from "./EditHighlight";

// the frames are run by hand
let frames;
beforeEach(() => {
  frames = [];
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
  vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});
const nextFrame = () => frames.shift()?.();

// versionNonce is what Excalidraw changes with every edit to an element
const box = {
  id: "a",
  type: "rectangle",
  x: 100,
  y: 50,
  width: 200,
  height: 80,
  angle: 0,
  versionNonce: 1,
};

// A tab's editor: its canvas starts under the 40px tab bar, and wherever `view` says.
const fakeApi = (view = {}) => {
  const api = {
    elements: [box],
    appState: {
      scrollX: 0,
      scrollY: 0,
      zoom: { value: 1 },
      offsetLeft: 0,
      offsetTop: 40,
      width: 1512,
      height: 942,
      ...view,
    },
    getSceneElementsIncludingDeleted: () => api.elements,
    getAppState: () => api.appState,
  };
  return api;
};

const show = (api) => {
  const { container } = render(
    <EditHighlight flash={{ api, ids: ["a"] }} theme="light" onDone={() => {}} />,
    {
      // the area under the tab bar that the tabs' canvases and the outlines share
      container: document.body.appendChild(
        Object.assign(document.createElement("div"), {
          getBoundingClientRect: () => ({ left: 0, top: 40 }),
        }),
      ),
    },
  );
  const layer = container.querySelector(".edit-highlight");
  return { layer, outline: () => container.querySelector(".edit-highlight-box") };
};
const placeOf = (layer) => [layer.style.left, layer.style.top, layer.style.width];

describe("EditHighlight", () => {
  it("outlines the element where it is on the canvas", () => {
    const { layer, outline } = show(fakeApi());
    expect(placeOf(layer)).toEqual(["0px", "0px", "1512px"]);
    expect(outline().style.transform).toBe("translate(94px, 44px)");
    expect(outline().style.width).toBe("212px");
  });

  it("sits on the canvas, not on the Slides panel beside it", () => {
    // the panel takes 212px, so the canvas starts there
    const { layer, outline } = show(fakeApi({ offsetLeft: 212, width: 1300 }));
    expect(placeOf(layer)).toEqual(["212px", "0px", "1300px"]);
    // from the canvas's corner the element is where it always was
    expect(outline().style.transform).toBe("translate(94px, 44px)");
  });

  it("follows the view, the element and the canvas from frame to frame", () => {
    const api = fakeApi();
    const { layer, outline } = show(api);
    // the user pans and zooms
    api.appState = { ...api.appState, scrollX: -60, scrollY: 20, zoom: { value: 2 } };
    nextFrame();
    expect(outline().style.transform).toBe("translate(74px, 134px)");
    expect(outline().style.width).toBe("412px");
    // the element is moved
    api.elements = [{ ...box, x: 300, versionNonce: 2 }];
    nextFrame();
    expect(outline().style.transform).toBe("translate(474px, 134px)");
    // the Slides panel opens beside the canvas
    api.appState = { ...api.appState, offsetLeft: 212, width: 1300 };
    nextFrame();
    expect(placeOf(layer)).toEqual(["212px", "0px", "1300px"]);
    // the element is deleted
    api.elements = [{ ...box, isDeleted: true, versionNonce: 3 }];
    nextFrame();
    expect(outline()).toBeNull();
  });

  it("takes its outlines away, and stops, if they can no longer be placed", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const api = fakeApi();
    const { outline } = show(api);
    expect(outline()).not.toBeNull();
    api.getAppState = () => {
      throw new Error("the editor is gone");
    };
    nextFrame();
    expect(outline()).toBeNull();
    expect(frames).toHaveLength(0);
    expect(warn).toHaveBeenCalled();
  });
});
