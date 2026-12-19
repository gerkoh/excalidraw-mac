import { useEffect, useRef, useState } from "react";
import { exportToCanvas, getCommonBounds, hashElementsVersion } from "@excalidraw/excalidraw";

// Pictures redraw once a drawing has been still this long, so drawing never waits for them.
const SETTLE_MS = 250;
// Twice the widest the panel shows them, for Retina screens.
const PIXELS = 400;

const touches = (frame, [x1, y1, x2, y2]) =>
  x1 < frame.x + frame.width && x2 > frame.x && y1 < frame.y + frame.height && y2 > frame.y;

// Changes exactly when the slide's picture would.
const pictureKey = (frame, inside, appState, theme, files) =>
  [
    theme,
    appState.viewBackgroundColor,
    `${frame.x},${frame.y},${frame.width},${frame.height}`,
    ...inside.map(
      (element) =>
        `${element.id}:${element.versionNonce}${element.fileId && files[element.fileId] ? "+" : ""}`,
    ),
  ].join("|");

// One canvas per slide id, redrawn one at a time and only when something in that slide changed.
export default function useThumbnails({ api, slides, theme, enabled }) {
  const [pictures, setPictures] = useState(() => new Map());
  const drawn = useRef(new Map());

  useEffect(() => {
    if (!api || !enabled) return undefined;
    let cancelled = false;
    let timer = null;
    let running = false;
    let again = false;
    // the scene every slide's picture was last compared against, for this list of slides
    let checked = null;

    const redraw = async () => {
      if (running) {
        again = true;
        return;
      }
      running = true;
      do {
        again = false;
        const elements = api.getSceneElements();
        const appState = api.getAppState();
        const files = api.getFiles();
        // a pan or a zoom changes no picture: nothing to measure or compare
        const sceneKey = [
          elements.length,
          hashElementsVersion(elements),
          Object.keys(files).length,
          appState.viewBackgroundColor,
          theme,
        ].join("|");
        if (sceneKey === checked) continue;
        let complete = true;
        const shapes = elements
          .filter((element) => element.type !== "frame")
          .map((element) => ({ element, bounds: getCommonBounds([element]) }));
        const frames = new Map(
          elements.filter((element) => element.type === "frame").map((frame) => [frame.id, frame]),
        );
        for (const { id } of slides) {
          const frame = frames.get(id);
          if (!frame || frame.width <= 0 || frame.height <= 0) continue;
          const inside = shapes
            .filter(({ bounds }) => touches(frame, bounds))
            .map(({ element }) => element);
          // the export leaves out what belongs to another frame, though the canvas shows it
          const exported = inside.map((element) =>
            element.frameId && element.frameId !== id ? { ...element, frameId: null } : element,
          );
          const key = pictureKey(frame, inside, appState, theme, files);
          if (drawn.current.get(id)?.key === key) continue;
          try {
            const canvas = await exportToCanvas({
              elements: [...exported, frame],
              files,
              exportingFrame: frame,
              maxWidthOrHeight: PIXELS,
              appState: {
                exportBackground: true,
                viewBackgroundColor: appState.viewBackgroundColor,
                exportWithDarkMode: theme === "dark",
              },
            });
            if (cancelled) return;
            drawn.current.set(id, { key, canvas });
            setPictures(new Map([...drawn.current].map(([slide, entry]) => [slide, entry.canvas])));
          } catch (err) {
            complete = false;
            console.warn("[slides] Could not draw a slide's picture:", err);
          }
          // let clicks and drawing through between two pictures
          await new Promise((resolve) => setTimeout(resolve));
          if (cancelled) return;
        }
        if (complete) checked = sceneKey;
      } while (again);
      running = false;
    };

    for (const id of drawn.current.keys()) {
      if (!slides.some((slide) => slide.id === id)) drawn.current.delete(id);
    }
    // the first pictures right away, later ones once the drawing settles
    const schedule = (delay) => {
      clearTimeout(timer);
      timer = setTimeout(redraw, delay);
    };
    schedule(drawn.current.size === 0 ? 0 : SETTLE_MS);
    const unsubscribe = api.onChange(() => schedule(SETTLE_MS));
    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe();
    };
  }, [api, slides, theme, enabled]);

  return pictures;
}
