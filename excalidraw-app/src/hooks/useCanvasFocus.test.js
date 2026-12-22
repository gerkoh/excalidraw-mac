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

  it("gives the canvas the focus when its tab is shown and nothing holds it", () => {
    const { focusCanvas } = setup();
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("leaves a hidden, presenting or dialog-covered tab alone", () => {
    const { focusCanvas } = setup({ enabled: false });
    windowRegainsFocus();
    expect(focusCanvas).not.toHaveBeenCalled();
  });

  it("doesn't take the focus from something that holds it", () => {
    focusedInput();
    const { focusCanvas } = setup();
    windowRegainsFocus();
    expect(focusCanvas).not.toHaveBeenCalled();
  });

  it("takes the focus a hidden tab was left holding", () => {
    focusedInput({ inert: true });
    const { focusCanvas } = setup();
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("gives the canvas the focus when the window comes back from another app", () => {
    const { focusCanvas } = setup();
    focusCanvas.mockClear();
    windowRegainsFocus();
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("takes the focus once whatever held it has gone", () => {
    const input = focusedInput();
    const { focusCanvas } = setup();
    input.remove();
    windowRegainsFocus();
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("takes the focus back when a dialog or presentation over the tab ends", () => {
    const { focusCanvas, rerender } = setup({ enabled: false });
    rerender({ enabled: true });
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("takes the focus the slides panel held when the panel closes", () => {
    const { focusCanvas, rerender } = setup({ slidesShown: true });
    focusCanvas.mockClear();
    rerender({ slidesShown: false });
    expect(focusCanvas).toHaveBeenCalledTimes(1);
  });

  it("doesn't refocus on an unrelated re-render", () => {
    const { focusCanvas, rerender } = setup();
    rerender({});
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
