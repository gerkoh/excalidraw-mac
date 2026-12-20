import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import useThumbnails from "./useThumbnails";
import { pickSlides, sectionsOf } from "./slideModel";
import "./SlidesPanel.css";

// How far the pointer moves before a press becomes a drag.
const DRAG_START = 4;
// Dragging this close to the list's edge scrolls it.
const SCROLL_EDGE = 36;
const SCROLL_STEP = 10;

const Picture = ({ canvas }) => {
  const ref = useRef(null);
  useLayoutEffect(() => {
    if (canvas) ref.current.replaceChildren(canvas);
  }, [canvas]);
  return <div ref={ref} className="slide-picture" />;
};

// `onUndo` is for a name asked for right after making the thing: ⌘Z before anything is typed
// means the thing itself, not the typing.
const NameField = ({ name, label = "Slide name", onCommit, onCancel, onUndo }) => {
  const ref = useRef(null);
  const value = useRef(name ?? "");
  const done = useRef(false);
  const finish = (save) => {
    if (done.current) return;
    done.current = true;
    if (save) onCommit(value.current);
    else onCancel();
  };
  const finishRef = useRef(finish);
  useEffect(() => {
    ref.current.select();
    // the panel closing (or presenting) takes the field away without a blur: keep what was typed
    const onClose = finishRef.current;
    return () => onClose(true);
  }, []);
  return (
    <input
      ref={ref}
      className="slide-name-field"
      aria-label={label}
      placeholder={label}
      defaultValue={name ?? ""}
      autoFocus
      onChange={(event) => {
        value.current = event.target.value;
      }}
      onBlur={() => finish(true)}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.nativeEvent.isComposing) return;
        const untouched = value.current === (name ?? "");
        if (
          onUndo &&
          untouched &&
          event.metaKey &&
          !event.shiftKey &&
          event.key.toLowerCase() === "z"
        ) {
          event.preventDefault();
          finish(false);
          onUndo(event);
          return;
        }
        if (event.key === "Enter") finish(true);
        if (event.key === "Escape") finish(false);
      }}
    />
  );
};

const describe = (slide, number) =>
  `Slide ${number}${slide.name ? `: ${slide.name}` : ""}${slide.skipped ? ", skipped" : ""}`;

