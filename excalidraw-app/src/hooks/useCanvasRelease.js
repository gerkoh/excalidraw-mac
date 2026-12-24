import { useCallback, useEffect, useLayoutEffect, useRef } from "react";

// A hidden tab keeps its editor mounted (undo, selection, pasted images), but its two canvases
// stay the size of the window in device pixels: about 21 MB each on a full-size Retina window,
// held by the GPU process, so 42 MB a tab whether anyone looks at it or not.
//
// A tab hidden and untouched for RELEASE_MS gives that memory back by setting its canvas size
// to 0 (Excalidraw sizes its canvases from appState.width/height). Showing the tab sizes them
// to the tab again before it paints. An assistant working in a hidden tab wakes it first (`wake`), so
// fitting the view and placing things use the real viewport. Recently used tabs keep their
// canvases, so switching back and forth never redraws.
export const RELEASE_MS = 60000;

const isReleased = (api) => api.getAppState().width === 0;

export default function useCanvasRelease({ api, active, containerRef }) {
  const timerRef = useRef(null);
  // read by the stable callbacks below, so passing them on never re-runs anyone's effects
  const apiRef = useRef(api);
  const activeRef = useRef(active);
  // declared before the effect that uses them, so they are current when it runs
  useLayoutEffect(() => {
    apiRef.current = api;
    activeRef.current = active;
  });

  const cancel = useCallback(() => {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }, []);

  // sized to what Excalidraw itself measures: its container, which fills this tab
  const restore = useCallback(() => {
    cancel();
    const current = apiRef.current;
    const container = containerRef.current;
    if (!current || !container || !isReleased(current)) return;
    const measured = container.querySelector(".excalidraw-container") ?? container;
    const { width, height } = measured.getBoundingClientRect();
    current.updateScene({ appState: { width, height } });
  }, [cancel, containerRef]);

  const scheduleRelease = useCallback(() => {
    cancel();
    if (activeRef.current || !apiRef.current) return;
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      const current = apiRef.current;
      if (activeRef.current || !current || isReleased(current)) return;
      current.updateScene({ appState: { width: 0, height: 0 } });
    }, RELEASE_MS);
  }, [cancel]);

  // before paint, so a tab being shown never flashes blank
  useLayoutEffect(() => {
    if (!api) return;
    if (active) restore();
    else scheduleRelease();
  }, [api, active, restore, scheduleRelease]);

  useEffect(() => cancel, [cancel]);

  // Every change in a hidden tab (an assistant editing it, or a window resize that sized its
  // canvases again) restarts the countdown.
  const observe = useCallback(
    (appState) => {
      if (!activeRef.current && appState.width > 0) scheduleRelease();
    },
    [scheduleRelease],
  );

  const wake = useCallback(() => {
    restore();
    scheduleRelease();
  }, [restore, scheduleRelease]);

  return { observe, wake };
}
