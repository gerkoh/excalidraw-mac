import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import CodeDialog from "./CodeDialog";

beforeEach(() => window.localStorage.clear());
afterEach(cleanup);

const setup = (props = {}) => {
  const onSubmit = vi.fn();
  const onCancel = vi.fn();
  render(<CodeDialog theme="light" onSubmit={onSubmit} onCancel={onCancel} {...props} />);
  const code = () => screen.getByLabelText("Code");
  const language = () => screen.getByLabelText("Language");
  return {
    onSubmit,
    onCancel,
    code,
    language,
    type: (value) => fireEvent.change(code(), { target: { value } }),
    insert: () => screen.getByRole("button", { name: /Insert|Apply/ }),
  };
};

describe("CodeDialog", () => {
  it("starts in C++, colours and numbers the code typed and inserts it with its language", () => {
    const { onSubmit, type, insert, language } = setup();
    expect(screen.getByRole("heading").textContent).toContain("Insert Code Block");
    expect(language().value).toBe("cpp");
    expect(insert().disabled).toBe(true);
    type("int main() {}\nreturn 0;");
    // the field is its own preview: the code painted in its colours, its lines numbered
    const painted = document.querySelector(".code-editor pre");
    expect(painted.textContent).toBe("int main() {}return 0;");
    expect([...painted.querySelectorAll("span")].some((span) => span.style.color !== "")).toBe(
      true,
    );
    expect(document.querySelector(".code-editor-gutter").textContent).toBe("12");
    expect(screen.queryByRole("img")).toBeNull();
    expect(screen.queryByRole("separator")).toBeNull();
    fireEvent.click(insert());
    expect(onSubmit).toHaveBeenCalledWith(
      { source: "int main() {}\nreturn 0;", language: "cpp" },
      expect.objectContaining({ svg: expect.stringContaining("<svg") }),
    );
  });

  it("remembers the language last inserted for the next new block", () => {
    const first = setup();
    fireEvent.change(first.language(), { target: { value: "markdown" } });
    first.type("# Notes");
    fireEvent.click(first.insert());
    cleanup();
    expect(setup().language().value).toBe("markdown");
  });

  it("pasting a Markdown fence keeps the code and picks its language", () => {
    const { code, language } = setup();
    fireEvent.paste(code(), {
      clipboardData: { getData: () => "```md\n# Title\n```" },
    });
    expect(code().value).toBe("# Title");
    expect(language().value).toBe("markdown");
  });

  it("Tab indents instead of leaving the field, and ⌘Enter inserts", () => {
    const { code, onSubmit } = setup();
    fireEvent.keyDown(code(), { key: "Tab" });
    expect(code().value).toBe("    ");
    fireEvent.change(code(), { target: { value: "    x" } });
    fireEvent.keyDown(code(), { key: "Enter", metaKey: true });
    expect(onSubmit).toHaveBeenCalledWith({ source: "    x", language: "cpp" }, expect.anything());
  });

  it("edits a block in its own language, and Escape cancels", () => {
    const { code, language, onCancel } = setup({
      initialCode: { source: "SELECT 1;", language: "sql" },
    });
    expect(screen.getByRole("heading").textContent).toContain("Edit Code Block");
    expect(code().value).toBe("SELECT 1;");
    expect(language().value).toBe("sql");
    expect(screen.getByRole("button", { name: "Apply" }).disabled).toBe(false);
    fireEvent.keyDown(code(), { key: "Escape" });
    expect(onCancel).toHaveBeenCalled();
  });

  it("⌘Z takes back typing, an indent and a pasted fence; ⇧⌘Z and ⌘Y do them again", () => {
    const { code, language, type } = setup();
    const key = (options) => fireEvent.keyDown(document.body, { metaKey: true, ...options });
    type("x");
    fireEvent.keyDown(code(), { key: "Tab" });
    const indented = code().value;
    code().setSelectionRange(0, indented.length);
    fireEvent.paste(code(), { clipboardData: { getData: () => "```md\n# Title\n```" } });
    expect(code().value).toBe("# Title");
    expect(language().value).toBe("markdown");
    // the paste and the language it picked go back together
    key({ key: "z" });
    expect(code().value).toBe(indented);
    expect(language().value).toBe("cpp");
    key({ key: "z" });
    expect(code().value).toBe("x");
    key({ key: "z" });
    expect(code().value).toBe("");
    key({ key: "y" });
    expect(code().value).toBe("x");
    // the cursor is left where the step changed the text, not at the end of the field
    expect(code().selectionStart).toBe(1);
    key({ key: "z", shiftKey: true });
    expect(code().value).toBe(indented);
    key({ key: "y" });
    expect(code().value).toBe("# Title");
    expect(language().value).toBe("markdown");
  });

  it("fills the window and closes from the X, remembered apart from the table's", () => {
    const first = setup({ initialCode: { source: "SELECT 1;", language: "sql" } });
    const backdrop = () => document.querySelector(".formula-dialog-backdrop");
    fireEvent.click(screen.getByRole("button", { name: "Fill the window" }));
    expect(backdrop().className).toContain("sheet-full");
    expect(window.localStorage.getItem("codeDialogExpanded")).toBe("true");
    expect(window.localStorage.getItem("tableDialogExpanded")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(first.onCancel).toHaveBeenCalledTimes(1);
    expect(first.onSubmit).not.toHaveBeenCalled();
    cleanup();
    setup();
    expect(backdrop().className).toContain("sheet-full");
  });
});
