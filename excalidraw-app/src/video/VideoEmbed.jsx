import { memo, useEffect, useRef, useState } from "react";
import { pathFromFileLink } from "../../../shared/videoLink.mjs";
import { playButtonSize, registerPlayer } from "./videoPlayback";
import "./VideoEmbed.css";

// Why a video's box shows words instead of the video.
// how long a pause waits to see whether it was the start of a seek
const SCRUB_MS = 120;

export const VIDEO_PROBLEMS = {
  missing: "Video not found",
  unreadable: "The app isn't allowed to read this video",
  "not-video": "This file isn't a video",
  unplayable: "The app can't play this video's format",
};

const fileName = (filePath) => (filePath ?? "").split("/").pop() || "Video";

// One video on the canvas, drawn inside its element's box by Excalidraw (renderEmbeddable).
// It asks main where the file is, plays it from there, and says so when it can't.
// With `autoplay` it plays, silent and looping, while it is on screen in the shown tab. A video
// never plays where it can't be seen: it stops there, and goes on when it is seen again.
const VideoEmbed = memo(function VideoEmbed({
  id,
  link,
  relativePath,
  drawingPath,
  width,
  height,
  autoplay = false,
  shown = true,
  onLocated,
  onLocate,
}) {
  // null while looking, then what main found
  const [found, setFound] = useState(null);
  const [unplayable, setUnplayable] = useState(false);
  // counts the looks: a new one also starts the video afresh
  const [look, setLook] = useState(0);
  const videoRef = useRef(null);
  // drawn over a video that isn't playing: a click on it plays (see useVideos)
  const [paused, setPaused] = useState(true);
  // A mark that swells and fades in the middle of the video each time it is played or paused,
  // so a click visibly did something. { kind: "play" | "pause", count }, or null.
  const [flash, setFlash] = useState(null);

  useEffect(() => {
    let current = true;
    const settle = (result) => {
      if (!current) return;
      setFound(result);
      setUnplayable(false);
      if (result.status === "ok") onLocated?.(id, result);
    };
    window.electronAPI
      .locateVideo({ link, relativePath, drawingPath })
      .then(settle, () => settle({ status: "missing", path: pathFromFileLink(link) }));
    return () => {
      current = false;
    };
  }, [id, link, relativePath, drawingPath, look, onLocated]);

  const playing = found?.status === "ok" && !unplayable;

  // When the user comes back to the app the file may have changed: a video that had gone may
  // be back (a drive plugged in, a recording finished), and one that was here may be deleted.
  // A video that is still there is left as it is, playing or not.
  useEffect(() => {
    if (!found) return undefined;
    let current = true;
    const lookAgain = async () => {
      if (!playing) {
        setLook((count) => count + 1);
        return;
      }
      const now = await window.electronAPI
        .locateVideo({ link, relativePath, drawingPath })
        .catch(() => null);
      if (current && now && now.status !== "ok") setFound(now);
    };
    window.addEventListener("focus", lookAgain);
    return () => {
      current = false;
      window.removeEventListener("focus", lookAgain);
    };
  }, [found, playing, link, relativePath, drawingPath]);

  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video) return undefined;
    let onScreen = false;
    // true while the video is stopped only because it couldn't be seen: it goes on when it can
    let held = false;
    const sync = () => {
      // Full screen is being watched, whatever the page says about itself: going into it the
      // window changes, and for a moment the page counts as hidden.
      if (document.fullscreenElement) return;
      const seen = shown && onScreen && document.visibilityState === "visible";
      if (!seen) {
        if (!video.paused && !video.ended) {
          held = true;
          video.pause();
        }
      } else if (autoplay || held) {
        held = false;
        video.play()?.catch(() => {});
      }
    };
    const observer = new window.IntersectionObserver(
      (entries) => {
        onScreen = entries.at(-1).isIntersecting;
        sync();
      },
      { threshold: 0.2 },
    );
    observer.observe(video);
    document.addEventListener("visibilitychange", sync);
    // leaving full screen: what was held back while it lasted is settled now
    document.addEventListener("fullscreenchange", sync);
    sync();
    return () => {
      observer.disconnect();
      document.removeEventListener("visibilitychange", sync);
      document.removeEventListener("fullscreenchange", sync);
    };
  }, [playing, autoplay, shown, look]);

  useEffect(() => {
    const video = videoRef.current;
    if (!playing || !video) return undefined;
    const unregister = registerPlayer(id, video);
    const sync = () => setPaused(video.paused || video.ended);
    const show = (kind) => setFlash((last) => ({ kind, count: (last?.count ?? 0) + 1 }));
    // Dragging or clicking the timeline of a playing video pauses it, seeks, and plays it again:
    // that is the player moving, not the user pausing and playing. A pause is held back for a
    // moment, and dropped with the play that follows it if a seek comes first.
    let heldPause = null;
    let scrubbing = false;
    const mark = (event) => {
      sync();
      if (event.type === "seeking") {
        if (heldPause === null) return;
        clearTimeout(heldPause);
        heldPause = null;
        scrubbing = true;
      } else if (event.type === "pause") {
        clearTimeout(heldPause);
        heldPause = setTimeout(() => {
          heldPause = null;
          // the end of the video is not something the user did
          if (!video.ended) show("pause");
        }, SCRUB_MS);
      } else if (event.type === "play") {
        if (!scrubbing) show("play");
        scrubbing = false;
      } else {
        scrubbing = false;
      }
    };
    const events = ["play", "pause", "ended", "seeking"];
    for (const event of events) video.addEventListener(event, mark);
    sync();
    return () => {
      unregister();
      clearTimeout(heldPause);
      for (const event of events) video.removeEventListener(event, mark);
    };
  }, [id, playing, look]);

  // the mark is taken away once it has faded (a little after the animation in VideoEmbed.css)
  useEffect(() => {
    if (!flash) return undefined;
    const timer = setTimeout(() => setFlash(null), 600);
    return () => clearTimeout(timer);
  }, [flash]);

  if (!found) return <div className="video-embed video-embed--note" />;

  if (!playing) {
    const problem = unplayable ? "unplayable" : found.status;
    return (
      <div className="video-embed video-embed--note" data-video-problem={problem}>
        <span className="video-embed__name">{fileName(found.path)}</span>
        <span>{VIDEO_PROBLEMS[problem] ?? VIDEO_PROBLEMS.missing}</span>
        {found.path && <span className="video-embed__path">{found.path}</span>}
        <div className="video-embed__actions">
          <button type="button" onClick={() => onLocate?.(id)}>
            Locate…
          </button>
          {unplayable && (
            <button type="button" onClick={() => window.electronAPI.openVideo(found.path)}>
              Open in Player
            </button>
          )}
        </div>
      </div>
    );
  }

  const button = playButtonSize({ width: width ?? 0, height: height ?? 0 });
  return (
    <>
      <video
        key={look}
        ref={videoRef}
        className="video-embed"
        data-video-id={id}
        // a new address each look: a file that was unfinished or replaced is read afresh,
        // not answered from what was fetched before
        src={look ? `${found.url}?look=${look}` : found.url}
        controls
        playsInline
        preload="metadata"
        muted={autoplay}
        loop={autoplay}
        onError={() => setUnplayable(true)}
      />
      {flash && (
        <span
          key={flash.count}
          className="video-embed__flash"
          data-kind={flash.kind}
          style={{ width: button, height: button }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" width="55%" height="55%">
            <path
              d={flash.kind === "play" ? "M8 5v14l11-7z" : "M6 5h4v14H6zM14 5h4v14h-4z"}
              fill="currentColor"
            />
          </svg>
        </span>
      )}
      {paused && (
        <span
          className="video-embed__play"
          style={{ width: button, height: button }}
          aria-hidden="true"
        >
          <svg viewBox="0 0 24 24" width="55%" height="55%">
            <path d="M8 5v14l11-7z" fill="currentColor" />
          </svg>
        </span>
      )}
    </>
  );
});

export default VideoEmbed;
