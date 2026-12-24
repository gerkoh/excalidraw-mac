import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

// Excalidraw's menu draws only inside its editor: here each part is a plain element, so what
// is put in the menu, in what order and with what it does, can be read off
vi.mock("@excalidraw/excalidraw", () => {
  const part = (name) => {
    const Part = () => <li data-part={name} />;
    return Part;
  };
  const MainMenu = ({ children }) => <ul>{children}</ul>;
  MainMenu.Item = ({ children, onSelect, shortcut, icon }) => (
    <li>
      <button type="button" onClick={onSelect} data-shortcut={shortcut}>
        {icon}
        {children}
      </button>
    </li>
  );
  MainMenu.Separator = part("separator");
  MainMenu.Group = ({ title, children }) => (
    <li data-part="group" title={title}>
      <ul>{children}</ul>
    </li>
  );
  MainMenu.DefaultItems = Object.fromEntries(
    [
      "SaveAsImage",
      "SearchMenu",
      "Help",
      "ClearCanvas",
      "Socials",
      "ToggleTheme",
      "ChangeCanvasBackground",
    ].map((name) => [name, part(name)]),
  );
  return { MainMenu };
});

const { default: CanvasMenu } = await import("./CanvasMenu");

describe("CanvasMenu", () => {
  afterEach(cleanup);
  const menu = (props = {}) => {
    const actions = { onToggleSlides: vi.fn(), onToggleSlideLinks: vi.fn(), onPresent: vi.fn() };
    const view = render(
      <CanvasMenu slidesShown={false} slideLinksShown={false} {...actions} {...props} />,
    );
    return { ...view, actions };
  };
  const items = () => screen.getAllByRole("button").map((button) => button.textContent);

  it("puts the slides on top of Excalidraw's own menu, which follows in its usual order", () => {
    const { container } = menu();
    expect(items()).toEqual(["Show Slides", "Present Slides"]);
    expect([...container.querySelectorAll("[data-part]")].map((each) => each.dataset.part)).toEqual(
      [
        "separator",
        "SaveAsImage",
        "SearchMenu",
        "Help",
        "ClearCanvas",
        "separator",
        "group",
        "Socials",
        "separator",
        "ToggleTheme",
        "ChangeCanvasBackground",
      ],
    );
    expect(container.querySelector('[data-part="group"]').title).toBe("Excalidraw links");
    // each of its own items has a picture beside it, and the keys that do the same
    expect(container.querySelectorAll("button svg")).toHaveLength(2);
    expect(screen.getByText("Show Slides").dataset.shortcut).toBe("Ctrl+Cmd+S");
    expect(screen.getByText("Present Slides").dataset.shortcut).toBe("Cmd+Option+P");
  });

  it("offers the slide links only while the slides are shown, and says what each would do now", () => {
    menu({ slidesShown: true });
    expect(items()).toEqual(["Hide Slides", "Show Slide Links", "Present Slides"]);
    cleanup();
    menu({ slidesShown: true, slideLinksShown: true });
    expect(items()).toEqual(["Hide Slides", "Hide Slide Links", "Present Slides"]);
    cleanup();
    // links left on from before don't bring the item back without the panel
    menu({ slidesShown: false, slideLinksShown: true });
    expect(items()).toEqual(["Show Slides", "Present Slides"]);
  });

  // The measuring tool counts this as adding nothing: none of the breaks it makes swaps one
  // item's action for another's. Wiring an item to the wrong action is the mistake a person
  // would make here, so it is kept.
  it("does what each item says when it is chosen", () => {
    const { actions } = menu({ slidesShown: true });
    fireEvent.click(screen.getByText("Hide Slides"));
    expect(actions.onToggleSlides).toHaveBeenCalledTimes(1);
    expect(actions.onPresent).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Show Slide Links"));
    expect(actions.onToggleSlideLinks).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText("Present Slides"));
    expect(actions.onPresent).toHaveBeenCalledTimes(1);
    expect(actions.onToggleSlides).toHaveBeenCalledTimes(1);
  });
});
