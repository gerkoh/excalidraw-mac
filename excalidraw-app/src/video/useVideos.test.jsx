import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import "../test/excalidrawTextStubs";

vi.mock("./videoPlayback", async (original) => ({
  ...(await original()),
  togglePlayback: vi.fn(() => true),
  showFullScreen: vi.fn((id) => id !== "no-player"),
}));
const { showFullScreen, togglePlayback } = await import("./videoPlayback");
const { default: useVideos } = await import("./useVideos");
const { insertVideo } = await import("./videoScene");

const view = {
  scrollX: 0,
  scrollY: 0,
  zoom: { value: 2 },
  offsetLeft: 100,
  offsetTop: 50,
  width: 1000,
  height: 600,
};
// a video 400 by 200 with its top-left at (10, 20) in the drawing
const { element: video } = insertVideo(
  [],
  view,
  { link: "file:///d/a.mov" },
  { width: 400, height: 200 },
  { x: 10, y: 20 },
);
// its middle on screen: (10 + 200) * 2 + 100, (20 + 100) * 2 + 50
const middle = { clientX: 520, clientY: 290 };

let elements;
const api = {
  getAppState: () => view,
  getSceneElements: () => elements,
  getSceneElementsIncludingDeleted: () => elements,
  updateScene: vi.fn(),
  setToast: vi.fn(),
};

// what is under the videos in the app: the formula editor's double-click
const onPaneDoubleClick = vi.fn();

function Pane() {
  const videos = useVideos({ api, active: true, shown: true, drawingPath: null, autoplay: false });
  return (
    <div
      data-testid="pane"
      onPointerDownCapture={videos.onPointerDownCapture}
      onClickCapture={videos.onClickCapture}
      onDoubleClickCapture={videos.onDoubleClickCapture}
      onDoubleClick={onPaneDoubleClick}
    >
      <canvas />
      <div className="video-embed__actions">
        <button type="button">Locate…</button>
      </div>
    </div>
  );
}

const press = (target, down, up = down) => {
  fireEvent.pointerDown(target, down);
  fireEvent.click(target, up);
};

beforeEach(() => {
  elements = [video];
  window.electronAPI = { onMenuInsertVideo: () => () => {} };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("useVideos: clicks on a video", () => {
  it("plays a video on one click on its play button, at any zoom", () => {
    const { container } = render(<Pane />);
    press(container.querySelector("canvas"), middle);
    expect(togglePlayback).toHaveBeenCalledWith(video.id);
  });

  it("leaves alone a click elsewhere on the video, a drag, and a video that takes its own clicks", () => {
    const { container, getByTestId } = render(<Pane />);
    const canvas = container.querySelector("canvas");
    // its bottom-left corner, where a click selects it
    press(canvas, { clientX: 130, clientY: 440 });
    // pressed on the button and let go somewhere else: it was moved
    press(canvas, middle, { clientX: 560, clientY: 290 });
    // not the canvas: the video is in use and has the click itself
    press(getByTestId("pane"), middle);
    expect(togglePlayback).not.toHaveBeenCalled();
  });

  it("plays the top video where two overlap, and skips one that is turned", () => {
    const above = { ...video, id: "above" };
    elements = [video, above];
    const { container } = render(<Pane />);
    press(container.querySelector("canvas"), middle);
    expect(togglePlayback).toHaveBeenCalledWith("above");

    togglePlayback.mockClear();
    elements = [video, { ...above, angle: 1 }];
    press(container.querySelector("canvas"), middle);
    expect(togglePlayback).toHaveBeenCalledWith(video.id);
  });

  it("passes a click on to the button it is over in the note of a video that can't be shown", () => {
    const { container, getByText } = render(<Pane />);
    const button = getByText("Locate…");
    button.getBoundingClientRect = () => ({ left: 500, right: 560, top: 280, bottom: 300 });
    const clicked = vi.fn();
    button.addEventListener("click", clicked);
    press(container.querySelector("canvas"), middle);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(togglePlayback).not.toHaveBeenCalled();
  });
});

describe("useVideos: a double-click on a video", () => {
  it("shows the video full screen from anywhere on it, and nothing else gets the double-click", () => {
    const { container } = render(<Pane />);
    const canvas = container.querySelector("canvas");
    // its bottom-left corner: not the play button
    fireEvent.doubleClick(canvas, { clientX: 130, clientY: 440 });
    expect(showFullScreen).toHaveBeenCalledWith(video.id);
    expect(onPaneDoubleClick).not.toHaveBeenCalled();
  });

  it("leaves a double-click off the video, or on one with no player, to whatever else wants it", () => {
    const { container } = render(<Pane />);
    const canvas = container.querySelector("canvas");
    fireEvent.doubleClick(canvas, { clientX: 105, clientY: 60 });
    expect(showFullScreen).not.toHaveBeenCalled();
    expect(onPaneDoubleClick).toHaveBeenCalledTimes(1);

    // its file is missing: there is nothing to show
    elements = [{ ...video, id: "no-player" }];
    fireEvent.doubleClick(canvas, middle);
    expect(showFullScreen).toHaveBeenCalledWith("no-player");
    expect(onPaneDoubleClick).toHaveBeenCalledTimes(2);
  });
});

describe("useVideos: back from full screen", () => {
  const fullscreen = (element) => {
    Object.defineProperty(document, "fullscreenElement", { value: element, configurable: true });
    document.dispatchEvent(new window.Event("fullscreenchange"));
  };

  it("keeps the video that was watched in use, and leaves other full screens alone", () => {
    vi.useFakeTimers();
    try {
      render(<Pane />);
      const player = document.createElement("video");
      player.dataset.videoId = video.id;
      fullscreen(player);
      expect(api.updateScene).not.toHaveBeenCalled();
      fullscreen(null);
      vi.runAllTimers();
      expect(api.updateScene).toHaveBeenCalledWith({
        appState: { activeEmbeddable: { element: video, state: "active" } },
        captureUpdate: "NEVER",
      });

      // something else went full screen (a web embed, a presentation), or the video was
      // deleted meanwhile
      api.updateScene.mockClear();
      fullscreen(document.createElement("div"));
      fullscreen(null);
      fullscreen(player);
      elements = [];
      fullscreen(null);
      vi.runAllTimers();
      expect(api.updateScene).not.toHaveBeenCalled();
    } finally {
      fullscreen(null);
      vi.useRealTimers();
    }
  });

  it("leaves full screen on Escape, and only when it is a video that is full screen", () => {
    document.exitFullscreen = vi.fn(async () => {});
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    try {
      render(<Pane />);
      const player = document.createElement("video");
      player.dataset.videoId = video.id;
      fullscreen(player);
      fireEvent.keyDown(window, { key: "Escape" });
      expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
      // the drawing doesn't also take it, to drop its selection
      expect(heard).not.toHaveBeenCalled();
      fireEvent.keyDown(window, { key: "a" });
      expect(document.exitFullscreen).toHaveBeenCalledTimes(1);

      // nothing full screen, or something that isn't a video: Escape is the drawing's
      fullscreen(null);
      fireEvent.keyDown(window, { key: "Escape" });
      fullscreen(document.createElement("div"));
      fireEvent.keyDown(window, { key: "Escape" });
      expect(document.exitFullscreen).toHaveBeenCalledTimes(1);
      expect(heard).toHaveBeenCalledTimes(3);
    } finally {
      fullscreen(null);
      window.removeEventListener("keydown", heard);
      delete document.exitFullscreen;
    }
  });
});
