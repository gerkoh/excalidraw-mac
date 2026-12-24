import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import TabBar, { BADGE_DELAY_MS } from "./TabBar";

const tabs = [
  { id: "tab-1", filePath: "/Users/me/Drawings/plan.excalidraw", dirty: false },
  { id: "tab-2", filePath: "/Users/me/Drawings/notes.excalidraw", dirty: true },
  { id: "tab-3", filePath: null, initialFilePath: null, dirty: false },
];

const renderBar = (assistantTabs, editors) =>
  render(
    <TabBar
      theme="dark"
      tabs={tabs}
      activeId="tab-1"
      assistantTabs={assistantTabs}
      editors={editors}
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

  // ⌘ held on its own, past the short wait before the badges appear
  const holdCommand = (target = window) => {
    fireEvent.keyDown(target, { key: "Meta", metaKey: true });
    act(() => vi.advanceTimersByTime(BADGE_DELAY_MS));
  };

  it("shows the ⌘ badges only once ⌘ has been held for a moment", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    expect(bar.dataset.shortcuts).toBe("false");
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    act(() => vi.advanceTimersByTime(BADGE_DELAY_MS - 1));
    expect(bar.dataset.shortcuts).toBe("false");
    act(() => vi.advanceTimersByTime(1));
    expect(bar.dataset.shortcuts).toBe("true");
    fireEvent.keyUp(window, { key: "Meta", metaKey: false });
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("never shows the ⌘ badges for a quick tap of ⌘", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    fireEvent.keyUp(window, { key: "Meta", metaKey: false });
    act(() => vi.advanceTimersByTime(BADGE_DELAY_MS * 2));
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("hides the ⌘ badges for any other ⌘ shortcut, until ⌘ is pressed again", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    // ⌘S before the wait is over: the badges never appear
    fireEvent.keyDown(window, { key: "Meta", metaKey: true });
    fireEvent.keyDown(window, { key: "s", metaKey: true });
    act(() => vi.advanceTimersByTime(BADGE_DELAY_MS * 2));
    expect(bar.dataset.shortcuts).toBe("false");
    fireEvent.keyUp(window, { key: "Meta", metaKey: false });

    // ⌘C once they are showing: they go
    holdCommand();
    expect(bar.dataset.shortcuts).toBe("true");
    fireEvent.keyDown(window, { key: "c", metaKey: true });
    expect(bar.dataset.shortcuts).toBe("false");
    fireEvent.keyUp(window, { key: "Meta", metaKey: false });

    // and they come back the next time ⌘ is held
    holdCommand();
    expect(bar.dataset.shortcuts).toBe("true");
  });

  it("keeps the ⌘ badges while ⌘1…⌘9 switch tabs", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    holdCommand();
    fireEvent.keyDown(window, { key: "2", metaKey: true });
    fireEvent.keyDown(window, { key: "9", metaKey: true });
    expect(bar.dataset.shortcuts).toBe("true");
  });

  it("hides the ⌘ badges when the window loses focus", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    // switching apps with ⌘Tab never sends the key-up
    holdCommand();
    fireEvent.blur(window);
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("hides the ⌘ badges even when something below stops the key-up", () => {
    renderBar();
    const bar = screen.getByRole("tablist");
    const swallow = (event) => event.stopPropagation();
    document.addEventListener("keyup", swallow);
    try {
      holdCommand(document.body);
      expect(bar.dataset.shortcuts).toBe("true");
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
    holdCommand();
    fireEvent.pointerMove(window, { metaKey: true });
    expect(bar.dataset.shortcuts).toBe("true");
    fireEvent.pointerMove(window, { metaKey: false });
    expect(bar.dataset.shortcuts).toBe("false");
  });

  it("marks the tabs an assistant just edited, for sight and for screen readers", () => {
    renderBar(new Map([["tab-2", "editing"]]), new Map([["tab-2", "Codex"]]));
    // by the name it gave itself
    expect(
      screen.getByRole("tab", { name: /^notes\s*\(edited\)\s*\(Codex edited\)$/ }),
    ).toBeTruthy();
    expect(document.querySelector(".drawing-tab-assistant").title).toBe(
      "Codex edited this drawing",
    );
    expect(screen.getByRole("tab", { name: "plan" })).toBeTruthy();
    expect(document.querySelectorAll(".drawing-tab-assistant")).toHaveLength(1);
    expect(document.querySelector(".drawing-tab-assistant").dataset.leaving).toBeUndefined();
  });

  it("says an AI assistant edited a tab when it didn't say who it is", () => {
    renderBar(new Map([["tab-2", "editing"]]));
    expect(
      screen.getByRole("tab", { name: /^notes\s*\(edited\)\s*\(An AI assistant edited\)$/ }),
    ).toBeTruthy();
  });

  it("keeps a leaving marker on screen to fade, without the spoken note", () => {
    renderBar(new Map([["tab-2", "leaving"]]));
    expect(screen.getByRole("tab", { name: /^notes\s*\(edited\)$/ })).toBeTruthy();
    expect(document.querySelector(".drawing-tab-assistant").dataset.leaving).toBe("true");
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
