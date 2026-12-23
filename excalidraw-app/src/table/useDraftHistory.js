import { useCallback, useRef, useState } from "react";

// A value being edited, with undo and redo: the table in the table editor. Every change is a
// step back, except typing: changes that carry the same `tag` (the field typed into) within a
// moment of each other are one step, so ⌘Z takes back a word and not a letter.
const TYPING_PAUSE_MS = 800;

export default function useDraftHistory(initial, { now = Date.now } = {}) {
  const [state, setState] = useState(() => ({ past: [], present: initial, future: [] }));
  const lastRef = useRef({ tag: null, at: 0 });

  const set = useCallback(
    (next, tag = null) => {
      const time = now();
      const typing =
        tag !== null && lastRef.current.tag === tag && time - lastRef.current.at < TYPING_PAUSE_MS;
      lastRef.current = { tag, at: time };
      setState((current) =>
        next === current.present
          ? current
          : {
              past: typing ? current.past : [...current.past, current.present],
              present: next,
              future: [],
            },
      );
    },
    [now],
  );

  const undo = useCallback(() => {
    lastRef.current = { tag: null, at: 0 };
    setState((current) =>
      current.past.length === 0
        ? current
        : {
            past: current.past.slice(0, -1),
            present: current.past.at(-1),
            future: [current.present, ...current.future],
          },
    );
  }, []);

  const redo = useCallback(() => {
    lastRef.current = { tag: null, at: 0 };
    setState((current) =>
      current.future.length === 0
        ? current
        : {
            past: [...current.past, current.present],
            present: current.future[0],
            future: current.future.slice(1),
          },
    );
  }, []);

  return {
    value: state.present,
    set,
    undo,
    redo,
    canUndo: state.past.length > 0,
    canRedo: state.future.length > 0,
  };
}
