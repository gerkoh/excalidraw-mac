import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import useCanvasFocus from "./useCanvasFocus";

const setup = (props = {}) => {
  const focusCanvas = vi.fn();
  const hook = renderHook((current) => useCanvasFocus(current), {
    initialProps: { enabled: true, focusCanvas, slidesShown: false, ...props },
  });
  const rerender = (next) =>
    hook.rerender({ enabled: true, focusCanvas, slidesShown: false, ...props, ...next });
  return { focusCanvas, rerender, unmount: hook.unmount };
};

// something that holds the keyboard focus, optionally inside a hidden (inert) tab
const focusedInput = ({ inert = false } = {}) => {
  const layer = document.createElement("div");
  if (inert) layer.setAttribute("inert", "");
  const input = document.createElement("input");
  layer.appendChild(input);
  document.body.appendChild(layer);
  input.focus();
  expect(document.activeElement).toBe(input);
  return input;
};

const windowRegainsFocus = () => window.dispatchEvent(new window.FocusEvent("focus"));

describe("useCanvasFocus", () => {
  afterEach(() => {
    cleanup();
    document.body.replaceChildren();
  });

  it("takes the focus once whatever held it has gone", () => {
    const input = focusedInput();
    const { focusCanvas } = setup();
    input.remove();
    windowRegainsFocus();
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("stops listening once the tab is hidden or closed", () => {
    const { focusCanvas, rerender, unmount } = setup();
    focusCanvas.mockClear();
    rerender({ enabled: false });
    windowRegainsFocus();
    unmount();
    windowRegainsFocus();
    expect(focusCanvas).not.toHaveBeenCalled();
  });
});
