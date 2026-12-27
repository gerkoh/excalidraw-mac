import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { CaptureUpdateAction, hashElementsVersion } from "@excalidraw/excalidraw";
import { playableSlides, slidesOf, startIndex } from "./slideModel";
import { linkAt, linkedSlideId } from "./links";
import { isVideo } from "../video/videoScene";
import { togglePlayback } from "../video/videoPlayback";
import { drawTransition, planTransition, playTransition } from "./transition";
import {
  GLIDE_MS,
  between,
  cameraFor,
  cameraForBox,
  partAt,
  pointAt,
  coverPath,
  easeInOut,
  panBy,
  reducedMotion,
  scrollFor,
  zoomAt,
  zoomOf,
} from "./camera";
import "./PresentationStage.css";

// How long the controls and the pointer stay after the mouse stops.
const IDLE_MS = 2200;

// What a save writes besides the elements. While presenting, saves use the values from before.
const SAVED_VIEW = ["scrollX", "scrollY", "zoom", "gridModeEnabled"];
// The rest of what presenting changes, put back at the end.
const RESTORED = ["selectedElementIds", "selectedGroupIds", "editingGroupId", "frameRendering"];

const pick = (source, keys) => Object.fromEntries(keys.map((key) => [key, source[key]]));

const NEXT_KEYS = new Set(["ArrowRight", "ArrowDown", "PageDown", "Enter", " ", "n"]);
const BACK_KEYS = new Set(["ArrowLeft", "ArrowUp", "PageUp", "Backspace", "p"]);
// ⌘+, ⌘- and ⌘0 would zoom the whole page: here they zoom the slide, as the bare keys do
const ZOOM_KEYS = new Set(["=", "+", "-", "0"]);
// one press of + or -, and how far the pointer travels before a press is a drag
const ZOOM_STEP = 1.4;
const DRAG_PX = 4;

const Icon = ({ path }) => (
  <svg viewBox="0 0 20 20" aria-hidden="true">
    <path d={path} />
  </svg>
);

