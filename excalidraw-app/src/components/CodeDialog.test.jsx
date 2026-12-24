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

describe("the code field keeps the cursor in sight", () => {
  // The field is as tall and wide as its text, in a box that scrolls. jsdom lays nothing out,
  // so the box is given a size here: 100 tall, 300 wide. Without a stylesheet a line is 24
  // high and a character 9.6 wide, and the numbers beside the code take no width.
  const sized = () => {
    const view = setup();
    const editor = document.querySelector(".code-editor");
    Object.defineProperty(editor, "clientHeight", { value: 100 });
    Object.defineProperty(editor, "clientWidth", { value: 300 });
    return { ...view, editor };
  };
  const typeAt = (field, value, at, direction = "none") => {
    // the field reports the cursor wherever the test last put it
    Object.defineProperty(field, "selectionStart", { value: at[0], configurable: true });
    Object.defineProperty(field, "selectionEnd", { value: at[1] ?? at[0], configurable: true });
    Object.defineProperty(field, "selectionDirection", { value: direction, configurable: true });
    fireEvent.change(field, { target: { value } });
  };
  const lines = (count, text = "x") => Array.from({ length: count }, () => text).join("\n");

  it("scrolls down to a cursor below what is shown, a line to spare under it", () => {
    const { code, editor } = sized();
    const text = lines(20);
    typeAt(code(), text, [text.length]);
    // line 20 starts 456 down: with its own height and a line to spare, 504 has to be in view
    expect(editor.scrollTop).toBe(404);
    expect(editor.scrollLeft).toBe(0);
  });

  it("scrolls back up to a cursor above what is shown, a line to spare over it", () => {
    const { code, editor } = sized();
    const text = lines(20);
    typeAt(code(), text, [text.length]);
    // now on the fifth line
    typeAt(code(), `${text} `, [9]);
    expect(editor.scrollTop).toBe(4 * 24 - 24);
    // and where it can already be seen, nothing moves
    typeAt(code(), `${text}  `, [11]);
    expect(editor.scrollTop).toBe(72);
  });

  it("scrolls sideways to a cursor past the right edge, and back to the start when it can be seen from there", () => {
    const { code, editor } = sized();
    const long = "y".repeat(100);
    typeAt(code(), long, [100]);
    // 100 characters in is 960 across; four more characters stay in sight to its right
    expect(editor.scrollLeft).toBeCloseTo(960 + 38.4 - 300, 5);
    // near the start again: the whole start of the line is shown
    typeAt(code(), `${long} `, [4]);
    expect(editor.scrollLeft).toBe(0);
  });

  it("scrolls back only as far as needed when the start can't be shown with the cursor", () => {
    const { code, editor } = sized();
    const long = "y".repeat(100);
    typeAt(code(), long, [100]);
    typeAt(code(), `${long} `, [50]);
    // 50 characters in is 480 across; four characters stay in sight to its left
    expect(editor.scrollLeft).toBeCloseTo(480 - 38.4, 5);
  });

  it("counts a tab as the four columns it is drawn as, and goes by the moving end of a selection", () => {
    const { code, editor } = sized();
    const text = `\t${"y".repeat(60)}`;
    typeAt(code(), text, [text.length]);
    expect(editor.scrollLeft).toBeCloseTo(64 * 9.6 + 38.4 - 300, 5);
    // selected backwards from the end to the fifth line: the cursor is at its start
    const tall = lines(20);
    typeAt(code(), tall, [8, tall.length], "backward");
    // the fifth line, 96 down, with a line to spare under it: not the last line, 456 down
    expect(editor.scrollTop).toBe(96 + 24 + 24 - 100);
  });

  it("leaves the box alone while the cursor is somewhere else", () => {
    const { code, editor, language } = sized();
    language().focus();
    const text = lines(20);
    typeAt(code(), text, [text.length]);
    expect(editor.scrollTop).toBe(0);
  });
});

describe("what the code field does with keys and pasted text", () => {
  const paste = (field, text) => fireEvent.paste(field, { clipboardData: { getData: () => text } });

  it("takes a pasted fence as its code and its language, and leaves plain text to the field", () => {
    const { code, language } = setup();
    paste(code(), "```python\nprint(1)\n```");
    expect(code().value).toBe("print(1)");
    expect(language().value).toBe("python");
    // a fence with no language named keeps the one chosen
    fireEvent.change(code(), { target: { value: "" } });
    paste(code(), "~~~\nplain\n~~~");
    expect(code().value).toBe("plain");
    expect(language().value).toBe("python");
    // not a fence: the field pastes it itself (nothing is put in from here)
    fireEvent.change(code(), { target: { value: "" } });
    paste(code(), "just text");
    expect(code().value).toBe("");
  });

  it("puts the cursor after what Tab or a paste put in", () => {
    // the cursor is placed on the next frame of the screen, once the new text is in the field
    const waiting = [];
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((run) => waiting.push(run));
    const nextFrame = () => waiting.splice(0).forEach((run) => run());
    const { code } = setup();
    fireEvent.change(code(), { target: { value: "ab" } });
    code().setSelectionRange(1, 1);
    fireEvent.keyDown(code(), { key: "Tab" });
    nextFrame();
    expect(code().value).toBe("a    b");
    expect([code().selectionStart, code().selectionEnd]).toEqual([5, 5]);
    // over a selection: it is replaced
    code().setSelectionRange(0, 5);
    paste(code(), "```\nZ\n```");
    nextFrame();
    expect(code().value).toBe("Zb");
    expect(code().selectionStart).toBe(1);
    vi.restoreAllMocks();
  });

  it("leaves ⇧Tab and a Tab in the language menu to move on as usual", () => {
    const { code, language } = setup();
    expect(fireEvent.keyDown(code(), { key: "Tab", shiftKey: true })).toBe(true);
    expect(fireEvent.keyDown(language(), { key: "Tab" })).toBe(true);
    expect(code().value).toBe("");
    // in the field it is taken, so the cursor doesn't leave
    expect(fireEvent.keyDown(code(), { key: "Tab" })).toBe(false);
  });

  it("won't insert code that is only blank space, and forgets a remembered language it doesn't know", () => {
    window.localStorage.setItem("codeBlockLanguage", "klingon");
    const { code, language, insert, onSubmit } = setup();
    expect(language().value).toBe("cpp");
    fireEvent.change(code(), { target: { value: "  \n " } });
    expect(insert().disabled).toBe(true);
    fireEvent.keyDown(code(), { key: "Enter", metaKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(window.localStorage.getItem("codeBlockLanguage")).toBe("klingon");
    fireEvent.change(language(), { target: { value: "sql" } });
    fireEvent.change(code(), { target: { value: "select 1" } });
    fireEvent.click(insert());
    expect(onSubmit.mock.calls[0][0]).toEqual({ source: "select 1", language: "sql" });
    expect(onSubmit.mock.calls[0][1].svg).toContain("select");
    expect(window.localStorage.getItem("codeBlockLanguage")).toBe("sql");
  });
});
