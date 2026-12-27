import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import useAutoSave from "../hooks/useAutoSave";
import useCanvasFocus from "../hooks/useCanvasFocus";
import useCanvasRelease from "../hooks/useCanvasRelease";
import useFileOperations from "../hooks/useFileOperations";
import { useLibraryBinding } from "../hooks/useLibrary";
import { getSceneSnapshot, serializeScene } from "../utils/sceneUtils";
import { createImageFileCache } from "../utils/imageFileCache";
import useFormulaEditor from "../hooks/useFormulaEditor";
import CanvasMenu from "./CanvasMenu";
import PresentationStage from "../slides/PresentationStage";
import CarryLinks from "../slides/CarryLinks";
import SlidesPanel from "../slides/SlidesPanel";
import useSlides from "../slides/useSlides";
import { playableSlides, selectedSlideId } from "../slides/slideModel";
import { linkedId, linkedSlideId } from "../slides/links";
import { reducedMotion } from "../slides/camera";
import useElbowSides from "../assistant/useElbowSides";
import useVideos from "../video/useVideos";

// The dialogs, and the renderers they preview with (MathJax, highlight.js, the plotter), load
// the first time one opens rather than at launch.
const FormulaDialog = lazy(() => import("./FormulaDialog"));
const GraphDialog = lazy(() => import("./GraphDialog"));
const CodeDialog = lazy(() => import("./CodeDialog"));
const TableDialog = lazy(() => import("./TableDialog"));
import { LIBRARY_RETURN_URL } from "../../../shared/libraryUrl.mjs";

