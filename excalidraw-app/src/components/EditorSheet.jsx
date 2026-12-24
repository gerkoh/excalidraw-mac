import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./FormulaDialog.css";

const MIN_PREVIEW_HEIGHT = 60;
const KEY_STEP = 24;

// Two arrows pointing apart (enlarge) or together (back to the small sheet).
const ExpandIcon = ({ expanded }) => (
  <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
    <path
      d={
        expanded
          ? "M9.5 2.5v4h4M13.5 2.5l-4 4M6.5 13.5v-4h-4M2.5 13.5l4-4"
          : "M9.5 2.5h4v4M13.5 2.5l-4.5 4.5M6.5 13.5h-4v-4M2.5 13.5l4.5-4.5"
      }
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
  </svg>
);

// The sheet every editor opens in (table, code block, graph, formula): a title with the editor's
// own controls beside it, what is edited, a divider to drag, the preview, and Cancel and Insert.
// An editor that shows its result as it is typed (code) passes no `preview` and has neither the
// divider nor the preview; one whose preview is `previewOptional` (the table) has them once
// Show preview is pressed.
//
// The button in the corner makes the sheet fill the window (the tab's own area, not the screen)
// and the X closes it without applying. The divider gives the preview or what is edited more
// height: dragged, moved with the arrow keys, handed back with a double-click. Each editor
// remembers its own size under `name`. ⌘Enter applies and Escape cancels; ⌘Z takes back a
// change and ⇧⌘Z or ⌘Y does it again, wherever the focus is, when the editor passes its own
// `undo` and `redo`.
//
// `grow` says what takes the room when the sheet fills the window: what is edited ("editor":
// a grid, code) or the picture ("preview": a graph, a formula). Once the divider has been
// dragged, the preview keeps that height and what is edited takes the rest.
export default function EditorSheet({
  name,
  theme,
  className = "",
  title,
  header = null,
  children,
  preview,
  grow = "editor",
  // the preview stays away until asked for with the button beside Cancel, for an editor where
  // what is edited shows the same thing (a table's grid); the choice is remembered
  previewOptional = false,
  // the least the sheet keeps for everything but the preview, however far the divider is dragged:
  // a height, or a function that measures it
  minRest = 300,
  submitLabel,
  canSubmit = true,
  onSubmit,
  onCancel,
  onKeyDown,
  undo,
  redo,
}) {
  const expandedKey = `${name}DialogExpanded`;
  const heightKey = `${name}DialogPreviewHeight`;
  // a sheet worth enlarging once is large next time too
  const [expanded, setExpanded] = useState(
    () => window.localStorage?.getItem(expandedKey) === "true",
  );
  // how tall the preview was last dragged to; null until it has been, when the sheet decides
  const [previewHeight, setPreviewHeight] = useState(() => {
    const saved = Number(window.localStorage?.getItem(heightKey));
    return Number.isFinite(saved) && saved > 0 ? saved : null;
  });
  const shownKey = `${name}DialogPreviewShown`;
  const [previewAsked, setPreviewAsked] = useState(
    () => window.localStorage?.getItem(shownKey) === "true",
  );
  const previewShown = preview !== undefined && (!previewOptional || previewAsked);
  const togglePreview = () => {
    window.localStorage?.setItem(shownKey, String(!previewAsked));
    setPreviewAsked(!previewAsked);
  };
  const backdropRef = useRef(null);
  const sheetRef = useRef(null);
  const previewRef = useRef(null);
  const dragRef = useRef(null);

  const toggleExpanded = () => {
    window.localStorage?.setItem(expandedKey, String(!expanded));
    setExpanded(!expanded);
  };

  // ⌘Z, ⇧⌘Z and ⌘Y belong to the editor while it is open, wherever the focus is: caught before
  // a field's own undo (which knows nothing of a row added or a menu changed) and the drawing's.
  // Set up as the sheet is drawn, not a moment after: when an editor stops taking these keys
  // (the table's choices for a file opening over it), no key pressed in between reaches it.
  useLayoutEffect(() => {
    if (!undo || !redo) return undefined;
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key !== "z" && key !== "y") return;
      event.preventDefault();
      event.stopPropagation();
      if (key === "y" || event.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [undo, redo]);

  // The tallest the sheet can be: its own height when it already fills the room, else the room
  // it may grow into (a small sheet grows as its preview does).
  const tallest = () => {
    const sheet = sheetRef.current?.getBoundingClientRect().height ?? 0;
    const backdrop = backdropRef.current;
    if (!backdrop) return sheet;
    const style = window.getComputedStyle(backdrop);
    const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
    return Math.max(sheet, backdrop.clientHeight - padding - 16);
  };
  // what the sheet keeps for everything but the preview: a number, or measured by the editor
  const rest = () => (typeof minRest === "function" ? minRest() : minRest);
  // A height remembered from another day (a taller window, another table) is fitted to this
  // sheet when it opens, when it fills the window or stops, and when the window changes size,
  // so what is edited always keeps its room.
  const fitRemembered = () =>
    setPreviewHeight((height) => {
      const room = tallest();
      // nothing remembered, or nothing laid out yet to measure
      if (!height || !room) return height;
      return Math.round(Math.max(MIN_PREVIEW_HEIGHT, Math.min(height, room - rest())));
    });
  // the browser says when the sheet or the room around it is laid out or changes size
  useEffect(() => {
    if (!window.ResizeObserver) return undefined;
    const watcher = new window.ResizeObserver(fitRemembered);
    watcher.observe(backdropRef.current);
    watcher.observe(sheetRef.current);
    return () => watcher.disconnect();
    // it measures the page as it is laid out, and what it reads from here doesn't change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const resizePreview = (height) => {
    const next = Math.round(Math.max(MIN_PREVIEW_HEIGHT, Math.min(height, tallest() - rest())));
    setPreviewHeight(next);
    window.localStorage?.setItem(heightKey, String(next));
  };
  const previewHeightNow = () => previewRef.current?.getBoundingClientRect().height ?? 0;
  const onDividerDown = (event) => {
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    dragRef.current = { y: event.clientY, height: previewHeightNow() };
  };
  const onDividerMove = (event) => {
    if (!dragRef.current) return;
    resizePreview(dragRef.current.height - (event.clientY - dragRef.current.y));
  };
  const onDividerUp = () => {
    dragRef.current = null;
  };
  const onDividerKey = (event) => {
    if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
    event.preventDefault();
    event.stopPropagation();
    resizePreview(previewHeightNow() + (event.key === "ArrowUp" ? KEY_STEP : -KEY_STEP));
  };
  const resetPreviewHeight = () => {
    setPreviewHeight(null);
    window.localStorage?.removeItem(heightKey);
  };

  const onSheetKeyDown = (event) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      onSubmit();
    } else {
      onKeyDown?.(event);
    }
  };

  const growPreview = grow === "preview" && !previewHeight;
  return (
    <div
      ref={backdropRef}
      className={`formula-dialog-backdrop theme-${theme}${expanded ? " sheet-full" : ""}`}
      onPointerDown={onCancel}
    >
      <div
        className={`formula-dialog ${className}${growPreview ? " sheet-grow-preview" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={`${name}-dialog-title`}
        ref={sheetRef}
        onPointerDown={(event) => event.stopPropagation()}
        onKeyDown={onSheetKeyDown}
      >
        <div className="sheet-header">
          <h2 id={`${name}-dialog-title`}>{title}</h2>
          {header}
          <button
            type="button"
            className="sheet-button sheet-expand"
            aria-label={expanded ? "Make the editor smaller" : "Fill the window"}
            aria-pressed={expanded}
            title={expanded ? "Make the editor smaller" : "Fill the window"}
            onClick={toggleExpanded}
          >
            <ExpandIcon expanded={expanded} />
          </button>
          <button
            type="button"
            className="sheet-button"
            aria-label="Close"
            title="Close without applying (Esc)"
            onClick={onCancel}
          >
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M3.5 3.5l9 9M12.5 3.5l-9 9"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
            </svg>
          </button>
        </div>
        {children}
        {previewShown && (
          <>
            <div
              className="sheet-divider"
              role="separator"
              aria-orientation="horizontal"
              aria-label="Drag to resize the editor and the preview"
              title="Drag to give the editor or the preview more room. Double-click to reset."
              tabIndex={0}
              onPointerDown={onDividerDown}
              onPointerMove={onDividerMove}
              onPointerUp={onDividerUp}
              onPointerCancel={onDividerUp}
              onDoubleClick={resetPreviewHeight}
              onKeyDown={onDividerKey}
            />
            <div
              ref={previewRef}
              className={`formula-dialog-preview${previewHeight ? " sheet-sized" : ""}`}
              style={previewHeight ? { height: previewHeight } : undefined}
            >
              {preview}
            </div>
          </>
        )}
        <div className="formula-dialog-buttons">
          {previewOptional && preview !== undefined && (
            <button
              type="button"
              className="sheet-preview-toggle"
              aria-pressed={previewAsked}
              onClick={togglePreview}
            >
              {previewAsked ? "Hide preview" : "Show preview"}
            </button>
          )}
          <button type="button" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!canSubmit} onClick={onSubmit}>
            {submitLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
