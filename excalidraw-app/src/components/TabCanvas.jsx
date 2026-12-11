import { lazy, memo, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import useAutoSave from "../hooks/useAutoSave";
import useCanvasRelease from "../hooks/useCanvasRelease";
import useFileOperations from "../hooks/useFileOperations";
import { useLibraryBinding } from "../hooks/useLibrary";
import { getSceneSnapshot, serializeScene } from "../utils/sceneUtils";
import { createImageFileCache } from "../utils/imageFileCache";
import useFormulaEditor from "../hooks/useFormulaEditor";

// The dialogs, and the renderers they preview with (MathJax, highlight.js, the plotter), load
// the first time one opens rather than at launch.
const FormulaDialog = lazy(() => import("./FormulaDialog"));
const GraphDialog = lazy(() => import("./GraphDialog"));
const CodeDialog = lazy(() => import("./CodeDialog"));
import { LIBRARY_RETURN_URL } from "../../../shared/libraryUrl.mjs";

// Excalidraw sizes itself to its parent; the formula dialog lays over it
const fill = { position: "relative", width: "100%", height: "100%" };

// One drawing. It stays mounted while hidden so undo, selection and pasted images survive a switch.
// Memoized, and App's callbacks are stable, so a change to one tab doesn't re-render the others.
const TabCanvas = memo(function TabCanvas({
  tabId,
  startupPath,
  config,
  newDrawingAppState,
  theme,
  active,
  onState,
  onReady,
  onActiveApi,
  onApi,
  onThemeChange,
}) {
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  const sceneElementsRef = useRef(null);
  const appStateRef = useRef(null);
  // image data this drawing has shown, for images undo brings back after Excalidraw dropped it
  const [imageFileCache] = useState(createImageFileCache);

  const handleReady = useCallback((actions) => onReady(tabId, actions), [onReady, tabId]);
  const handleState = useCallback((state) => onState(tabId, state), [onState, tabId]);

  const getSerializedScene = useCallback(
    () => serializeScene(sceneElementsRef, appStateRef, excalidrawAPI, imageFileCache),
    [excalidrawAPI, imageFileCache],
  );

  const saver = useAutoSave({
    config,
    getSerializedScene,
    onStateChange: handleState,
  });

  const { initialData } = useFileOperations({
    excalidrawAPI,
    saver,
    startupPath,
    onReady: handleReady,
    newDrawingAppState,
  });

  useLibraryBinding({ excalidrawAPI });
  const formulas = useFormulaEditor({ api: excalidrawAPI, active });
  const containerRef = useRef(null);
  const canvases = useCanvasRelease({ api: excalidrawAPI, active, containerRef });

  useEffect(() => {
    if (active && excalidrawAPI) onActiveApi(excalidrawAPI);
  }, [active, excalidrawAPI, onActiveApi]);

  // Every tab's editor, active or hidden, so Claude can draw in any open drawing.
  useEffect(() => {
    if (!excalidrawAPI || !onApi) return undefined;
    onApi(excalidrawAPI, canvases.wake);
    return () => onApi(null);
  }, [excalidrawAPI, onApi, canvases.wake]);

  const handleChange = useCallback(
    (sceneElements, appState, files) => {
      appStateRef.current = appState;
      sceneElementsRef.current = sceneElements;
      imageFileCache.remember(files);
      // e.g. undoing a dropped scene: hand the data back so the image draws and saves again
      const missing = imageFileCache.findMissing(sceneElements, files);
      if (missing.length > 0) excalidrawAPI?.addFiles(missing);
      saver.observe(getSceneSnapshot(sceneElements, appState));
      canvases.observe(appState);
      if (active) onThemeChange(appState.theme);
    },
    [saver, active, onThemeChange, imageFileCache, excalidrawAPI, canvases],
  );

  if (initialData === undefined || theme === undefined) return null;

  return (
    <div ref={containerRef} style={fill} onDoubleClickCapture={formulas.onDoubleClickCapture}>
      <Excalidraw
        tabKey={tabId}
        excalidrawAPI={setExcalidrawAPI}
        onChange={handleChange}
        initialData={initialData}
        theme={theme}
        libraryReturnUrl={LIBRARY_RETURN_URL}
        UIOptions={{
          canvasActions: {
            toggleTheme: true,
            loadScene: false,
            saveToActiveFile: false,
            export: false,
          },
        }}
      />
      <Suspense fallback={null}>
        {formulas.dialog?.kind === "graph" && (
          <GraphDialog
            key={formulas.dialog.id ?? "new-graph"}
            theme={theme}
            initialPlot={formulas.dialog.plot}
            onSubmit={formulas.submit}
            onCancel={formulas.cancel}
          />
        )}
        {formulas.dialog?.kind === "code" && (
          <CodeDialog
            key={formulas.dialog.id ?? "new-code"}
            theme={theme}
            initialCode={formulas.dialog.code}
            onSubmit={formulas.submit}
            onCancel={formulas.cancel}
          />
        )}
        {formulas.dialog?.kind === "formula" && (
          <FormulaDialog
            key={formulas.dialog.id ?? "new"}
            theme={theme}
            color={formulas.dialog.color}
            initialLatex={formulas.dialog.initialLatex}
            onSubmit={formulas.submit}
            onCancel={formulas.cancel}
          />
        )}
      </Suspense>
    </div>
  );
});

export default TabCanvas;