// the slides panel beside the canvas; Excalidraw sizes itself to its pane, and the dialogs and the
// presentation lay over it
const row = { display: "flex", width: "100%", height: "100%" };
const fill = { position: "relative", flex: 1, minWidth: 0, height: "100%" };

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
  slidesShown = false,
  slideLinksShown = true,
  presenting = false,
  onPresent,
  presentingWindowed = false,
  onTogglePresentingWindowed,
  onEndPresentation,
}) {
  const [excalidrawAPI, setExcalidrawAPI] = useState(null);
  const sceneElementsRef = useRef(null);
  const appStateRef = useRef(null);
  // image data this drawing has shown, for images undo brings back after Excalidraw dropped it
  const [imageFileCache] = useState(createImageFileCache);

  const handleReady = useCallback((actions) => onReady(tabId, actions), [onReady, tabId]);
  // this drawing's file, which a video is looked for beside; null while Untitled
  const [drawingPath, setDrawingPath] = useState(null);
  const handleState = useCallback(
    (state) => {
      setDrawingPath(state.filePath ?? null);
      onState(tabId, state);
    },
    [onState, tabId],
  );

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
  const formulas = useFormulaEditor({ api: excalidrawAPI, active: active && !presenting });
  const videos = useVideos({
    api: excalidrawAPI,
    active: active && !presenting,
    shown: active,
    drawingPath,
    autoplay: config?.videoAutoplay === true,
  });
  const containerRef = useRef(null);
  // A link to something in this drawing shows it: its slide when it is on one, or else the
  // thing itself. Without this Excalidraw would try to load the link as a page; a web link
  // still opens in the browser.
  const openLink = useCallback(
    (element, event) => {
      const id = linkedId(element.link);
      if (!id) return;
      event.preventDefault();
      const elements = excalidrawAPI.getSceneElements();
      const target = elements.find((other) => other.id === (linkedSlideId(elements, id) ?? id));
      if (!target) return;
      excalidrawAPI.scrollToContent(target, {
        fitToViewport: true,
        viewportZoomFactor: 0.9,
        animate: !reducedMotion(),
        duration: 250,
      });
    },
    [excalidrawAPI],
  );
  const canvases = useCanvasRelease({ api: excalidrawAPI, active, containerRef });

  useEffect(() => {
    if (active && excalidrawAPI) onActiveApi(excalidrawAPI);
  }, [active, excalidrawAPI, onActiveApi]);

  // --- Slides ---

  const { slides, currentId, canWrap, setCurrentId, actions } = useSlides({
    api: excalidrawAPI,
    enabled: slidesShown,
  });
  const [startId, setStartId] = useState(null);
  // While presenting, the scroll, zoom and grid from before it: what saves write, so showing a
  // drawing never changes its file. Null otherwise.
  const savedViewRef = useRef(null);

  // `from` is a slide to start at; without one, the panel's current slide (which follows the canvas
  // selection), or with the panel hidden the slide being worked on, else the first
  const present = useCallback(
    (from, options) => {
      if (!excalidrawAPI) return;
      const elements = excalidrawAPI.getSceneElements();
      // nothing to show: the panel says how to make a slide
      if (playableSlides(elements).length === 0) {
        window.electronAPI.setSlidesShown(true);
        return;
      }
      const { selectedElementIds } = excalidrawAPI.getAppState();
      setStartId(
        from ?? (slidesShown ? currentId : null) ?? selectedSlideId(elements, selectedElementIds),
      );
      onPresent(tabId, options);
    },
    [excalidrawAPI, slidesShown, currentId, onPresent, tabId],
  );

  const presentFromStart = useCallback(
    (options) =>
      present(excalidrawAPI && playableSlides(excalidrawAPI.getSceneElements())[0]?.id, options),
    [excalidrawAPI, present],
  );

  useEffect(() => {
    if (!active || presenting) return undefined;
    return window.electronAPI.onMenuPresent((_event, { fromStart, fullScreen } = {}) =>
      fromStart ? presentFromStart({ fullScreen }) : present(undefined, { fullScreen }),
    );
  }, [active, presenting, present, presentFromStart]);

  useEffect(() => {
    if (!active || presenting) return undefined;
    return window.electronAPI.onMenuCarryToNextSlide(() => actions.carryToNext());
  }, [active, presenting, actions]);

  // memoized, since a new child makes Excalidraw render again
  const menu = useMemo(
    () => (
      <CanvasMenu
        slidesShown={slidesShown}
        onToggleSlides={() => window.electronAPI.setSlidesShown(!slidesShown)}
        slideLinksShown={slideLinksShown}
        onToggleSlideLinks={() => window.electronAPI.setSlideLinksShown(!slideLinksShown)}
        onPresent={() => present()}
      />
    ),
    [slidesShown, slideLinksShown, present],
  );

  const focusCanvas = useCallback(
    () =>
      containerRef.current?.querySelector(".excalidraw-container")?.focus({ preventScroll: true }),
    [],
  );
  useCanvasFocus({
    enabled: active && !presenting && Boolean(excalidrawAPI) && !formulas.dialog,
    focusCanvas,
    slidesShown,
  });

  const endPresentation = useCallback(
    (slideId) => {
      if (slideId) setCurrentId(slideId);
      onEndPresentation();
      focusCanvas();
    },
    [setCurrentId, onEndPresentation, focusCanvas],
  );

  // Excalidraw listens for keys on its own element, which doesn't hold the panel
  const sendKeyToCanvas = useCallback(({ key, code, metaKey, shiftKey }) => {
    containerRef.current?.querySelector(".excalidraw-container")?.dispatchEvent(
      new window.KeyboardEvent("keydown", {
        key,
        code,
        metaKey,
        shiftKey,
        bubbles: true,
        cancelable: true,
      }),
    );
  }, []);

  // What an assistant draws with. During a presentation it can still edit, but not move the camera or
  // the selection under the presenter.
  // The slide on screen while presenting, or else the one picked in the Slides panel. An assistant is
  // told about it: the canvas selection alone doesn't say which slide "this slide" is.
  const stageSlideRef = useRef(null);
  const onStageSlide = useCallback((id) => {
    stageSlideRef.current = id;
  }, []);
  const panelSlideRef = useRef(null);
  useEffect(() => {
    panelSlideRef.current = slidesShown ? currentId : null;
  }, [slidesShown, currentId]);

  const assistantApi = useMemo(
    () =>
      excalidrawAPI && {
        ...excalidrawAPI,
        getCurrentSlideId: () => stageSlideRef.current ?? panelSlideRef.current,
        scrollToContent: (...args) => {
          if (!savedViewRef.current) excalidrawAPI.scrollToContent(...args);
        },
        updateScene: ({ appState, ...scene }) =>
          excalidrawAPI.updateScene(
            appState && !savedViewRef.current ? { ...scene, appState } : scene,
          ),
      },
    [excalidrawAPI],
  );

  // Every tab's editor, active or hidden, so an assistant can draw in any open drawing.
  useEffect(() => {
    if (!assistantApi || !onApi) return undefined;
    onApi(assistantApi, canvases.wake);
    return () => onApi(null);
  }, [assistantApi, onApi, canvases.wake]);

  useElbowSides(excalidrawAPI);

  const handleChange = useCallback(
    (sceneElements, liveAppState, files) => {
      const appState = savedViewRef.current
        ? { ...liveAppState, ...savedViewRef.current }
        : liveAppState;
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
    <div style={row}>
      {slidesShown && !presenting && (
        <SlidesPanel
          api={excalidrawAPI}
          active={active}
          theme={theme}
          slides={slides}
          currentId={currentId}
          canWrap={canWrap}
          actions={actions}
          onPresent={present}
          onPresentFromStart={presentFromStart}
          onHide={() => window.electronAPI.setSlidesShown(false)}
          onFocusCanvas={focusCanvas}
          onCanvasKey={sendKeyToCanvas}
        />
      )}
      <div
        ref={containerRef}
        className="canvas-pane"
        style={fill}
        data-presenting={presenting || undefined}
        onDoubleClickCapture={(event) => {
          // a video takes its double-click (full screen); anything else is a formula's to open
          videos.onDoubleClickCapture(event);
          if (!event.isPropagationStopped()) formulas.onDoubleClickCapture(event);
        }}
        onDropCapture={videos.onDropCapture}
        onDragOverCapture={videos.onDragOverCapture}
        onPointerDownCapture={videos.onPointerDownCapture}
        onClickCapture={videos.onClickCapture}
      >
        <Excalidraw
          tabKey={tabId}
          excalidrawAPI={setExcalidrawAPI}
          onChange={handleChange}
          initialData={initialData}
          theme={theme}
          libraryReturnUrl={LIBRARY_RETURN_URL}
          onLinkOpen={openLink}
          validateEmbeddable={videos.validateEmbeddable}
          renderEmbeddable={videos.renderEmbeddable ?? undefined}
          UIOptions={{
            canvasActions: {
              toggleTheme: true,
              loadScene: false,
              saveToActiveFile: false,
              export: false,
            },
          }}
        >
          {menu}
        </Excalidraw>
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
          {formulas.dialog?.kind === "table" && (
            <TableDialog
              key={formulas.dialog.id ?? "new-table"}
              theme={theme}
              initialTable={formulas.dialog.table}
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
        {slidesShown && slideLinksShown && !presenting && excalidrawAPI && (
          <CarryLinks api={excalidrawAPI} />
        )}
        {presenting && excalidrawAPI && (
          <PresentationStage
            api={excalidrawAPI}
            startId={startId}
            theme={theme}
            savedViewRef={savedViewRef}
            windowed={presentingWindowed}
            onToggleWindowed={onTogglePresentingWindowed}
            onEnd={endPresentation}
            onSlide={onStageSlide}
          />
        )}
      </div>
    </div>
  );
});

export default TabCanvas;
