import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { cases } from "../../../test/cases.js";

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

// One slide at a time: its menu, the keys, renaming and dragging it to another place.
describe("SlidesPanel: one slide", () => {
  const named = ["a", "b", "c", "d"].map((id) => ({ id, name: id, skipped: false, section: null }));
  let frames;
  beforeEach(() => {
    window.electronAPI = { showSlideMenu: vi.fn(async () => null) };
    frames = [];
    // jsdom knows of no pointer to hold on to: the panel asks for it, and here that is all
    window.Element.prototype.setPointerCapture = () => {};
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => frames.push(run));
    vi.spyOn(window, "cancelAnimationFrame").mockImplementation(() => {
      frames = [];
    });
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    delete window.Element.prototype.setPointerCapture;
    delete window.electronAPI;
  });

  const open = (slides = named, currentId = "a", props = {}) => {
    const actions = Object.fromEntries(
      [
        "show",
        "add",
        "duplicate",
        "move",
        "remove",
        "removeMany",
        "rename",
        "setSkipped",
        "setManySkipped",
        "group",
        "startSection",
        "renameSection",
        "setSectionSkipped",
        "addSectionTitle",
        "tidy",
      ].map((name) => [name, vi.fn()]),
    );
    const on = { onPresent: vi.fn(), onFocusCanvas: vi.fn(), onCanvasKey: vi.fn() };
    const view = render(
      <SlidesPanel
        api={{}}
        active
        theme="light"
        slides={slides}
        currentId={currentId}
        canWrap={false}
        actions={actions}
        onPresentFromStart={() => {}}
        onHide={() => {}}
        {...on}
        {...props}
      />,
    );
    const list = document.querySelector(".slides-list");
    const row = (id) => document.querySelector(`[data-slide="${id}"]`);
    // each row 50 high, one under the other, in a list 200 high: jsdom lays nothing out
    if (list) {
      list.getBoundingClientRect = () => ({ top: 0, bottom: 200, height: 200 });
      slides.forEach((slide, at) => {
        row(slide.id).getBoundingClientRect = () => ({
          top: at * 50,
          bottom: at * 50 + 50,
          height: 50,
        });
      });
    }
    const choose = async (id, choice) => {
      window.electronAPI.showSlideMenu.mockResolvedValueOnce(choice);
      await act(async () => {
        fireEvent.contextMenu(row(id));
      });
    };
    const key = (name, more = {}) =>
      fireEvent.keyDown(list ?? document.body, { key: name, ...more });
    return { actions, list, row, choose, key, ...on, ...view };
  };

  cases([
    { choice: "present", did: ({ onPresent }) => expect(onPresent).toHaveBeenCalledWith("b") },
    { choice: "add-after", did: ({ actions }) => expect(actions.add).toHaveBeenCalledWith("b") },
    {
      choice: "duplicate",
      did: ({ actions }) => expect(actions.duplicate).toHaveBeenCalledWith("b"),
    },
    {
      choice: "toggle-skip",
      did: ({ actions }) => expect(actions.setSkipped).toHaveBeenCalledWith("b", true),
    },
    { choice: "delete", did: ({ actions }) => expect(actions.remove).toHaveBeenCalledWith("b") },
    {
      choice: "start-section",
      did: ({ actions }) => {
        expect(actions.startSection).toHaveBeenCalledWith("b", "Section");
      },
    },
    {
      choice: "rename",
      did: ({ row }) =>
        expect(row("b").querySelector("input").getAttribute("aria-label")).toBe("Slide name"),
    },
  ])("does $choice from a slide's menu, having gone to that slide", async ({ choice, did }) => {
    const view = open();
    await view.choose("b", choice);
    expect(view.actions.show).toHaveBeenCalledWith("b");
    expect(window.electronAPI.showSlideMenu).toHaveBeenCalledWith({ skipped: false });
    did(view);
    cleanup();
  });

  it("offers to include a skipped slide again", async () => {
    const slides = named.map((slide) => (slide.id === "b" ? { ...slide, skipped: true } : slide));
    const { choose, actions, row } = open(slides);
    expect(row("b").textContent).toContain("Skipped · b");
    expect(row("b").getAttribute("aria-label")).toBe("Slide 2: b, skipped");
    await choose("b", "toggle-skip");
    expect(window.electronAPI.showSlideMenu).toHaveBeenCalledWith({ skipped: true });
    expect(actions.setSkipped).toHaveBeenCalledWith("b", false);
  });

  it("renames from the field: Enter keeps what was typed, Escape leaves the name", async () => {
    const { row, actions, list } = open();
    fireEvent.doubleClick(row("c"));
    const field = () => row("c").querySelector("input");
    expect(field().value).toBe("c");
    fireEvent.change(field(), { target: { value: "Third" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(actions.rename).toHaveBeenCalledWith("c", "Third");
    expect(field()).toBeNull();
    expect(document.activeElement).toBe(list);
    // Escape gives the field up
    fireEvent.doubleClick(row("c"));
    fireEvent.change(field(), { target: { value: "Nope" } });
    fireEvent.keyDown(field(), { key: "Escape" });
    expect(actions.rename).toHaveBeenCalledTimes(1);
    expect(field()).toBeNull();
    // clicking away keeps it, like Enter
    fireEvent.doubleClick(row("c"));
    fireEvent.change(field(), { target: { value: "Kept" } });
    fireEvent.blur(field());
    expect(actions.rename).toHaveBeenLastCalledWith("c", "Kept");
  });

  cases([
    { name: "↓ goes to the next slide", key: ["ArrowDown"], from: "b", did: ["show", "c"] },
    { name: "↑ goes to the one before", key: ["ArrowUp"], from: "b", did: ["show", "a"] },
    { name: "↑ on the first stays on it", key: ["ArrowUp"], from: "a", did: ["show", "a"] },
    { name: "↓ on the last stays on it", key: ["ArrowDown"], from: "d", did: ["show", "d"] },
    {
      name: "↓ with no slide current starts at the first",
      key: ["ArrowDown"],
      from: null,
      did: ["show", "a"],
    },
    { name: "Home goes to the first", key: ["Home"], from: "c", did: ["show", "a"] },
    { name: "End goes to the last", key: ["End"], from: "b", did: ["show", "d"] },
    {
      name: "⌥↓ moves the slide one place down",
      key: ["ArrowDown", { altKey: true }],
      from: "b",
      did: ["move", "b", 2],
    },
    {
      name: "⌥↑ moves it one place up",
      key: ["ArrowUp", { altKey: true }],
      from: "b",
      did: ["move", "b", 0],
    },
    { name: "⌫ removes it", key: ["Backspace"], from: "b", did: ["remove", "b"] },
    { name: "Delete removes it", key: ["Delete"], from: "b", did: ["remove", "b"] },
    { name: "⌘D duplicates it", key: ["d", { metaKey: true }], from: "b", did: ["duplicate", "b"] },
  ])("$name", ({ key: [name, more], from, did: [action, ...given] }) => {
    const { key, actions } = open(named, from);
    expect(key(name, more)).toBe(false);
    expect(actions[action]).toHaveBeenCalledWith(...given);
    const all = ["show", "move", "remove", "duplicate"].flatMap((each) => actions[each].mock.calls);
    expect(all).toHaveLength(1);
    cleanup();
  });

  it("hands the keys that belong to the canvas to the canvas", () => {
    const { key, onFocusCanvas, onCanvasKey, actions } = open(named, "b");
    // ⌘Z undoes in the drawing, without the focus leaving the list
    expect(key("z", { metaKey: true })).toBe(false);
    expect(onCanvasKey).toHaveBeenCalledTimes(1);
    expect(onFocusCanvas).not.toHaveBeenCalled();
    // a tool's key picks the tool: the focus goes to the canvas with it
    expect(key("r")).toBe(false);
    expect(onFocusCanvas).toHaveBeenCalledTimes(1);
    expect(onCanvasKey).toHaveBeenCalledTimes(2);
    // Escape with nothing picked goes back to the canvas
    key("Escape");
    expect(onFocusCanvas).toHaveBeenCalledTimes(2);
    // keys that mean nothing here are left for whoever wants them
    expect(key("F5")).toBe(true);
    expect(key("ArrowDown", { ctrlKey: true })).toBe(true);
    expect(key("r", { altKey: true })).toBe(true);
    expect(actions.show).not.toHaveBeenCalled();
  });

  it("opens the name field with Enter, and does nothing with keys when there are no slides", () => {
    const { key, row } = open(named, "b");
    key("Enter");
    expect(row("b").querySelector("input")).not.toBeNull();
    cleanup();
    const empty = open([], null);
    expect(empty.key("ArrowDown")).toBe(true);
    expect(empty.key("Enter")).toBe(true);
    expect(empty.actions.show).not.toHaveBeenCalled();
  });

  it("gives the keyboard to the canvas when the last slide is deleted", () => {
    const view = open([named[0]], "a");
    expect(view.onFocusCanvas).not.toHaveBeenCalled();
    const props = {
      api: {},
      active: true,
      theme: "light",
      currentId: null,
      canWrap: false,
      actions: view.actions,
      onPresentFromStart: () => {},
      onHide: () => {},
      onPresent: view.onPresent,
      onFocusCanvas: view.onFocusCanvas,
      onCanvasKey: view.onCanvasKey,
    };
    view.rerender(<SlidesPanel {...props} slides={[]} />);
    expect(view.onFocusCanvas).toHaveBeenCalledTimes(1);
  });

  describe("dragging a slide to another place", () => {
    const press = (row, y, more = {}) =>
      fireEvent.pointerDown(row, { button: 0, clientY: y, ...more });
    const drag = (row, y) => act(() => fireEvent.pointerMove(row, { clientY: y }));
    const drop = (row, y) => act(() => fireEvent.pointerUp(row, { button: 0, clientY: y }));
    const dropLine = () =>
      [...document.querySelectorAll("[data-drop]")].map((item) => [
        item.dataset.slide,
        item.dataset.drop,
      ]);

    it("lifts the slide once the pointer has moved a little, and shows where it would land", async () => {
      const { row, actions } = open();
      press(row("a"), 25);
      // three pixels is still a click
      await drag(row("a"), 28);
      expect(row("a").hasAttribute("data-lifted")).toBe(false);
      // past the middle of the third slide: it would land before the fourth
      await drag(row("a"), 130);
      expect(row("a").hasAttribute("data-lifted")).toBe(true);
      expect(row("a").style.transform).toBe("translateY(105px)");
      expect(dropLine()).toEqual([["d", "before"]]);
      await drop(row("a"), 130);
      // three slides were above the line, and it was one of them
      expect(actions.move).toHaveBeenCalledWith("a", 2);
      expect(actions.show).not.toHaveBeenCalled();
      expect(row("a").hasAttribute("data-lifted")).toBe(false);
      expect(dropLine()).toEqual([]);
    });

    it("lands after the last slide, and before an earlier one when dragged up", async () => {
      const { row, actions } = open();
      press(row("b"), 75);
      await drag(row("b"), 190);
      expect(dropLine()).toEqual([["d", "after"]]);
      await drop(row("b"), 190);
      expect(actions.move).toHaveBeenLastCalledWith("b", 3);
      press(row("d"), 175);
      await drag(row("d"), 10);
      expect(dropLine()).toEqual([["a", "before"]]);
      await drop(row("d"), 10);
      expect(actions.move).toHaveBeenLastCalledWith("d", 0);
    });

    it("shows no line and moves nothing when it is let go where it already is", async () => {
      const { row, actions } = open();
      press(row("b"), 75);
      await drag(row("b"), 60);
      expect(row("b").hasAttribute("data-lifted")).toBe(true);
      expect(dropLine()).toEqual([]);
      await drag(row("b"), 110);
      expect(dropLine()).toEqual([]);
      await drop(row("b"), 110);
      expect(actions.move).not.toHaveBeenCalled();
    });

    it("follows the pointer frame by frame, and scrolls the list when held near an edge", async () => {
      const { row, list } = open();
      press(row("a"), 25);
      await drag(row("a"), 100);
      // the pointer goes on without the slide under it: the next frame catches up
      fireEvent.pointerMove(row("a"), { clientY: 190 });
      list.scrollTop = 0;
      await act(async () => frames.shift()());
      expect(list.scrollTop).toBe(10);
      expect(dropLine()).toEqual([["d", "after"]]);
      fireEvent.pointerMove(row("a"), { clientY: 5 });
      await act(async () => frames.shift()());
      expect(list.scrollTop).toBe(0);
    });

    it("is given up with Escape, or when the pointer is taken away", async () => {
      const { row, actions } = open();
      press(row("a"), 25);
      await drag(row("a"), 130);
      const escape = new window.KeyboardEvent("keydown", {
        key: "Escape",
        bubbles: true,
        cancelable: true,
      });
      await act(async () => {
        window.dispatchEvent(escape);
      });
      expect(row("a").hasAttribute("data-lifted")).toBe(false);
      await drop(row("a"), 130);
      expect(actions.move).not.toHaveBeenCalled();
      press(row("a"), 25);
      await drag(row("a"), 130);
      await act(async () => {
        fireEvent.pointerCancel(row("a"));
      });
      expect(row("a").hasAttribute("data-lifted")).toBe(false);
      expect(actions.move).not.toHaveBeenCalled();
    });

    it("doesn't start from the right button, a control-click, the only slide or a name being typed", async () => {
      const { row, actions } = open();
      for (const how of [{ button: 2 }, { ctrlKey: true }]) {
        fireEvent.pointerDown(row("a"), { button: 0, clientY: 25, ...how });
        await drag(row("a"), 130);
        expect(row("a").hasAttribute("data-lifted")).toBe(false);
      }
      fireEvent.doubleClick(row("b"));
      press(row("b"), 75);
      await drag(row("b"), 190);
      expect(row("b").hasAttribute("data-lifted")).toBe(false);
      expect(actions.move).not.toHaveBeenCalled();
      cleanup();
      const one = open([named[0]]);
      press(one.row("a"), 25);
      await drag(one.row("a"), 130);
      expect(one.row("a").hasAttribute("data-lifted")).toBe(false);
    });
  });
});

describe("SlidesPanel: sections", () => {
  const inSections = [
    { id: "a", name: "a", skipped: false, section: "Intro" },
    { id: "b", name: "b", skipped: false, section: "Intro" },
    { id: "c", name: "c", skipped: true, section: "End" },
  ];
  beforeEach(() => {
    window.electronAPI = { showSlideMenu: vi.fn(async () => null) };
  });
  afterEach(() => {
    cleanup();
    delete window.electronAPI;
  });
  const open = () => {
    const actions = Object.fromEntries(
      ["show", "addSectionTitle", "setSectionSkipped", "renameSection", "tidy"].map((name) => [
        name,
        vi.fn(),
      ]),
    );
    render(
      <SlidesPanel
        api={{}}
        active
        theme="light"
        slides={inSections}
        currentId="a"
        canWrap={false}
        actions={actions}
        onPresent={() => {}}
        onPresentFromStart={() => {}}
        onHide={() => {}}
        onFocusCanvas={() => {}}
        onCanvasKey={() => {}}
      />,
    );
    const headings = () => [...document.querySelectorAll(".slides-section")];
    const choose = async (at, choice) => {
      window.electronAPI.showSlideMenu.mockResolvedValueOnce(choice);
      await act(async () => {
        fireEvent.contextMenu(headings()[at]);
      });
    };
    return { actions, headings, choose };
  };

  it("puts a heading over the first slide of each section", () => {
    const { headings } = open();
    expect(headings().map((heading) => heading.textContent)).toEqual(
      expect.arrayContaining([expect.stringContaining("Intro"), expect.stringContaining("End")]),
    );
    expect(headings()).toHaveLength(2);
    expect(headings()[1].hasAttribute("data-skipped")).toBe(true);
    expect(headings()[0].hasAttribute("data-skipped")).toBe(false);
  });

  cases([
    { choice: "add-title", did: ["addSectionTitle", "a"] },
    { choice: "toggle-skip", did: ["setSectionSkipped", "a", true] },
    { choice: "remove", did: ["renameSection", "a", ""] },
  ])(
    "does $choice from a section's menu, for the whole section",
    async ({ choice, did: [action, ...given] }) => {
      const { choose, actions } = open();
      await choose(0, choice);
      expect(window.electronAPI.showSlideMenu).toHaveBeenCalledWith({
        section: { skipped: false, hasTitle: false },
      });
      expect(actions[action]).toHaveBeenCalledWith(...given);
      cleanup();
    },
  );

  it("includes a skipped section again from its menu, and names one from the menu or a double click", async () => {
    const { choose, actions, headings } = open();
    await choose(1, "toggle-skip");
    expect(window.electronAPI.showSlideMenu).toHaveBeenLastCalledWith({
      section: { skipped: true, hasTitle: false },
    });
    expect(actions.setSectionSkipped).toHaveBeenCalledWith("c", false);
    await choose(0, "rename");
    const field = () => headings()[0].querySelector("input");
    expect(field().getAttribute("aria-label")).toBe("Section name");
    expect(field().value).toBe("Intro");
    fireEvent.change(field(), { target: { value: "Opening" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(actions.renameSection).toHaveBeenCalledWith("a", "Opening");
    fireEvent.doubleClick(headings()[1]);
    expect(headings()[1].querySelector("input").value).toBe("End");
  });
});
