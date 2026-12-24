import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { CaptureUpdateAction, hashElementsVersion } from "@excalidraw/excalidraw";
import {
  addSectionTitle,
  addSlide,
  deleteSlide,
  deleteSlides,
  groupIntoSection,
  setSlidesSkipped,
  carryToNextSlide,
  duplicateSlide,
  joinSection,
  moveSlide,
  renameSection,
  renameSlide,
  selectedSlideId,
  selectionForSlide,
  setSectionSkipped,
  setSlideSkipped,
  slidesOf,
  startSection,
  withRoomForData,
} from "./slideModel";
import { arrangeSlides, keepArranged, tidyDrawing } from "../assistant/sceneOps";
import { reducedMotion } from "./camera";

// Share of the window a slide takes when you go to it from the panel.
const SLIDE_VIEW = 0.85;

// The panel's view of one drawing: its slides, which one is current, and the edits, each of which
// is one ⌘Z step. `current` follows clicks in the panel and what is selected on the canvas.
export default function useSlides({ api, enabled }) {
  const [slides, setSlides] = useState([]);
  const [currentId, setCurrentId] = useState(null);
  // something is selected that a new slide would go around
  const [canWrap, setCanWrap] = useState(false);
  const seen = useRef({ slides: "", selected: null, version: null, selection: null });

  useEffect(() => {
    if (!api || !enabled) return undefined;
    const read = () => {
      const elements = api.getSceneElements();
      const { selectedElementIds } = api.getAppState();
      // Excalidraw reports every frame of a pan, a zoom or a slide gliding by. Only an edit (a
      // new versionNonce somewhere) or another selection can change anything read here.
      const version = `${elements.length}:${hashElementsVersion(elements)}`;
      if (version === seen.current.version && selectedElementIds === seen.current.selection) return;
      seen.current.version = version;
      seen.current.selection = selectedElementIds;
      const next = slidesOf(elements);
      const key = JSON.stringify(next);
      if (key !== seen.current.slides) {
        seen.current.slides = key;
        setSlides(next);
      }
      setCanWrap(selectionForSlide(elements, selectedElementIds).length > 0);
      const selected = selectedSlideId(elements, selectedElementIds);
      if (selected !== seen.current.selected) {
        seen.current.selected = selected;
        if (selected) setCurrentId(selected);
      }
    };
    seen.current.version = null;
    read();
    return api.onChange(read);
  }, [api, enabled]);

  const edit = useCallback(
    // `arrange`: the change is to the deck's order or sections, so its rows are set out again
    (edited, arrange = false) => {
      const change = arrange ? (elements) => keepArranged(elements, edited(elements)) : edited;
      const before = api.getSceneElementsIncludingDeleted();
      // nothing changed: the same list, or a new list of the very same elements (a rename to
      // the name it has, a tidy with nothing to tidy)
      const after = change(before);
      if (
        after === before ||
        (after.length === before.length && after.every((element, at) => element === before[at]))
      ) {
        return;
      }
      // Excalidraw's undo can't take a property away again, so the first order or skip given to a
      // frame couldn't be undone. An empty customData, set outside the history, gives undo
      // something to go back to. It has to land before the edit does, hence the flush.
      const ready = withRoomForData(before);
      if (ready !== before) {
        flushSync(() =>
          api.updateScene({ elements: ready, captureUpdate: CaptureUpdateAction.NEVER }),
        );
      }
      const elements = change(ready);
      api.updateScene({ elements, captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    },
    [api],
  );

  const show = useCallback(
    (id) => {
      setCurrentId(id);
      const frame = api.getSceneElements().find((element) => element.id === id);
      if (!frame) return;
      api.scrollToContent(frame, {
        fitToViewport: true,
        viewportZoomFactor: SLIDE_VIEW,
        animate: !reducedMotion(),
        duration: 250,
      });
    },
    [api],
  );

  const actions = useMemo(
    () => ({
      show,
      // after the given slide, or last
      add: (afterId) => {
        let added;
        edit((elements) => {
          added = addSlide(elements, api.getAppState(), afterId);
          return added.elements;
        });
        show(added.id);
      },
      duplicate: (id) => {
        let copy;
        edit((elements) => {
          copy = duplicateSlide(elements, id, api.getAppState());
          return copy.elements;
        });
        if (copy.id) show(copy.id);
      },
      // the selection, copied to the same place on the next slide and selected there
      carryToNext: () => {
        const { selectedElementIds = {} } = api.getAppState();
        const chosen = Object.keys(selectedElementIds).filter((id) => selectedElementIds[id]);
        let made;
        edit((elements) => {
          made = carryToNextSlide(elements, chosen);
          return made.elements;
        });
        if (!made?.slideId) return;
        show(made.slideId);
        api.updateScene({
          appState: { selectedElementIds: Object.fromEntries(made.ids.map((id) => [id, true])) },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      },
      move: (id, index) =>
        edit((elements) => {
          const moved = moveSlide(elements, id, index);
          return moved === elements ? elements : joinSection(moved, id);
        }, true),
      // what an assistant's arrange_slides does: labels that spill are fitted, what lies loose on a
      // slide joins it, and the slides are set out in their rows
      tidy: () =>
        edit((elements) => {
          const tidied = tidyDrawing(elements);
          return tidied.slides > 0 ? arrangeSlides(tidied.elements).elements : tidied.elements;
        }),
      // sections are named by one of their slides
      startSection: (id, name) => edit((elements) => startSection(elements, id, name), true),
      renameSection: (id, name) => edit((elements) => renameSection(elements, id, name)),
      setSectionSkipped: (id, skipped) =>
        edit((elements) => setSectionSkipped(elements, id, skipped)),
      addSectionTitle: (id) => {
        let added;
        edit((elements) => {
          added = addSectionTitle(elements, id, api.getAppState());
          return added.elements;
        });
        if (added.id) show(added.id);
      },
      rename: (id, name) => edit((elements) => renameSlide(elements, id, name)),
      setSkipped: (id, skipped) => edit((elements) => setSlideSkipped(elements, id, skipped)),
      // several slides picked in the panel, each as one step
      setManySkipped: (ids, skipped) =>
        edit((elements) => setSlidesSkipped(elements, ids, skipped)),
      group: (ids, name) => edit((elements) => groupIntoSection(elements, ids, name), true),
      removeMany: (ids) => {
        const order = slidesOf(api.getSceneElements()).map((slide) => slide.id);
        const gone = new Set(ids);
        const last = Math.max(...ids.map((id) => order.indexOf(id)));
        edit((elements) => deleteSlides(elements, ids), true);
        const next =
          order.slice(last + 1).find((id) => !gone.has(id)) ??
          order.findLast((id) => !gone.has(id));
        if (next) show(next);
        else setCurrentId(null);
      },
      // the slide after it becomes current, or the new last one
      remove: (id) => {
        const ids = slidesOf(api.getSceneElements()).map((slide) => slide.id);
        const index = ids.indexOf(id);
        edit((elements) => deleteSlide(elements, id), true);
        const next = ids[index + 1] ?? ids[index - 1];
        if (next) show(next);
        else setCurrentId(null);
      },
    }),
    [api, edit, show],
  );

  return { slides, currentId, canWrap, setCurrentId, actions };
}
