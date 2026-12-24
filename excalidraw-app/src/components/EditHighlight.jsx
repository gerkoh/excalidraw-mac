import { useEffect, useRef } from "react";
import { hashElementsVersion } from "@excalidraw/excalidraw";
import { canvasArea, highlightRects } from "../assistant/editHighlight";
import "./EditHighlight.css";

// How long the outline stays, fading in and out (matches EditHighlight.css).
export const FLASH_MS = 1400;

// Outlines the elements an assistant just changed, then fades. It lays over the canvas and never
// touches the drawing. Nothing about where an outline goes is remembered: every frame it is
// placed again from where the element and the view are at that moment, so it rides along
// while the user pans or zooms, the camera glides to the new content, an element is moved, or
// the canvas itself moves (the Slides panel opening beside it, the window being resized).
const EditHighlight = ({ flash, theme, onDone }) => {
  const layerRef = useRef(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;
    const boxes = new Map();
    let frame;
    // the elements by id, made again only when the drawing changes, not on each of ~170 frames
    let indexed = { version: null, byId: null };
    const place = () => {
      const appState = flash.api.getAppState();
      // the layer sits exactly on the canvas, wherever in the tab's area that is
      const area = canvasArea(appState, layer.parentElement.getBoundingClientRect());
      layer.style.left = `${area.left}px`;
      layer.style.top = `${area.top}px`;
      layer.style.width = `${area.width}px`;
      layer.style.height = `${area.height}px`;
      const elements = flash.api.getSceneElementsIncludingDeleted();
      const version = `${elements.length}:${hashElementsVersion(elements)}`;
      if (version !== indexed.version) {
        indexed = { version, byId: new Map(elements.map((element) => [element.id, element])) };
      }
      const rects = highlightRects(elements, flash.ids, appState, indexed.byId);
      const seen = new Set();
      for (const rect of rects) {
        let box = boxes.get(rect.id);
        if (!box) {
          box = document.createElement("div");
          box.className = "edit-highlight-box";
          layer.appendChild(box);
          boxes.set(rect.id, box);
        }
        box.style.transform = `translate(${rect.left}px, ${rect.top}px)`;
        box.style.width = `${rect.width}px`;
        box.style.height = `${rect.height}px`;
        seen.add(rect.id);
      }
      for (const [id, box] of boxes) {
        if (!seen.has(id)) {
          box.remove();
          boxes.delete(id);
        }
      }
    };
    const draw = () => {
      try {
        place();
      } catch (error) {
        // an outline left where it last was would mark nothing once the view moves: none at
        // all is better than a wrong one
        console.warn("[highlight] Could not place the outlines:", error);
        boxes.forEach((box) => box.remove());
        boxes.clear();
        return;
      }
      frame = window.requestAnimationFrame(draw);
    };
    draw();
    const timer = setTimeout(onDone, FLASH_MS);
    return () => {
      window.cancelAnimationFrame(frame);
      clearTimeout(timer);
      boxes.forEach((box) => box.remove());
    };
  }, [flash, onDone]);

  return <div ref={layerRef} className="edit-highlight" data-theme={theme} aria-hidden="true" />;
};

export default EditHighlight;
