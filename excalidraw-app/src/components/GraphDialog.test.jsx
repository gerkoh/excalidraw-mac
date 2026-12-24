import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import GraphDialog from "./GraphDialog";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const setup = (props = {}) => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<GraphDialog theme="light" onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  const field = (name) => screen.getByLabelText(name);
  const type = (name, value) => fireEvent.change(field(name), { target: { value } });
  return {
    onSubmit,
    onCancel,
    field,
    type,
    insert: () => screen.getByRole("button", { name: /Insert|Apply/ }),
  };
};

describe("GraphDialog", () => {
  it("previews the functions typed and inserts them over the x range", () => {
    const { onSubmit, type, insert } = setup();
    expect(screen.getByRole("heading").textContent).toContain("Insert Graph");
    expect(insert().disabled).toBe(true);
    type("Functions", "y = x^2\n\nsin(x)");
    expect(screen.getByRole("img", { name: /preview/i }).getAttribute("src")).toMatch(
      /^data:image\/svg/,
    );
    fireEvent.click(insert());
    expect(onSubmit).toHaveBeenCalledWith(
      { functions: [{ expression: "y = x^2" }, { expression: "sin(x)" }], xRange: [-10, 10] },
      expect.objectContaining({ width: 480, height: 320 }),
    );
  });

  it("takes a y range only when both ends are given", () => {
    const { onSubmit, type, insert } = setup();
    type("Functions", "x");
    type("y from", "-2");
    expect(screen.getByRole("alert").textContent).toMatch(/both/);
    expect(insert().disabled).toBe(true);
    type("y to", "2");
    fireEvent.click(insert());
    expect(onSubmit.mock.calls[0][0].yRange).toEqual([-2, 2]);
  });

  it("explains a function it can't read", () => {
    const { type, insert } = setup();
    type("Functions", "x\nfoo(x)");
    expect(screen.getByRole("alert").textContent).toMatch(/Function 2.*foo/);
    expect(insert().disabled).toBe(true);
  });

  it("edits a graph, keeping each function's colour", () => {
    const plot = {
      functions: [{ expression: "x", color: "#e03131" }],
      xRange: [0, 5],
      yRange: [-1, 1],
    };
    const { onSubmit, field, type } = setup({ initialPlot: plot });
    expect(screen.getByRole("heading").textContent).toContain("Edit Graph");
    expect(field("Functions").value).toBe("x");
    expect(field("x from").value).toBe("0");
    expect(field("y to").value).toBe("1");
    type("Functions", "x^2");
    fireEvent.keyDown(field("Functions"), { key: "Enter", metaKey: true });
    expect(onSubmit.mock.calls[0][0]).toEqual({
      functions: [{ expression: "x^2", color: "#e03131" }],
      xRange: [0, 5],
      yRange: [-1, 1],
    });
  });

  it("Escape cancels", () => {
    const { onCancel, field } = setup();
    fireEvent.keyDown(field("Functions"), { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("⌘Z takes back a change in any field, one field's typing at a time, and ⌘Y does it again", () => {
    const { field, type } = setup();
    const key = (options) => fireEvent.keyDown(document.body, { metaKey: true, ...options });
    type("Functions", "x");
    type("Functions", "x^2");
    type("x to", "5");
    key({ key: "z" });
    expect(field("x to").value).toBe("10");
    expect(field("Functions").value).toBe("x^2");
    key({ key: "z" });
    expect(field("Functions").value).toBe("");
    key({ key: "y" });
    expect(field("Functions").value).toBe("x^2");
    key({ key: "z", shiftKey: true });
    expect(field("x to").value).toBe("5");
  });

  it("gives the room to the graph when it fills the window, until the divider is dragged", () => {
    setup();
    const sheet = () => screen.getByRole("dialog");
    fireEvent.click(screen.getByRole("button", { name: "Fill the window" }));
    expect(sheet().className).toContain("sheet-grow-preview");
    fireEvent.keyDown(screen.getByRole("separator"), { key: "ArrowUp" });
    expect(sheet().className).not.toContain("sheet-grow-preview");
    fireEvent.doubleClick(screen.getByRole("separator"));
    expect(sheet().className).toContain("sheet-grow-preview");
  });
});
