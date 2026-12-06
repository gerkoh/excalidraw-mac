import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TabBar from "./TabBar";

const tabs = [
  { id: "tab-1", filePath: "/Users/me/Drawings/plan.excalidraw", dirty: false },
  { id: "tab-2", filePath: "/Users/me/Drawings/notes.excalidraw", dirty: true },
  { id: "tab-3", filePath: null, initialFilePath: null, dirty: false },
];

const renderBar = (claudeTabIds) =>
  render(
    <TabBar
      theme="dark"
      tabs={tabs}
      activeId="tab-1"
      claudeTabIds={claudeTabIds}
      trafficLights
      onSelect={vi.fn()}
      onClose={vi.fn()}
      onNew={vi.fn()}
    />,
  );

describe("TabBar", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("names each tab after its drawing and shows its ⌘ shortcut beside it", () => {
    renderBar();
    expect(screen.getByRole("tab", { name: "plan" }).textContent).toBe("plan");
    expect(
      [...document.querySelectorAll(".drawing-tab-key")].map((key) => key.textContent),
    ).toEqual(["⌘1", "⌘2", "⌘3"]);
  });

  it("shows the ⌘ badges only while ⌘ is held", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    expect(bar.dataset.shortcuts).toBe("false");
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    expect(bar.dataset.shortcuts).toBe("true");
    fireEvent.keyUp(window, { key: "Meta", metaKey: false });
    expect(bar.dataset.shortcuts).toBe("false");

    // switching apps with ⌘Tab never sends the key-up
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    fireEvent.blur(window);
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("hides the ⌘ badges even when something below stops the key-up", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    const swallow = (event) => event.stopPropagation();
    document.addEventListener("keyup", swallow);
    try {
      fireEvent.keyDown(document.body, { key: "Meta", metaKey: true });
      fireEvent.keyUp(document.body, { key: "Meta", metaKey: false });
      expect(bar.dataset.shortcuts).toBe("false");
    } finally {
      document.removeEventListener("keyup", swallow);
    }
  });

  it("hides the ⌘ badges on the next pointer move once ⌘ is up, if the key-up never came", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    // e.g. ⌘⇧4: the screenshot overlay takes the key-up and the window keeps focus
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    fireEvent.pointerMove(window, { metaKey: true });
    expect(bar.dataset.shortcuts).toBe("true");
    fireEvent.pointerMove(window, { metaKey: false });
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("marks the tabs Claude just edited, for sight and for screen readers", () => {
    renderBar(new Set(["tab-2"]));
    expect(
      screen.getByRole("tab", { name: /^notes\s*\(edited\)\s*\(Claude edited\)$/ }),
    ).toBeTruthy();
    expect(screen.getByRole("tab", { name: "plan" })).toBeTruthy();
    expect(document.querySelectorAll(".drawing-tab-claude")).toHaveLength(1);
  });

  it("marks unsaved drawings for sight and for screen readers", () => {
    renderBar();
    expect(screen.getByRole("tab", { name: /^notes\s*\(edited\)$/ })).toBeTruthy();
    const dirty = document.querySelector('.drawing-tab[data-dirty="true"]');
    expect(dirty.querySelector(".drawing-tab-dot")).toBeTruthy();
  });

  it("shows a card with the folder and save state after resting on a tab", () => {
    renderBar();
    const notes = screen.getByRole("tab", { name: /notes/ }).closest(".drawing-tab");
    fireEvent.mouseEnter(notes);
    expect(screen.queryByRole("tooltip")).toBeNull();
    act(() => vi.advanceTimersByTime(500));
    const card = screen.getByRole("tooltip");
    expect(card.textContent).toContain("notes");
    expect(card.textContent).toContain("~/Drawings");
    expect(card.textContent).toContain("Edited");

    fireEvent.mouseLeave(notes);
    expect(screen.queryByRole("tooltip")).toBeNull();
  });

  it("describes an untitled drawing as not saved yet", () => {
    renderBar();
    const untitled = screen.getByRole("tab", { name: "Untitled" }).closest(".drawing-tab");
    fireEvent.mouseEnter(untitled);
    act(() => vi.advanceTimersByTime(500));
    expect(screen.getByRole("tooltip").textContent).toContain("Not saved yet");
  });
});