// Plays the slides on the live canvas: it moves Excalidraw's own camera from frame to frame, and
// covers everything outside the slide. The drawing itself is never changed, and the view, tool and
// selection are put back at the end. `savedViewRef` holds the view to save meanwhile (see TabCanvas).
// `onSlide` hears which slide is on screen (its id, or null once the show is over).
// `windowed` is presenting in the window as it is; `onToggleWindowed` swaps it with full screen.
export default function PresentationStage({
  api,
  startId,
  theme,
  savedViewRef,
  windowed = false,
  onToggleWindowed,
  onEnd,
  onSlide,
}) {
  const rootRef = useRef(null);
  const coverRef = useRef(null);
  const spritesRef = useRef(null);
  const barRef = useRef(null);
  const [slides, setSlides] = useState(() => playableSlides(api.getSceneElements()));
  const [index, setIndex] = useState(() => startIndex(api.getSceneElements(), startId));
  // a slide outside the show, reached by a link
  const [aside, setAside] = useState(null);
  // a link was followed, so there is somewhere to go back to
  const [canReturn, setCanReturn] = useState(false);
  const [laser, setLaser] = useState(false);
  const [awake, setAwake] = useState(true);
  const [blank, setBlank] = useState(false);
  // a slide number being typed, and whether → was pressed on the last slide
  const [typed, setTyped] = useState("");
  const [ended, setEnded] = useState(false);
  const [background, setBackground] = useState(() => api.getAppState().viewBackgroundColor);
  // how far into the slide the view is zoomed: 1 is the whole slide
  const [zoom, setZoom] = useState(1);
  // counts the drawing's changes, so the pictures for the next move are drawn again
  const [edits, setEdits] = useState(0);
  // the moves to the slides either side, drawn ahead of time, and the one playing now
  const moves = useRef({ ready: new Map(), stop: null });
  // what the callbacks below read, always current. `base` is the camera of the whole slide.
  const live = useRef({ slides, index, camera: null, base: null, frame: 0, pointer: null });

  const size = useCallback(() => {
    const { width, height } = rootRef.current.getBoundingClientRect();
    return { width: Math.max(1, width), height: Math.max(1, height) };
  }, []);

  const point = useCallback(
    (camera, moving) => {
      const view = size();
      live.current.camera = camera;
      // on the way to a slide the view is between two slides, not zoomed into one
      const { base, arriving } = live.current;
      setZoom(base && !arriving ? Math.round(zoomOf(camera, base) * 100) / 100 : 1);
      coverRef.current.style.clipPath = coverPath(camera, view);
      api.updateScene({
        appState: { ...scrollFor(camera, view), shouldCacheIgnoreZoom: moving },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    },
    [api, size],
  );

  // glides from wherever the camera is now, so pressing → again mid-glide just changes course
  const glideTo = useCallback(
    (to, { glide }) => {
      window.cancelAnimationFrame(live.current.frame);
      moves.current.stop?.();
      const from = live.current.camera;
      if (!glide || !from || reducedMotion()) {
        live.current.arriving = false;
        point(to, false);
        return;
      }
      const started = window.performance.now();
      const step = (now) => {
        const t = Math.min(1, Math.max(0, (now - started) / GLIDE_MS));
        if (t === 1) live.current.arriving = false;
        point(t === 1 ? to : between(from, to, easeInOut(t)), t < 1);
        if (t < 1) live.current.frame = window.requestAnimationFrame(step);
      };
      live.current.frame = window.requestAnimationFrame(step);
    },
    [point],
  );

  // a slide is always arrived at whole: zooming is within the slide being shown
  const zoomedIn = useCallback(() => {
    const { camera, base, arriving } = live.current;
    return Boolean(camera && base && !arriving && zoomOf(camera, base) > 1.001);
  }, []);

  // Between two slides that share elements (see transition.js) the camera cuts, under pictures
  // of both slides in which what they share travels to its new place.
  const moveTo = useCallback(
    (slide, options) => {
      const view = size();
      const to = cameraFor(slide, view);
      const from = live.current.base;
      const fromId = live.current.shownId;
      // asked before the new slide becomes what "zoomed in" is measured against
      const zoomed = zoomedIn();
      live.current.base = to;
      live.current.shownId = slide.id;
      const drawn = options.glide && moves.current.ready.get(`${fromId}>${slide.id}`);
      if (!drawn || !from || reducedMotion() || zoomed) {
        live.current.arriving = true;
        glideTo(to, options);
        return;
      }
      glideTo(to, { glide: false });
      moves.current.stop = playTransition(spritesRef.current, drawn, {
        from,
        to,
        view,
        duration: GLIDE_MS,
        onDone: () => {
          moves.current.stop = null;
        },
      });
    },
    [glideTo, size, zoomedIn],
  );

  // --- Zooming into the slide, to show a detail ---

  const zoomBy = useCallback(
    (factor, pointer) => {
      const { camera, base } = live.current;
      if (!camera || !base) return;
      const view = size();
      const at = pointer ?? live.current.pointer ?? { x: view.width / 2, y: view.height / 2 };
      window.cancelAnimationFrame(live.current.frame);
      moves.current.stop?.();
      live.current.arriving = false;
      point(zoomAt(camera, base, view, at, factor), false);
    },
    [point, size],
  );
  const pan = useCallback(
    (dx, dy) => {
      const { camera, base } = live.current;
      if (!camera || !base || zoomOf(camera, base) <= 1) return;
      window.cancelAnimationFrame(live.current.frame);
      point(panBy(camera, base, size(), dx, dy), false);
    },
    [point, size],
  );
  // To the box or group under the pointer, so "this part" fills the window. Where the slide is
  // empty, it zooms in on the spot instead.
  const zoomToPart = useCallback(
    (pointer) => {
      const { camera, base, slides: deck, index: at } = live.current;
      if (!camera || !base || !pointer) return;
      const view = size();
      const part = partAt(api.getSceneElements(), deck[at].id, pointAt(camera, view, pointer));
      const to = part
        ? cameraForBox(part, base, view)
        : zoomAt(camera, base, view, pointer, ZOOM_STEP ** 2);
      live.current.arriving = false;
      glideTo(to, { glide: true });
    },
    [api, glideTo, size],
  );
  const resetZoom = useCallback(() => {
    if (live.current.base) glideTo(live.current.base, { glide: true });
  }, [glideTo]);

  const goTo = useCallback(
    (target) => {
      const { slides: deck, index: at } = live.current;
      const next = Math.max(0, Math.min(deck.length - 1, target));
      // the ends of the deck stay put, and the controls show where you are; from a detour
      // (see follow) any move goes back into the show
      if (next === at && !live.current.aside) return false;
      live.current.aside = false;
      setAside(null);
      live.current.index = next;
      setIndex(next);
      moveTo(deck[next], { glide: true });
      return true;
    },
    [moveTo],
  );

  // The video under the pointer, if any: its id. A click on one plays or pauses it, where a
  // click anywhere else goes on to the next slide.
  const videoUnder = useCallback(
    (pointer) => {
      const { camera } = live.current;
      if (!camera || !pointer) return null;
      const { x, y } = pointAt(camera, size(), pointer);
      const elements = api.getSceneElements();
      for (let i = elements.length - 1; i >= 0; i -= 1) {
        const element = elements[i];
        if (
          isVideo(element) &&
          x >= element.x &&
          x <= element.x + element.width &&
          y >= element.y &&
          y <= element.y + element.height
        ) {
          return element.id;
        }
      }
      return null;
    },
    [api, size],
  );

  // What the element under the pointer links to, if anything: its id.
  const linkUnder = useCallback(
    (pointer) => {
      const { camera, slides: deck, index: at, shownId } = live.current;
      if (!camera || !pointer) return null;
      const on = shownId ?? deck[at]?.id;
      return linkAt(api.getSceneElements(), on, pointAt(camera, size(), pointer));
    },
    [api, size],
  );
  // To any slide by id. One left out of the show is shown all the same, as a detour: the next
  // key carries on from where the show was.
  const showSlide = useCallback(
    (slideId) => {
      const inDeck = live.current.slides.findIndex((slide) => slide.id === slideId);
      if (inDeck !== -1) return goTo(inDeck);
      const aside = slidesOf(api.getSceneElements()).find((slide) => slide.id === slideId);
      if (!aside) return false;
      live.current.aside = true;
      setAside(aside.id);
      moveTo(aside, { glide: true });
      return true;
    },
    [api, goTo, moveTo],
  );
  // To the slide a link points at, remembering the slide it was clicked on (see goBack).
  const follow = useCallback(
    (id) => {
      const from = live.current.shownId;
      const slideId = linkedSlideId(api.getSceneElements(), id);
      if (!slideId || slideId === from || !showSlide(slideId)) return false;
      live.current.back = [...(live.current.back ?? []), from];
      setCanReturn(true);
      return true;
    },
    [api, showSlide],
  );
  // Back to the slide the last link was clicked on; links followed in a row are retraced in turn.
  const goBack = useCallback(() => {
    const trail = live.current.back ?? [];
    if (trail.length === 0) return;
    live.current.back = trail.slice(0, -1);
    setCanReturn(live.current.back.length > 0);
    showSlide(trail.at(-1));
  }, [showSlide]);

  const end = useCallback(() => {
    const { slides: deck, index: at } = live.current;
    onEnd(deck[at]?.id ?? null);
  }, [onEnd]);

  // --- Taking over the canvas, and giving it back ---

  useLayoutEffect(() => {
    const state = live.current;
    // taking focus closes an open text box first, which keeps what was typed
    rootRef.current.focus({ preventScroll: true });
    const before = api.getAppState();
    const restored = pick(before, RESTORED);
    const { type, customType, locked } = before.activeTool;
    const view = pick(before, SAVED_VIEW);
    savedViewRef.current = view;
    // the laser is the one tool that can't change the drawing; `laser` decides if it is reachable
    api.setActiveTool({ type: "laser" });
    api.updateScene({
      appState: {
        gridModeEnabled: false,
        openMenu: null,
        openPopup: null,
        openSidebar: null,
        contextMenu: null,
        frameRendering: { ...before.frameRendering, enabled: true, name: false, outline: false },
      },
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    if (state.slides.length > 0) moveTo(state.slides[state.index], { glide: false });

    const playing = moves.current;
    return () => {
      window.cancelAnimationFrame(state.frame);
      playing.stop?.();
      // choosing the image tool opens a file dialog
      api.setActiveTool(type === "image" ? { type: "selection" } : { type, customType, locked });
      api.updateScene({
        appState: {
          ...view,
          ...restored,
          openSidebar: before.openSidebar,
          shouldCacheIgnoreZoom: false,
        },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      // Excalidraw reports once more with the presentation's grid and scroll before the lines above
      // take effect, so saves keep to the old view until then
      setTimeout(() => {
        if (savedViewRef.current === view) savedViewRef.current = null;
      });
    };
    // once per presentation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // the window changes size as it goes full screen, or moves to another display
  useEffect(() => {
    const observer = new window.ResizeObserver(() => {
      api.refresh();
      const { slides: deck, index: at } = live.current;
      if (deck[at]) moveTo(deck[at], { glide: false });
    });
    observer.observe(rootRef.current);
    return () => observer.disconnect();
  }, [api, moveTo]);

  // An assistant can change the drawing meanwhile: follow the slide being shown
  useEffect(() => {
    // every frame of a glide is reported too; only an edit can change the deck
    let version = null;
    return api.onChange((elements, appState) => {
      setBackground(appState.viewBackgroundColor);
      const now = `${elements.length}:${hashElementsVersion(elements)}`;
      if (now === version) return;
      version = now;
      setEdits((count) => count + 1);
      const state = live.current;
      const deck = playableSlides(elements);
      if (JSON.stringify(deck) === JSON.stringify(state.slides)) return;
      const shown = state.slides[state.index];
      const found = deck.findIndex((slide) => slide.id === shown?.id);
      state.slides = deck;
      state.index = found === -1 ? Math.max(0, Math.min(state.index, deck.length - 1)) : found;
      setSlides(deck);
      setIndex(state.index);
      if (deck.length === 0) {
        onEnd(null);
        return;
      }
      const current = deck[state.index];
      if (JSON.stringify(current) !== JSON.stringify(shown)) moveTo(current, { glide: false });
    });
  }, [api, moveTo, onEnd]);

  // The pictures for the moves to the next and the previous slide, drawn while this one is shown.
  useEffect(() => {
    const state = moves.current;
    state.ready = new Map();
    if (reducedMotion()) return undefined;
    let current = true;
    const here = slides[index];
    const elements = api.getSceneElements();
    for (const there of [slides[index + 1], slides[index - 1]]) {
      const plan = here && there && planTransition(elements, here.id, there.id);
      if (!plan) continue;
      drawTransition(api, plan)
        .then((drawn) => {
          if (current) state.ready.set(`${here.id}>${there.id}`, drawn);
        })
        // without pictures the camera glides, as it always did
        .catch((error) => console.warn("[slides] Could not draw the transition:", error));
    }
    return () => {
      current = false;
    };
  }, [api, slides, index, edits]);

  // --- Controls that fade ---

  const idleTimer = useRef(null);
  const sleepLater = useCallback(() => {
    clearTimeout(idleTimer.current);
    idleTimer.current = setTimeout(() => {
      if (!barRef.current?.matches(":hover")) setAwake(false);
    }, IDLE_MS);
  }, []);
  const wake = useCallback(() => {
    setAwake(true);
    sleepLater();
  }, [sleepLater]);
  // shown at the start too, so the controls are known to be there
  useEffect(() => {
    sleepLater();
    return () => clearTimeout(idleTimer.current);
  }, [sleepLater]);

  const go = useCallback(
    (step) => {
      const moved = goTo(live.current.index + step);
      setEnded(!moved && step > 0);
      if (!moved) wake();
    },
    [goTo, wake],
  );

  // read by the key listener, so typing doesn't attach it again for every digit
  const modeRef = useRef({ laser, blank, typed });
  useLayoutEffect(() => {
    modeRef.current = { laser, blank, typed };
  });

  // --- Input: nothing reaches the editor underneath except the laser ---

  useEffect(() => {
    const inBar = (event) => barRef.current?.contains(event.target);

    const onKeyDown = (event) => {
      event.stopImmediatePropagation();
      const zoomKey = (key) => {
        if (key === "0") resetZoom();
        else zoomBy(key === "-" ? 1 / ZOOM_STEP : ZOOM_STEP);
      };
      if (event.metaKey || event.ctrlKey) {
        // other menu shortcuts still work
        if (!ZOOM_KEYS.has(event.key)) return;
        event.preventDefault();
        if (!modeRef.current.blank) zoomKey(event.key);
        return;
      }
      if (event.altKey || event.isComposing) return;
      // Tab reaches the controls, and Space or Return presses the focused one
      if (event.key === "Tab") {
        wake();
        return;
      }
      const mode = modeRef.current;
      if (!mode.blank && inBar(event) && (event.key === " " || event.key === "Enter")) return;
      event.preventDefault();
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      // any key brings the slide back, and does nothing else
      if (mode.blank) {
        if (!event.repeat && !["Shift", "Alt", "CapsLock"].includes(key)) setBlank(false);
        return;
      }
      // 0 on its own is no slide number: it shows the whole slide again
      if (!mode.typed && ZOOM_KEYS.has(key)) {
        zoomKey(key);
        return;
      }
      if (/^[0-9]$/.test(key)) {
        setTyped((digits) => (digits + key).replace(/^0+/, "").slice(0, 4));
        wake();
        return;
      }
      if (mode.typed) {
        if (key === "Backspace") {
          setTyped((digits) => digits.slice(0, -1));
          return;
        }
        if (key !== "Shift") setTyped("");
        if (key === "Enter") {
          setEnded(false);
          goTo(Number(mode.typed) - 1);
        }
        if (key === "Enter" || key === "Escape") return;
      }
      if (key === "Home" || key === "End") setEnded(false);
      // Esc backs out one step at a time
      if (key === "Escape" && zoomedIn()) resetZoom();
      else if (key === "Escape" && mode.laser) setLaser(false);
      else if (key === "Escape") end();
      else if ((key === "b" || key === ".") && !event.repeat) setBlank(true);
      else if (key === " " && event.shiftKey) go(-1);
      else if (NEXT_KEYS.has(key)) go(1);
      else if (BACK_KEYS.has(key)) go(-1);
      else if (key === "Home") goTo(0);
      else if (key === "End") goTo(live.current.slides.length - 1);
      else if (key === "r" && !event.repeat) goBack();
      else if (key === "l" && !event.repeat) setLaser((on) => !on);
      else if (key === "f" && !event.repeat) onToggleWindowed?.();
      else if (key === "z" && !event.repeat) {
        if (zoomedIn()) resetZoom();
        else zoomToPart(live.current.pointer);
      }
    };
    const swallow = (event) => {
      event.stopImmediatePropagation();
      event.preventDefault();
    };
    const keepFromCanvas = (event) => {
      if (!inBar(event) && event.button !== 0) swallow(event);
    };
    // A pinch arrives as a wheel with ctrl held, and ⌘-scroll zooms too. Zoomed in, a plain
    // scroll moves around the slide. None of it reaches the canvas.
    const onWheel = (event) => {
      swallow(event);
      if (modeRef.current.blank) return;
      const box = rootRef.current.getBoundingClientRect();
      const pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
      if (event.ctrlKey || event.metaKey) zoomBy(Math.exp(-event.deltaY * 0.01), pointer);
      else pan(event.deltaX, event.deltaY);
    };
    const listeners = [
      ["keydown", onKeyDown],
      ["keyup", (event) => event.stopImmediatePropagation()],
      ["pointerdown", keepFromCanvas],
      ["wheel", onWheel],
      ...["contextmenu", "dblclick", "copy", "cut", "paste", "dragover", "drop"].map((type) => [
        type,
        swallow,
      ]),
    ];
    const options = { capture: true, passive: false };
    for (const [type, listener] of listeners) window.addEventListener(type, listener, options);
    window.addEventListener("pointermove", wake, true);
    return () => {
      for (const [type, listener] of listeners) {
        window.removeEventListener(type, listener, options);
      }
      window.removeEventListener("pointermove", wake, true);
    };
  }, [end, go, goBack, goTo, wake, onToggleWindowed, zoomBy, pan, resetZoom, zoomedIn, zoomToPart]);

  // Zoomed in, dragging moves around the slide, and a click shows the whole slide again
  // instead of going on to the next one.
  const drag = useRef(null);
  const onPointerDown = (event) => {
    if (event.button !== 0 || barRef.current.contains(event.target) || !zoomedIn()) return;
    drag.current = { x: event.clientX, y: event.clientY, moved: false };
    // so a drag that leaves the window still ends; a pointer that is already gone can't be held
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
    } catch {
      // nothing to hold
    }
  };
  const onPointerMove = (event) => {
    const box = rootRef.current.getBoundingClientRect();
    live.current.pointer = { x: event.clientX - box.left, y: event.clientY - box.top };
    const held = drag.current;
    // a hand over what can be clicked to go somewhere
    if (!held)
      rootRef.current.toggleAttribute(
        "data-link",
        linkUnder(live.current.pointer) !== null || videoUnder(live.current.pointer) !== null,
      );
    if (!held) return;
    const dx = event.clientX - held.x;
    const dy = event.clientY - held.y;
    if (!held.moved && Math.hypot(dx, dy) < DRAG_PX) return;
    held.moved = true;
    held.x = event.clientX;
    held.y = event.clientY;
    pan(-dx, -dy);
  };
  // read by the click that follows the release
  const dragged = useRef(false);
  const onPointerUp = () => {
    dragged.current = drag.current?.moved === true;
    drag.current = null;
  };

  const slide = slides[index];
  const shownId = aside ?? slide?.id ?? null;
  useEffect(() => {
    onSlide?.(shownId);
    return () => onSlide?.(null);
  }, [onSlide, shownId]);
  const keepFocus = (event) => event.preventDefault();

  return (
    <div
      ref={rootRef}
      className="stage"
      tabIndex={-1}
      role="region"
      aria-label="Presentation"
      data-laser={laser || undefined}
      data-awake={awake || undefined}
      data-blank={blank || undefined}
      data-zoomed={zoom > 1 || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onClick={(event) => {
        const wasDrag = dragged.current;
        dragged.current = false;
        if (blank) setBlank(false);
        else if (barRef.current.contains(event.target) || wasDrag) return;
        else if (!event.altKey && follow(linkUnder(live.current.pointer) ?? "")) return;
        else if (!event.altKey && togglePlayback(videoUnder(live.current.pointer) ?? "")) return;
        else if (zoomedIn()) resetZoom();
        else if (event.altKey) {
          const box = rootRef.current.getBoundingClientRect();
          zoomToPart({ x: event.clientX - box.left, y: event.clientY - box.top });
        } else go(1);
      }}
    >
      <div
        ref={coverRef}
        className="stage-cover"
        data-theme={theme}
        style={{
          backgroundColor: !background || background === "transparent" ? "#ffffff" : background,
        }}
      />
      <div
        ref={spritesRef}
        className="stage-sprites"
        data-theme={theme}
        hidden
        style={{
          backgroundColor: !background || background === "transparent" ? "#ffffff" : background,
        }}
      />
      <div ref={barRef} className="stage-bar" role="toolbar" aria-label="Presentation controls">
        <button
          type="button"
          aria-label="Previous Slide"
          title="Previous (←)"
          disabled={index === 0}
          onMouseDown={keepFocus}
          onClick={() => go(-1)}
        >
          <Icon path="M12 4.5 6.5 10l5.5 5.5" />
        </button>
        <span className="stage-count">
          {typed
            ? `Go to ${typed} ⏎`
            : ended
              ? "End of slides · Esc to exit"
              : `${index + 1} / ${slides.length}${zoom > 1 ? ` · ${Math.round(zoom * 100)}%` : ""}`}
        </span>
        <button
          type="button"
          aria-label="Next Slide"
          title="Next (→)"
          disabled={index >= slides.length - 1}
          onMouseDown={keepFocus}
          onClick={() => go(1)}
        >
          <Icon path="M8 4.5 13.5 10 8 15.5" />
        </button>
        {canReturn && (
          <button
            type="button"
            aria-label="Back to Where You Were"
            title="Back to where you clicked the link (R)"
            onMouseDown={keepFocus}
            onClick={goBack}
          >
            <Icon path="M8 6.5 4.5 10 8 13.5M4.5 10H12a3.5 3.5 0 0 1 0 7h-1.5" />
          </button>
        )}
        <span className="stage-divider" />
        <button
          type="button"
          aria-label="Laser Pointer"
          aria-pressed={laser}
          title="Laser Pointer (L): press and drag"
          onMouseDown={keepFocus}
          onClick={() => setLaser((on) => !on)}
        >
          <svg viewBox="0 0 20 20" aria-hidden="true">
            <path d="M3.5 16.5 11 9" />
            <circle cx="13.5" cy="6.5" r="2.6" className="stage-dot" />
          </svg>
        </button>
        <button
          type="button"
          aria-label="Full Screen"
          aria-pressed={!windowed}
          title={windowed ? "Full Screen (F)" : "Back to the Window (F)"}
          onMouseDown={keepFocus}
          onClick={() => onToggleWindowed?.()}
        >
          <Icon
            path={
              windowed
                ? "M4.5 8V4.5H8M12 4.5h3.5V8M15.5 12v3.5H12M8 15.5H4.5V12"
                : "M8 4.5V8H4.5M12 4.5V8h3.5M12 15.5V12h3.5M8 15.5V12H4.5"
            }
          />
        </button>
        <button
          type="button"
          aria-label="End Presentation"
          title="End (Esc)"
          onMouseDown={keepFocus}
          onClick={end}
        >
          <Icon path="m5.5 5.5 9 9M14.5 5.5l-9 9" />
        </button>
      </div>
      <div className="stage-announce" aria-live="polite">
        {slide && `Slide ${index + 1} of ${slides.length}${slide.name ? `: ${slide.name}` : ""}`}
      </div>
    </div>
  );
}
