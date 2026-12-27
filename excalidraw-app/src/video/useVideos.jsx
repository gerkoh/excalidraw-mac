import { useCallback, useEffect, useMemo, useRef } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { fileLink, isVideoLink, isVideoName } from "../../../shared/videoLink.mjs";
import { displaySize } from "../assistant/imageInsert";
import { probeVideo } from "./probeVideo";
import { FALLBACK_VIDEO_SIZE, insertVideo, isVideo, relinkVideo, videoPath } from "./videoScene";
import VideoEmbed, { VIDEO_PROBLEMS } from "./VideoEmbed";
import { isOnPlayButton, showFullScreen, togglePlayback } from "./videoPlayback";

// Excalidraw embeds only the sites it knows; a link to a video file is this app's to draw.
// Anything else is left to Excalidraw's own rules.
const validateEmbeddable = (link) => (isVideoLink(link) ? true : undefined);

const hasFiles = (event) => [...(event.dataTransfer?.types ?? [])].includes("Files");

// Videos for one tab: Edit → Insert Video…, a video file dropped on the canvas, and drawing each
// video in its box. `drawingPath` is the tab's file (null while Untitled), `autoplay` config.json's
// videoAutoplay, `shown` whether this tab is the one on screen.
export default function useVideos({ api, active, shown, drawingPath, autoplay }) {
  // Puts videos on the canvas, the first centred on `centre` (drawing coordinates; the middle
  // of the view without one) and each next one a step down and right. One undo step.
  const addVideos = useCallback(
    async (paths, centre) => {
      if (!api) return;
      let step = 0;
      for (const filePath of paths) {
        const located = await window.electronAPI.locateVideo({
          link: fileLink(filePath),
          drawingPath: drawingPath ?? undefined,
        });
        if (located.status !== "ok") {
          api.setToast({ message: `${VIDEO_PROBLEMS[located.status]}: ${filePath}` });
          continue;
        }
        const size = displaySize((await probeVideo(located.url)) ?? FALLBACK_VIDEO_SIZE);
        const at = centre && {
          x: centre.x - size.width / 2 + step * 32,
          y: centre.y - size.height / 2 + step * 32,
        };
        const { elements, selectedElementIds } = insertVideo(
          api.getSceneElementsIncludingDeleted(),
          api.getAppState(),
          located,
          size,
          at,
        );
        api.updateScene({
          elements,
          appState: { selectedElementIds },
          captureUpdate: CaptureUpdateAction.IMMEDIATELY,
        });
        step += 1;
      }
    },
    [api, drawingPath],
  );

  useEffect(() => {
    if (!active || !api) return undefined;
    return window.electronAPI.onMenuInsertVideo(async () => {
      const picked = await window.electronAPI.pickVideo();
      if (picked) addVideos([picked.path]);
    });
  }, [active, api, addVideos]);

  // Capture phase, so a dropped video comes here and not to Excalidraw, which takes only images.
  const onDropCapture = useCallback(
    (event) => {
      const videos = [...(event.dataTransfer?.files ?? [])].filter((file) =>
        isVideoName(file.name),
      );
      if (!api || videos.length === 0) return;
      event.preventDefault();
      event.stopPropagation();
      const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
      addVideos(videos.map((file) => window.electronAPI.pathForFile(file)).filter(Boolean), {
        x: (event.clientX - offsetLeft) / zoom.value - scrollX,
        y: (event.clientY - offsetTop) / zoom.value - scrollY,
      });
    },
    [api, addVideos],
  );
  // without this the drop never arrives
  const onDragOverCapture = useCallback((event) => {
    if (hasFiles(event)) event.preventDefault();
  }, []);

  // A click on the play button drawn over a video plays it, first time, and so does a click on
  // a button in the note of a video that can't be shown. Excalidraw on its own
  // wants one click in the middle of an embed to make it usable and a second to use it, and
  // shows nothing in between. A press that became a drag is a move, not a click.
  const pressRef = useRef(null);
  const onPointerDownCapture = useCallback((event) => {
    pressRef.current = { x: event.clientX, y: event.clientY };
  }, []);
  const onClickCapture = useCallback(
    (event) => {
      const press = pressRef.current;
      // only on the drawing itself: a video already in use takes its own clicks
      if (!api || !press || event.target?.tagName !== "CANVAS") return;
      if (Math.hypot(event.clientX - press.x, event.clientY - press.y) > 4) return;
      // Locate… and Open in Player, on a video that can't be shown: they lie under the canvas
      // until Excalidraw makes the embed usable, so the click is passed on to the one it is over
      const pane = event.currentTarget;
      for (const button of pane?.querySelectorAll?.(".video-embed__actions button") ?? []) {
        const box = button.getBoundingClientRect();
        if (
          event.clientX >= box.left &&
          event.clientX <= box.right &&
          event.clientY >= box.top &&
          event.clientY <= box.bottom
        ) {
          button.click();
          return;
        }
      }
      const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
      const x = (event.clientX - offsetLeft) / zoom.value - scrollX;
      const y = (event.clientY - offsetTop) / zoom.value - scrollY;
      const elements = api.getSceneElements();
      for (let i = elements.length - 1; i >= 0; i -= 1) {
        const element = elements[i];
        if (!isVideo(element) || element.angle) continue;
        if (isOnPlayButton(element, x - element.x, y - element.y)) {
          togglePlayback(element.id);
          return;
        }
      }
    },
    [api],
  );

  // Back from full screen, the video is still in use: its controls take clicks as they did
  // before. Excalidraw itself lets go of any embed when full screen ends, which left a video
  // that had just been watched answering nothing but its play button.
  useEffect(() => {
    if (!api) return undefined;
    let watched = null;
    const onChange = () => {
      const now = document.fullscreenElement;
      if (now) {
        watched = now.dataset?.videoId ?? null;
        return;
      }
      const id = watched;
      watched = null;
      if (!id) return;
      // after Excalidraw's own answer to the same event
      setTimeout(() => {
        const element = api.getSceneElements().find((each) => each.id === id);
        if (!isVideo(element)) return;
        api.updateScene({
          appState: { activeEmbeddable: { element, state: "active" } },
          captureUpdate: CaptureUpdateAction.NEVER,
        });
      }, 0);
    };
    // Escape leaves full screen, as on any player. The app does not do that by itself: the key
    // goes to the page, where without this only the drawing would hear it.
    const onKeyDown = (event) => {
      if (event.key !== "Escape" || !document.fullscreenElement?.dataset?.videoId) return;
      event.preventDefault();
      event.stopPropagation();
      document.exitFullscreen()?.catch?.(() => {});
    };
    document.addEventListener("fullscreenchange", onChange);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("fullscreenchange", onChange);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [api]);

  // A double-click anywhere on a video shows it full screen, as on any player, whether or not
  // it has been clicked before. (One already in use takes the double-click itself.)
  const onDoubleClickCapture = useCallback(
    (event) => {
      if (!api || event.target?.tagName !== "CANVAS") return;
      const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
      const x = (event.clientX - offsetLeft) / zoom.value - scrollX;
      const y = (event.clientY - offsetTop) / zoom.value - scrollY;
      const elements = api.getSceneElements();
      for (let i = elements.length - 1; i >= 0; i -= 1) {
        const element = elements[i];
        if (!isVideo(element) || element.angle) continue;
        const inside =
          x >= element.x &&
          x <= element.x + element.width &&
          y >= element.y &&
          y <= element.y + element.height;
        if (inside && showFullScreen(element.id)) {
          event.preventDefault();
          event.stopPropagation();
          return;
        }
      }
    },
    [api],
  );

  // Not an edit the user made: no undo step. The save that follows keeps where the file is now.
  const relink = useCallback(
    (id, where, captureUpdate) => {
      const elements = relinkVideo(api.getSceneElementsIncludingDeleted(), id, where);
      if (elements) api.updateScene({ elements, captureUpdate });
    },
    [api],
  );
  // found beside the drawing after a move, or the drawing was saved somewhere new
  const onLocated = useCallback(
    (id, located) => relink(id, located, CaptureUpdateAction.NEVER),
    [relink],
  );
  const onLocate = useCallback(
    async (id) => {
      // the dialog opens where the video was
      const missing = api.getSceneElements().find((element) => element.id === id);
      const picked = await window.electronAPI.pickVideo(videoPath(missing) ?? undefined);
      if (picked) relink(id, picked, CaptureUpdateAction.IMMEDIATELY);
    },
    [api, relink],
  );

  const renderEmbeddable = useMemo(
    () =>
      api &&
      ((element) =>
        isVideo(element) ? (
          <VideoEmbed
            id={element.id}
            link={element.link}
            width={element.width}
            height={element.height}
            relativePath={element.customData?.video?.relativePath}
            drawingPath={drawingPath ?? undefined}
            autoplay={autoplay}
            shown={shown}
            onLocated={onLocated}
            onLocate={onLocate}
          />
        ) : null),
    [api, drawingPath, autoplay, shown, onLocated, onLocate],
  );

  return {
    validateEmbeddable,
    renderEmbeddable,
    onDropCapture,
    onDragOverCapture,
    onPointerDownCapture,
    onClickCapture,
    onDoubleClickCapture,
  };
}
