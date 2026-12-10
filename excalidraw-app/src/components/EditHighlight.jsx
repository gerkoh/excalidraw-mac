import { useEffect, useRef } from "react";
import { highlightRects } from "../mcp/editHighlight";
import "./EditHighlight.css";

// How long the outline stays, fading in and out (matches EditHighlight.css).
export const FLASH_MS = 1400;

// Outlines the elements Claude just changed, then fades. It lays over the canvas and never
// touches the drawing. The outlines follow every frame, so they ride along with the
// camera as it glides to the new content.
const EditHighlight = ({ flash, theme, onDone }) => {
  const layerRef = useRef(null);

  useEffect(() => {
    const layer = layerRef.current;
    if (!layer) return undefined;
    const boxes = new Map();
    let frame;
    const draw = () => {
      const rects = highlightRects(
        flash.api.getSceneElementsIncludingDeleted(),
        flash.ids,
        flash.api.getAppState(),
      );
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
