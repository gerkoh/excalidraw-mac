import { useEffect, useMemo, useRef, useState } from "react";
import { CODE_LANGUAGES, renderCode, unfence } from "../code/codeBlock.js";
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
// just the code and picks its language.
export default function CodeDialog({ theme, initialCode = null, onSubmit, onCancel }) {
  const editing = initialCode !== null;
  const [source, setSource] = useState(initialCode?.source ?? "");
  const [language, setLanguage] = useState(initialCode?.language ?? lastLanguage);
  const inputRef = useRef(null);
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
  const insertText = (text) => {
    const input = inputRef.current;
    const { selectionStart: start, selectionEnd: end } = input;
    setSource((current) => current.slice(0, start) + text + current.slice(end));
    window.requestAnimationFrame(() =>
      input.setSelectionRange(start + text.length, start + text.length),
    );
  };

  const onPaste = (event) => {
    const { code, language: fenced } = unfence(event.clipboardData.getData("text/plain"));
    if (code === event.clipboardData.getData("text/plain")) return;
    event.preventDefault();
    insertText(code);
    if (fenced) setLanguage(fenced);
  };

  const onKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      submit();
    } else if (event.key === "Tab" && event.target === inputRef.current && !event.shiftKey) {
      event.preventDefault();
      insertText(INDENT);
    }
  };

  return (
    <div className={`formula-dialog-backdrop theme-${theme}`} onPointerDown={onCancel}>
      <div
        className="formula-dialog code-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="code-dialog-title"
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <div className="code-dialog-header">
          <h2 id="code-dialog-title">{editing ? "Edit Code Block" : "Insert Code Block"}</h2>
          <select
            aria-label="Language"
            value={language}
            onChange={(event) => setLanguage(event.target.value)}
          >
            {CODE_LANGUAGES.map(({ id, label }) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </div>
        <textarea
          ref={inputRef}
          aria-label="Code"
          spellCheck={false}
          placeholder="Type or paste code. A pasted ```cpp fence picks its language."
          value={source}
          onChange={(event) => setSource(event.target.value)}
          onPaste={onPaste}
        />
        <div className="formula-dialog-preview">
          {preview.error ? (
            <p role="alert">{preview.error}</p>
          ) : preview.rendered ? (
            <img alt="Code preview" src={svgDataURL(preview.rendered.svg)} />
          ) : (
            <p className="formula-dialog-hint">The highlighted code appears here as you type.</p>
          )}
        </div>
        <div className="formula-dialog-buttons">
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!preview.rendered} onClick={submit}>
            {editing ? "Apply" : "Insert"}
          </button>
        </div>
      </div>
    </div>
  );
}
