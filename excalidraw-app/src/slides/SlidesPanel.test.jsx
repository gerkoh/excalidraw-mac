import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";

vi.mock("./useThumbnails", () => ({ default: () => new Map() }));
const { default: SlidesPanel } = await import("./SlidesPanel");

const deck = ["a", "b", "c", "d"].map((id) => ({ id, name: id, skipped: false, section: null }));

const setup = (slides = deck, currentId = "a") => {
  const onCanvasKey = vi.fn();
  const actions = {
    show: vi.fn(),
    remove: vi.fn(),
    removeMany: vi.fn(),
    setManySkipped: vi.fn(),
    group: vi.fn(),
    setSkipped: vi.fn(),
    tidy: vi.fn(),
  };
  render(
    <SlidesPanel
      api={{}}
      active
      theme="light"
      slides={slides}
      currentId={currentId}
      canWrap={false}
      actions={actions}
      onPresent={() => {}}
      onPresentFromStart={() => {}}
      onHide={() => {}}
      onFocusCanvas={() => {}}
      onCanvasKey={onCanvasKey}
    />,
  );
  const row = (id) => document.querySelector(`[data-slide="${id}"]`);
  const click = (id, keys = {}) => {
    fireEvent.pointerDown(row(id), { button: 0, clientY: 0, ...keys });
    fireEvent.pointerUp(row(id), { button: 0, clientY: 0, ...keys });
  };
  const picked = () =>
    [...document.querySelectorAll('.slide[aria-selected="true"]')].map(
      (item) => item.dataset.slide,
    );
  const menu = async (id) => {
    await act(async () => {
      fireEvent.contextMenu(row(id));
    });
  };
  return {
    actions,
    click,
    picked,
    menu,
    onCanvasKey,
    list: document.querySelector(".slides-list"),
  };
};

describe("SlidesPanel: several slides at once", () => {
  beforeEach(() => {
    window.electronAPI = { showSlideMenu: vi.fn(async () => null) };
  });
  afterEach(() => {
    cleanup();
    delete window.electronAPI;
  });

  it("picks with ⌘-click and ⇧-click, and a plain click is one slide again", () => {
    const { actions, click, picked } = setup();
    click("c", { metaKey: true });
    expect(picked()).toEqual(["a", "c"]);
    click("d", { shiftKey: true });
    expect(picked()).toEqual(["c", "d"]);
    expect(actions.show).not.toHaveBeenCalled();
    click("b");
    expect(actions.show).toHaveBeenCalledWith("b");
  });

  it("goes to the slide that is left when a ⌘-click leaves one", () => {
    const { actions, click, picked } = setup();
    click("c", { metaKey: true });
    click("a", { metaKey: true });
    expect(actions.show).toHaveBeenCalledWith("c");
    expect(picked()).toEqual(["a"]);
  });

  it("skips, groups and deletes the picked slides from their menu", async () => {
    const { actions, click, menu } = setup();
    click("c", { shiftKey: true });
    window.electronAPI.showSlideMenu.mockResolvedValueOnce("toggle-skip");
    await menu("b");
    expect(window.electronAPI.showSlideMenu).toHaveBeenLastCalledWith({
      count: 3,
      allSkipped: false,
    });
    expect(actions.setManySkipped).toHaveBeenCalledWith(["a", "b", "c"], true);
    window.electronAPI.showSlideMenu.mockResolvedValueOnce("delete");
    await menu("b");
    expect(actions.removeMany).toHaveBeenCalledWith(["a", "b", "c"]);
    window.electronAPI.showSlideMenu.mockResolvedValueOnce("group");
    await menu("b");
    expect(actions.group).toHaveBeenCalledWith(["a", "b", "c"], "Section");
  });

  it("undoes a section just made with ⌘Z in its untouched name field, not once typed in", async () => {
    const sectioned = deck.map((slide) => ({
      ...slide,
      section: slide.id < "c" ? "Section" : null,
    }));
    const { click, menu, onCanvasKey } = setup(sectioned);
    click("b", { shiftKey: true });
    window.electronAPI.showSlideMenu.mockResolvedValueOnce("group");
    await menu("a");
    const field = () => document.querySelector(".slide-name-field");
    fireEvent.change(field(), { target: { value: "Intro" } });
    fireEvent.keyDown(field(), { key: "z", metaKey: true });
    expect(onCanvasKey).not.toHaveBeenCalled();
    fireEvent.change(field(), { target: { value: "Section" } });
    fireEvent.keyDown(field(), { key: "z", metaKey: true });
    expect(onCanvasKey).toHaveBeenCalledTimes(1);
    expect(field()).toBeNull();
  });

  it("offers to include slides that are all skipped", async () => {
    const slides = deck.map((slide) => ({ ...slide, skipped: slide.id !== "d" }));
    const { actions, click, menu } = setup(slides);
    click("b", { shiftKey: true });
    window.electronAPI.showSlideMenu.mockResolvedValueOnce("toggle-skip");
    await menu("a");
    expect(window.electronAPI.showSlideMenu).toHaveBeenLastCalledWith({
      count: 2,
      allSkipped: true,
    });
    expect(actions.setManySkipped).toHaveBeenCalledWith(["a", "b"], false);
  });

  it("gives a slide outside the pick its own menu", async () => {
    const { actions, click, menu } = setup();
    click("b", { shiftKey: true });
    await menu("d");
    expect(actions.show).toHaveBeenCalledWith("d");
    expect(window.electronAPI.showSlideMenu).toHaveBeenLastCalledWith({ skipped: false });
  });

  it("extends with ⇧↓, picks all with ⌘A and deletes the pick with ⌫", () => {
    const { actions, picked, list } = setup(deck, "b");
    fireEvent.keyDown(list, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(list, { key: "ArrowDown", shiftKey: true });
    expect(picked()).toEqual(["b", "c", "d"]);
    fireEvent.keyDown(list, { key: "ArrowUp", shiftKey: true });
    expect(picked()).toEqual(["b", "c"]);
    fireEvent.keyDown(list, { key: "Backspace" });
    expect(actions.removeMany).toHaveBeenCalledWith(["b", "c"]);
    fireEvent.keyDown(list, { key: "a", metaKey: true });
    expect(picked()).toEqual(["a", "b", "c", "d"]);
    fireEvent.keyDown(list, { key: "Escape" });
    expect(picked()).toEqual(["b"]);
  });

  it("tidies the deck from the Tidy button", () => {
    const { actions } = setup();
    fireEvent.click(
      [...document.querySelectorAll("button")].find((button) => button.textContent === "Tidy"),
    );
    expect(actions.tidy).toHaveBeenCalledTimes(1);
  });
});
