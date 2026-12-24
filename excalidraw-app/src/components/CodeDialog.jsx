import { useEffect, useMemo, useRef } from "react";
import { CODE_LANGUAGES, renderCode, unfence } from "../code/codeBlock.js";
import useUndoCaret from "../hooks/useUndoCaret.js";
import useDraftHistory from "../table/useDraftHistory.js";
import EditorSheet from "./EditorSheet.jsx";
import "./FormulaDialog.css";

const svgDataURL = (svg) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
const INDENT = "    ";
// the language a new block starts in: the one last inserted, else C++
const LANGUAGE_KEY = "codeBlockLanguage";
const lastLanguage = () => {
  const saved = window.localStorage?.getItem(LANGUAGE_KEY);
  return CODE_LANGUAGES.some(({ id }) => id === saved) ? saved : "cpp";
};

// Type or paste code, pick its language, see it highlighted, insert it (or apply an edit).
// Tab indents, ⌘Enter applies, Escape cancels. Pasting a Markdown fence (```cpp … ```) keeps
// just the code and picks its language. ⌘Z takes back a change (typing, an indent, a paste, the
// language) and ⇧⌘Z or ⌘Y does it again: the field's own undo loses its place whenever the
// text is changed for it.
export default function CodeDialog({ theme, initialCode = null, onSubmit, onCancel }) {
  const editing = initialCode !== null;
  const history = useDraftHistory({
    source: initialCode?.source ?? "",
    language: initialCode?.language ?? lastLanguage(),
  });
  const { value: draft, set: setDraft } = history;
  const { source, language } = draft;
  const inputRef = useRef(null);
  const markCaret = useUndoCaret(inputRef, source);
  const undo = () => {
    markCaret();
    history.undo();
  };
  const redo = () => {
    markCaret();
    history.redo();
  };
  useEffect(() => inputRef.current?.focus(), []);

  // highlighting is quick, so it follows every keystroke
  const preview = useMemo(() => {
    if (source.trim() === "") return {};
    try {
      return { rendered: renderCode(source, { language }) };
    } catch (error) {
      return { error: error.message };
    }
  }, [source, language]);

  const submit = () => {
    if (!preview.rendered) return;
    window.localStorage?.setItem(LANGUAGE_KEY, language);
    onSubmit({ source, language }, preview.rendered);
  };

  // replaces the selection with text, leaving the cursor after it
  const insertText = (text, also = {}) => {
    const input = inputRef.current;
    const { selectionStart: start, selectionEnd: end } = input;
    setDraft({ ...draft, ...also, source: source.slice(0, start) + text + source.slice(end) });
    window.requestAnimationFrame(() =>
      input.setSelectionRange(start + text.length, start + text.length),
    );
  };

  const onPaste = (event) => {
    const { code, language: fenced } = unfence(event.clipboardData.getData("text/plain"));
    if (code === event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    insertText(code, fenced ? { language: fenced } : {});
  };

  const onKeyDown = (event) => {
    if (event.key === "Tab" && event.target === inputRef.current && !event.shiftKey) {
      event.preventDefault();
      insertText(INDENT);
    }
  };

  return (
    <EditorSheet
      name="code"
      theme={theme}
      className="code-dialog"
      title={editing ? "Edit Code Block" : "Insert Code Block"}
      header={
        <select
          aria-label="Language"
          value={language}
          onChange={(event) => setDraft({ ...draft, language: event.target.value })}
        >
          {CODE_LANGUAGES.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
      }
      preview={
        preview.error ? (
          <p role="alert">{preview.error}</p>
        ) : preview.rendered ? (
          <img alt="Code preview" src={svgDataURL(preview.rendered.svg)} />
        ) : (
          <p className="formula-dialog-hint">The highlighted code appears here as you type.</p>
        )
      }
      submitLabel={editing ? "Apply" : "Insert"}
      canSubmit={Boolean(preview.rendered)}
      onSubmit={submit}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      undo={undo}
      redo={redo}
    >
      <textarea
        ref={inputRef}
        aria-label="Code"
        spellCheck={false}
        placeholder="Type or paste code. A pasted ```cpp fence picks its language."
        value={source}
        onChange={(event) => setDraft({ ...draft, source: event.target.value }, "source")}
        onPaste={onPaste}
      />
    </EditorSheet>
  );
}