// The drawing's slides in order. Click to go to one, drag to reorder, double-click to rename,
// right-click for the rest; the arrow keys, Return and Delete work once the list has focus.
// ⌘-click and ⇧-click pick several, to skip, delete or make a section of together.
export default function SlidesPanel({
  api,
  active,
  theme,
  slides,
  currentId,
  canWrap,
  actions,
  onPresent,
  onPresentFromStart,
  onHide,
  onFocusCanvas,
  onCanvasKey,
}) {
  const listRef = useRef(null);
  const dragRef = useRef(null);
  const [drag, setDrag] = useState(null);
  const [renamingId, setRenamingId] = useState(null);
  // the first slide of the section whose name is being typed
  const [renamingSection, setRenamingSection] = useState(null);
  // that section was only just made, so ⌘Z in its untouched name field takes it away again
  const [madeSection, setMadeSection] = useState(null);
  // Several slides picked together, and where the pick started. It belongs to the current slide
  // it was made on: going to another slide, here or on the canvas, is a pick of one again.
  const [pick, setPick] = useState({ on: null, picked: [], anchor: null });
  // each section's heading goes above its first slide
  const headings = useMemo(
    () => new Map(sectionsOf(slides).map((section) => [section.ids[0], section])),
    [slides],
  );
  const pictures = useThumbnails({ api, slides, theme, enabled: active });
  const currentIndex = slides.findIndex((slide) => slide.id === currentId);
  const order = useMemo(() => slides.map((slide) => slide.id), [slides]);
  const many = useMemo(() => {
    const picked = pick.on === currentId ? order.filter((id) => pick.picked.includes(id)) : [];
    return picked.length > 1 ? picked : [];
  }, [pick, currentId, order]);
  const chosen = (id) => (many.length ? many.includes(id) : id === currentId);
  const noPick = { on: null, picked: [], anchor: null };
  const pickWith = (id, how) => {
    const from =
      pick.on === currentId && pick.picked.length
        ? pick
        : { picked: currentId ? [currentId] : [], anchor: currentId };
    const next = pickSlides(order, from, id, how);
    // down to one slide, it is simply the current one
    if (next.picked.length === 1) {
      setPick(noPick);
      if (next.picked[0] !== currentId) actions.show(next.picked[0]);
    } else setPick({ on: currentId, ...next });
  };
  const canPresent = slides.some((slide) => !slide.skipped);

  useEffect(() => {
    if (currentId) {
      listRef.current
        ?.querySelector(`[data-slide="${window.CSS.escape(currentId)}"]`)
        ?.scrollIntoView?.({ block: "nearest" });
    }
  }, [currentId, slides.length]);

  // Deleting the last slide takes the list, and the keyboard focus, away: hand it to the canvas,
  // where ⌘Z still brings the slide back.
  const hadSlides = useRef(false);
  useEffect(() => {
    if (hadSlides.current && slides.length === 0 && document.activeElement === document.body) {
      onFocusCanvas();
    }
    hadSlides.current = slides.length > 0;
  }, [slides.length, onFocusCanvas]);

  const focusList = useCallback(() => listRef.current?.focus({ preventScroll: true }), []);

  // --- Dragging ---

  const endDrag = useCallback(
    (commit) => {
      const state = dragRef.current;
      if (!state) return;
      dragRef.current = null;
      window.cancelAnimationFrame(state.frame);
      setDrag(null);
      if (commit && state.moving && state.slot !== null) {
        actions.move(state.id, state.slot > state.from ? state.slot - 1 : state.slot);
      }
    },
    [actions],
  );

  useEffect(() => {
    const onKey = (event) => {
      if (event.key !== "Escape" || !dragRef.current?.moving) return;
      event.stopImmediatePropagation();
      endDrag(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.cancelAnimationFrame(dragRef.current?.frame);
    };
  }, [endDrag]);

  const updateDrag = () => {
    const state = dragRef.current;
    const list = listRef.current;
    if (!state?.moving || !list) return;
    const box = list.getBoundingClientRect();
    if (state.y < box.top + SCROLL_EDGE) list.scrollTop -= SCROLL_STEP;
    else if (state.y > box.bottom - SCROLL_EDGE) list.scrollTop += SCROLL_STEP;
    const at = state.y - box.top + list.scrollTop;
    const slot = state.middles.filter((middle) => middle < at).length;
    // either side of where it already is changes nothing, so no line is shown there
    state.slot = slot === state.from || slot === state.from + 1 ? null : slot;
    setDrag({
      id: state.id,
      slot: state.slot,
      offset: at - state.startAt,
    });
    state.frame = window.requestAnimationFrame(updateDrag);
  };

  const onPointerDown = (event, slide, index) => {
    if (event.button !== 0 || event.ctrlKey || renamingId === slide.id) return;
    dragRef.current = { id: slide.id, from: index, startY: event.clientY, moving: false };
  };

  const onPointerMove = (event) => {
    const state = dragRef.current;
    if (!state) return;
    state.y = event.clientY;
    if (state.moving || Math.abs(state.y - state.startY) < DRAG_START || slides.length < 2) return;
    const list = listRef.current;
    const box = list.getBoundingClientRect();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    state.moving = true;
    state.slot = null;
    state.startAt = state.startY - box.top + list.scrollTop;
    state.middles = [...list.querySelectorAll("[data-slide]")].map((item) => {
      const rect = item.getBoundingClientRect();
      return rect.top + rect.height / 2 - box.top + list.scrollTop;
    });
    updateDrag();
  };

  const onPointerUp = (event, slide) => {
    const state = dragRef.current;
    if (!state) return;
    if (state.moving) {
      endDrag(true);
      return;
    }
    dragRef.current = null;
    if (event.button !== 0) return;
    if (event.metaKey) pickWith(slide.id, "toggle");
    else if (event.shiftKey) pickWith(slide.id, "range");
    else {
      setPick(noPick);
      actions.show(slide.id);
    }
  };

  // --- Menu and keys ---

  const onContextMenu = async (event, slide) => {
    event.preventDefault();
    dragRef.current = null;
    if (many.includes(slide.id)) {
      const allSkipped = slides.every((other) => !many.includes(other.id) || other.skipped);
      const choice = await window.electronAPI.showSlideMenu({ count: many.length, allSkipped });
      if (choice === "toggle-skip") actions.setManySkipped(many, !allSkipped);
      if (choice === "group") {
        actions.group(many, "Section");
        setRenamingSection(many[0]);
        setMadeSection(many[0]);
        setPick(noPick);
      }
      if (choice === "delete") actions.removeMany(many);
      return;
    }
    actions.show(slide.id);
    const choice = await window.electronAPI.showSlideMenu({ skipped: slide.skipped });
    if (choice === "present") onPresent(slide.id);
    if (choice === "rename") setRenamingId(slide.id);
    if (choice === "add-after") add(slide.id);
    if (choice === "duplicate") actions.duplicate(slide.id);
    if (choice === "toggle-skip") actions.setSkipped(slide.id, !slide.skipped);
    if (choice === "start-section") {
      actions.startSection(slide.id, "Section");
      setRenamingSection(slide.id);
      setMadeSection(slide.id);
    }
    if (choice === "delete") actions.remove(slide.id);
  };

  const onSectionMenu = async (event, section) => {
    event.preventDefault();
    const [first] = section.ids;
    const choice = await window.electronAPI.showSlideMenu({
      section: { skipped: section.skipped, hasTitle: section.titleId !== null },
    });
    if (choice === "rename") {
      setMadeSection(null);
      setRenamingSection(first);
    }
    if (choice === "add-title") actions.addSectionTitle(first);
    if (choice === "toggle-skip") actions.setSectionSkipped(first, !section.skipped);
    if (choice === "remove") actions.renameSection(first, "");
  };

  const onKeyDown = (event) => {
    const current = slides[currentIndex];
    if (event.metaKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      onCanvasKey(event);
      return;
    }
    if (event.metaKey && event.key.toLowerCase() === "d" && current) {
      event.preventDefault();
      actions.duplicate(current.id);
      return;
    }
    if (event.metaKey && event.key.toLowerCase() === "a" && slides.length > 1) {
      event.preventDefault();
      setPick({ on: currentId, picked: order, anchor: order[0] });
      return;
    }
    if (event.metaKey || event.ctrlKey || slides.length === 0) return;
    const step = { ArrowUp: -1, ArrowDown: 1 }[event.key];
    if (step && event.shiftKey && current) {
      // one further from where the pick started, or one back towards it
      const anchor = pick.on === currentId && pick.anchor ? pick.anchor : currentId;
      const ends = many.length ? [many[0], many.at(-1)] : [currentId, currentId];
      const end = ends[0] === anchor ? ends[1] : ends[0];
      const next = order[Math.max(0, Math.min(order.length - 1, order.indexOf(end) + step))];
      setPick({ on: currentId, ...pickSlides(order, { picked: [], anchor }, next, "range") });
    } else if (step && event.altKey && current) actions.move(current.id, currentIndex + step);
    else if (step) {
      const next = currentIndex === -1 ? 0 : currentIndex + step;
      actions.show(slides[Math.max(0, Math.min(slides.length - 1, next))].id);
    } else if (event.key === "Home") actions.show(slides[0].id);
    else if (event.key === "End") actions.show(slides.at(-1).id);
    else if (event.key === "Enter" && current) setRenamingId(current.id);
    else if ((event.key === "Backspace" || event.key === "Delete") && many.length) {
      actions.removeMany(many);
    } else if ((event.key === "Backspace" || event.key === "Delete") && current) {
      actions.remove(current.id);
    } else if (event.key === "Escape" && many.length) {
      setPick(noPick);
    } else if (event.key === "Escape") onFocusCanvas();
    else if (/^[a-z0-9]$/i.test(event.key) && !event.altKey) {
      // a tool's key (R, T, 2…): picking a slide and then a tool should just work
      onFocusCanvas();
      onCanvasKey(event);
    } else return;
    event.preventDefault();
  };

  const add = (afterId) => {
    actions.add(afterId);
    // the next thing is to draw on it, so the tool shortcuts should work right away
    onFocusCanvas();
  };

  const addLabel = canWrap ? "Slide from Selection" : "Add Slide";

  return (
    <aside className="slides-panel" data-theme={theme} aria-label="Slides">
      <header className="slides-header">
        <h2>Slides</h2>
        <button
          type="button"
          className="slides-add"
          aria-label={addLabel}
          title={addLabel}
          onClick={() => add(currentId)}
        >
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <path d="M8 3.5v9M3.5 8h9" />
          </svg>
        </button>
        <button type="button" aria-label="Hide Slides" title="Hide Slides (⌃⌘S)" onClick={onHide}>
          <svg viewBox="0 0 16 16" aria-hidden="true">
            <rect x="2" y="3" width="12" height="10" rx="2" />
            <path d="M6.5 3v10" />
          </svg>
        </button>
      </header>

      {slides.length === 0 ? (
        <div className="slides-empty">
          <p className="slides-empty-title">No slides yet</p>
          <p>
            Each frame is a slide. Add one, or press <kbd>F</kbd> and drag around part of your
            drawing.
          </p>
          <button type="button" className="slides-button" onClick={() => add(null)}>
            {addLabel}
          </button>
        </div>
      ) : (
        <ol
          ref={listRef}
          className="slides-list"
          role="listbox"
          aria-multiselectable="true"
          aria-label="Slides in order"
          aria-activedescendant={currentIndex === -1 ? undefined : `slide-${currentId}`}
          tabIndex={0}
          data-dragging={drag ? "true" : undefined}
          onKeyDown={onKeyDown}
        >
          {slides.map((slide, index) => (
            <Fragment key={slide.id}>
              {headings.has(slide.id) && (
                <li
                  className="slides-section"
                  role="presentation"
                  data-skipped={headings.get(slide.id).skipped || undefined}
                  onDoubleClick={() => {
                    setMadeSection(null);
                    setRenamingSection(slide.id);
                  }}
                  onContextMenu={(event) => onSectionMenu(event, headings.get(slide.id))}
                >
                  {renamingSection === slide.id ? (
                    <NameField
                      name={slide.section}
                      label="Section name"
                      onUndo={
                        madeSection === slide.id
                          ? (event) => {
                              setRenamingSection(null);
                              focusList();
                              onCanvasKey(event);
                            }
                          : undefined
                      }
                      onCommit={(name) => {
                        actions.renameSection(slide.id, name);
                        setRenamingSection(null);
                        focusList();
                      }}
                      onCancel={() => {
                        setRenamingSection(null);
                        focusList();
                      }}
                    />
                  ) : (
                    <>
                      <span className="slides-section-name" title={slide.section}>
                        {slide.section}
                      </span>
                      <span className="slides-section-count">
                        {headings.get(slide.id).skipped
                          ? "Skipped"
                          : headings.get(slide.id).ids.length}
                      </span>
                    </>
                  )}
                </li>
              )}
              <li
                id={`slide-${slide.id}`}
                data-slide={slide.id}
                className="slide"
                role="option"
                aria-selected={chosen(slide.id)}
                data-picked={many.includes(slide.id) || undefined}
                aria-label={describe(slide, index + 1)}
                data-skipped={slide.skipped || undefined}
                data-lifted={drag?.id === slide.id || undefined}
                data-drop={
                  drag?.slot === index
                    ? "before"
                    : drag?.slot === slides.length && index === slides.length - 1
                      ? "after"
                      : undefined
                }
                style={
                  drag?.id === slide.id ? { transform: `translateY(${drag.offset}px)` } : undefined
                }
                onPointerDown={(event) => onPointerDown(event, slide, index)}
                onPointerMove={onPointerMove}
                onPointerUp={(event) => onPointerUp(event, slide)}
                onPointerCancel={() => endDrag(false)}
                onDoubleClick={() => setRenamingId(slide.id)}
                onContextMenu={(event) => onContextMenu(event, slide)}
              >
                <span className="slide-number">{index + 1}</span>
                <div className="slide-body">
                  <Picture canvas={pictures.get(slide.id)} />
                  {renamingId === slide.id ? (
                    <NameField
                      name={slide.name}
                      onCommit={(name) => {
                        actions.rename(slide.id, name);
                        setRenamingId(null);
                        focusList();
                      }}
                      onCancel={() => {
                        setRenamingId(null);
                        focusList();
                      }}
                    />
                  ) : (
                    (slide.name || slide.skipped) && (
                      <span className="slide-name" title={slide.name ?? undefined}>
                        {slide.skipped
                          ? `Skipped${slide.name ? ` · ${slide.name}` : ""}`
                          : slide.name}
                      </span>
                    )
                  )}
                </div>
              </li>
            </Fragment>
          ))}
        </ol>
      )}

      {slides.length > 0 && (
        <footer className="slides-footer">
          {!canPresent && (
            <p className="slides-note">All slides are skipped. Right-click one to include it.</p>
          )}
          <button
            type="button"
            className="slides-button"
            disabled={!canPresent}
            title="Present from the current slide (⌥⌘P). Hold ⌥ to start from the first (⌥⇧⌘P)."
            onClick={(event) => (event.altKey ? onPresentFromStart() : onPresent(currentId))}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M5 3.2v9.6L12.6 8z" />
            </svg>
            Present
          </button>
          <button
            type="button"
            className="slides-button slides-button-quiet"
            title="Set the slides out in their rows, fit labels that spill and put loose items on their slide. ⌘Z undoes it."
            onClick={() => actions.tidy()}
          >
            Tidy
          </button>
        </footer>
      )}
    </aside>
  );
}
