import { memo, useEffect, useLayoutEffect, useMemo, useRef } from "react";
import {
  CODE_LANGUAGES,
  CODE_THEME,
  highlightCode,
  renderCode,
  unfence,
} from "../code/codeBlock.js";
import useUndoCaret from "../hooks/useUndoCaret.js";
import useDraftHistory from "../table/useDraftHistory.js";
import EditorSheet from "./EditorSheet.jsx";
import "./FormulaDialog.css";

const INDENT = "    ";
// the language a new block starts in: the one last inserted, else C++
const LANGUAGE_KEY = "codeBlockLanguage";
const lastLanguage = () => {
  const saved = window.localStorage?.getItem(LANGUAGE_KEY);
  return CODE_LANGUAGES.some(({ id }) => id === saved) ? saved : "cpp";
};

// Type or paste code and pick its language, then insert it (or apply an edit). The field is
// the preview: the code is coloured as it is typed, in the colours the block is drawn in, with
// its lines numbered. It is a field over a painted copy of its text, not a code editor.
// Tab indents, ⌘Enter applies, Escape cancels. Pasting a Markdown fence (```cpp … ```) keeps
// just the code and picks its language. ⌘Z takes back a change (typing, an indent, a paste, the
// language) and ⇧⌘Z or ⌘Y does it again: the field's own undo loses its place whenever the
// text is changed for it.
// A keystroke changes one line of a block that may have hundreds. Every line is coloured
// again (a comment opened on one line recolours the ones under it), but only a line that
// looks different afterwards is drawn again: `looks` is all there is to how a line looks.
const looksOf = (runs) =>
  runs
    .map((run) => `${run.fill}\u0001${run.bold ? 1 : 0}${run.italic ? 1 : 0}\u0001${run.text}`)
    .join("\u0002");

const CodeLine = memo(
  function CodeLine({ runs }) {
    return (
      <div className="code-editor-line">
        {runs.map((run, index) => (
          <span
            key={index}
            style={{
              color: run.fill,
              fontWeight: run.bold ? "bold" : undefined,
              fontStyle: run.italic ? "italic" : undefined,
            }}
          >
            {run.text}
          </span>
        ))}
      </div>
    );
  },
  (before, after) => before.looks === after.looks,
);

// the numbers change only when a line is added or taken away
const LineNumbers = memo(function LineNumbers({ count }) {
  return (
    <div className="code-editor-gutter" aria-hidden="true">
      {Array.from({ length: count }, (_, at) => (
        <div key={at}>{at + 1}</div>
      ))}
    </div>
  );
});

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

  // The field is as large as its text and never scrolls, so the browser doesn't bring the
  // cursor into view when it leaves what is shown: the box around it is scrolled to it here.
  const editorRef = useRef(null);
  const charWidthRef = useRef(null);
  const revealCaret = () => {
    const editor = editorRef.current;
    const input = inputRef.current;
    if (!editor || !input || document.activeElement !== input) return;
    const style = window.getComputedStyle(input);
    const fontSize = parseFloat(style.fontSize) || 14;
    const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.5;
    if (charWidthRef.current === null) {
      const pen = document.createElement("canvas").getContext?.("2d");
      if (pen) pen.font = `${fontSize}px ${style.fontFamily}`;
      charWidthRef.current = pen?.measureText?.("0")?.width || fontSize * 0.6;
    }
    const at = input.selectionDirection === "backward" ? input.selectionStart : input.selectionEnd;
    const before = input.value.slice(0, at);
    const line = before.split("\n").length - 1;
    const column = before.slice(before.lastIndexOf("\n") + 1).replaceAll("\t", INDENT).length;
    const gutter = editor.firstElementChild?.offsetWidth ?? 0;
    const top = (parseFloat(style.paddingTop) || 0) + line * lineHeight;
    const left = gutter + (parseFloat(style.paddingLeft) || 0) + column * charWidthRef.current;
    // a line above and below, and a few characters either side, stay in sight
    const marginY = lineHeight;
    const marginX = charWidthRef.current * 4;
    if (top - marginY < editor.scrollTop) editor.scrollTop = top - marginY;
    else if (top + lineHeight + marginY > editor.scrollTop + editor.clientHeight) {
      editor.scrollTop = top + lineHeight + marginY - editor.clientHeight;
    }
    if (left - marginX < editor.scrollLeft + gutter) {
      // back to the start of the lines when the cursor can be seen from there
      const fromStart = left + marginX <= editor.clientWidth;
      editor.scrollLeft = fromStart ? 0 : left - marginX - gutter;
    } else if (left + marginX > editor.scrollLeft + editor.clientWidth) {
      editor.scrollLeft = left + marginX - editor.clientWidth;
    }
  };
  // after typing, a paste, an undo
  useLayoutEffect(revealCaret, [source]);

  // highlighting is quick, so it follows every keystroke
  const lines = useMemo(() => highlightCode(source, language), [source, language]);
  const ready = source.trim() !== "";

  const submit = () => {
    if (!ready) return;
    window.localStorage?.setItem(LANGUAGE_KEY, language);
    onSubmit({ source, language }, renderCode(source, { language }));
  };

  // replaces the selection with text, leaving the cursor after it
  const insertText = (text, also = {}) => {
    const input = inputRef.current;
    const { selectionStart: start, selectionEnd: end } = input;
    setDraft({ ...draft, ...also, source: source.slice(0, start) + text + source.slice(end) });
    window.requestAnimationFrame(() => {
      input.setSelectionRange(start + text.length, start + text.length);
      revealCaret();
    });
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
      submitLabel={editing ? "Apply" : "Insert"}
      canSubmit={ready}
      onSubmit={submit}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
      undo={undo}
      redo={redo}
    >
      <div
        ref={editorRef}
        className="code-editor"
        style={{
          "--code-bg": CODE_THEME.background,
          "--code-border": CODE_THEME.border,
          "--code-text": CODE_THEME.text,
          fontFamily: CODE_THEME.fontFamily,
        }}
      >
        <LineNumbers count={lines.length} />
        <div className="code-editor-body">
          <pre aria-hidden="true">
            {lines.map((runs, at) => (
              <CodeLine key={at} runs={runs} looks={looksOf(runs)} />
            ))}
          </pre>
          <textarea
            ref={inputRef}
            aria-label="Code"
            spellCheck={false}
            wrap="off"
            placeholder="Type or paste code. A pasted ```cpp fence picks its language."
            value={source}
            onChange={(event) => setDraft({ ...draft, source: event.target.value }, "source")}
            onPaste={onPaste}
            onKeyUp={revealCaret}
          />
        </div>
      </div>
    </EditorSheet>
  );
}
