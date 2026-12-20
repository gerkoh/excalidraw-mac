import { useEffect, useState } from "react";
import { hashElementsVersion } from "@excalidraw/excalidraw";
import { carryLinks } from "./transition";
import "./CarryLinks.css";

// An experiment: the links between a thing and its copy on the next slide, drawn over the canvas
// as curved lines, the way a prototyping tool shows what leads where. These are what move when
// the slides are presented. With something selected, only its links are shown.
export default function CarryLinks({ api }) {
  const [lines, setLines] = useState([]);

  useEffect(() => {
    let frame = 0;
    let links = [];
    let version = null;
    let shown = "";
    const draw = () => {
      frame = 0;
      const elements = api.getSceneElements();
      const now = `${elements.length}:${hashElementsVersion(elements)}`;
      if (now !== version) {
        version = now;
        links = carryLinks(elements);
      }
      const { scrollX, scrollY, zoom, selectedElementIds = {} } = api.getAppState();
      const chosen = links.filter(
        (link) => selectedElementIds[link.from.id] || selectedElementIds[link.to.id],
      );
      const at = (x, y) => [(x + scrollX) * zoom.value, (y + scrollY) * zoom.value];
      const next = (chosen.length ? chosen : links).map((link) => {
        // out of the side of the box that faces its copy, and into the facing side of the copy
        const forward = link.to.x >= link.from.x;
        const [x1, y1] = at(
          link.from.x + (forward ? link.from.width : 0),
          link.from.y + link.from.height / 2,
        );
        const [x2, y2] = at(
          link.to.x + (forward ? 0 : link.to.width),
          link.to.y + link.to.height / 2,
        );
        const reach = Math.max(40, Math.abs(x2 - x1) / 2) * (forward ? 1 : -1);
        return {
          key: `${link.from.id}>${link.to.id}`,
          path: `M${x1},${y1} C${x1 + reach},${y1} ${x2 - reach},${y2} ${x2},${y2}`,
          start: [x1, y1],
          end: [x2, y2],
          strong: chosen.length > 0,
        };
      });
      const signature = JSON.stringify(next);
      if (signature === shown) return;
      shown = signature;
      setLines(next);
    };
    const later = () => {
      if (!frame) frame = window.requestAnimationFrame(draw);
    };
    later();
    const stop = api.onChange(later);
    return () => {
      stop();
      window.cancelAnimationFrame(frame);
    };
  }, [api]);

  if (lines.length === 0) return null;
  return (
    <svg className="carry-links" aria-hidden="true">
      <defs>
        <marker
          id="carry-links-head"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto"
        >
          <path d="M1 1 9 5 1 9" />
        </marker>
      </defs>
      {lines.map((line) => (
        <g key={line.key} data-strong={line.strong || undefined}>
          <path d={line.path} markerEnd="url(#carry-links-head)" />
          <circle cx={line.start[0]} cy={line.start[1]} r="4" />
        </g>
      ))}
    </svg>
  );
}
