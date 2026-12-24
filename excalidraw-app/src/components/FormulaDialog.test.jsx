import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import FormulaDialog from "./FormulaDialog";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const fakeRender = vi.fn(async (latex) => {
  if (latex.includes("{") && !latex.includes("}"))
    throw new Error("Can't read this LaTeX: Missing close brace");
  return { svg: `<svg data-latex="${latex}"/>`, width: 10 * latex.length, height: 20 };
});

const setup = (props = {}) => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(
    <FormulaDialog
      theme="light"
      color="#1e1e1e"
      render={fakeRender}
      onSubmit={onSubmit}
      onCancel={onCancel}
      {...props}
    />,
  );
  return { onSubmit, onCancel, input: screen.getByRole("textbox", { name: /latex/i }) };
};

const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 250)));

describe("FormulaDialog", () => {
  it("previews what is typed and inserts it", async () => {
    const { onSubmit, input } = setup();
    expect(screen.getByRole("heading").textContent).toContain("Insert Formula");
    fireEvent.change(input, { target: { value: "x^2" } });
    await settle();
    expect(screen.getByRole("img", { name: /preview/i }).getAttribute("src")).toMatch(
      /^data:image\/svg\+xml/,
    );
    fireEvent.click(screen.getByRole("button", { name: "Insert" }));
    expect(onSubmit).toHaveBeenCalledWith("x^2", expect.objectContaining({ width: 30 }));
  });

  it("explains LaTeX it can't read and won't insert it", async () => {
    const { onSubmit, input } = setup();
    fireEvent.change(input, { target: { value: "\\frac{1" } });
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("Missing close brace");
    expect(screen.getByRole("button", { name: "Insert" }).disabled).toBe(true);
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("won't insert an empty formula", async () => {
    setup();
    await settle();
    expect(screen.getByRole("button", { name: "Insert" }).disabled).toBe(true);
  });

  it("edits an existing formula, and ⌘Enter applies", async () => {
    const { onSubmit, input } = setup({ initialLatex: "a+b" });
    expect(screen.getByRole("heading").textContent).toContain("Edit Formula");
    expect(input.value).toBe("a+b");
    fireEvent.change(input, { target: { value: "a+b+c" } });
    await settle();
    fireEvent.keyDown(input, { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith("a+b+c", expect.anything());
  });

  it("Escape and Cancel close it without changes", () => {
    const { onCancel, input } = setup();
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(2);
  });

  it("renders the preview in the formula's colour", async () => {
    const { input } = setup({ color: "#e03131" });
    fireEvent.change(input, { target: { value: "x" } });
    await settle();
    expect(fakeRender).toHaveBeenLastCalledWith("x", { color: "#e03131" });
  });

  it("⌘Z takes back what was typed and ⌘Y puts it back; the X closes it", () => {
    const { input, onCancel } = setup({ initialLatex: "x^2" });
    fireEvent.change(input, { target: { value: "x^2 + 1" } });
    fireEvent.keyDown(document.body, { key: "z", metaKey: true });
    expect(input.value).toBe("x^2");
    fireEvent.keyDown(document.body, { key: "y", metaKey: true });
    expect(input.value).toBe("x^2 + 1");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
