import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import VideoEmbed from "./VideoEmbed";
import { playbackOf } from "./videoPlayback";

const link = "file:///Users/me/take.mov";
const found = {
  status: "ok",
  path: "/Users/me/take.mov",
  link,
  url: "excalidraw-video://local/Users/me/take.mov",
  relativePath: null,
};

let observers;
let play;
let pause;

beforeEach(() => {
  observers = [];
  window.IntersectionObserver = class {
    constructor(callback) {
      this.callback = callback;
      observers.push(this);
    }
    observe() {}
    disconnect() {
      this.gone = true;
    }
  };
  play = vi.spyOn(window.HTMLMediaElement.prototype, "play").mockResolvedValue();
  pause = vi.spyOn(window.HTMLMediaElement.prototype, "pause").mockReturnValue();
  window.electronAPI = {
    locateVideo: vi.fn(async () => found),
    openVideo: vi.fn(),
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const show = async (props = {}) => {
  const view = render(<VideoEmbed id="v1" link={link} {...props} />);
  await act(async () => {});
  return view;
};
// the video comes on or goes off the screen
const onScreen = (isIntersecting) =>
  act(() =>
    observers
      .filter((each) => !each.gone)
      .at(-1)
      .callback([{ isIntersecting }]),
  );

describe("VideoEmbed", () => {
  it("plays the video main found, with its controls, and reports where it is", async () => {
    const onLocated = vi.fn();
    const { container } = await show({
      relativePath: "take.mov",
      drawingPath: "/Users/me/plan.excalidraw",
      onLocated,
    });
    expect(window.electronAPI.locateVideo).toHaveBeenCalledWith({
      link,
      relativePath: "take.mov",
      drawingPath: "/Users/me/plan.excalidraw",
    });
    const video = container.querySelector("video");
    expect(video.src).toBe(found.url);
    expect(video.controls).toBe(true);
    expect(video.preload).toBe("metadata");
    expect(onLocated).toHaveBeenCalledWith("v1", found);
  });

  it("waits to be played unless autoplay is on, and then plays silent, on a loop, only while seen", async () => {
    const still = await show();
    onScreen(true);
    expect(play).not.toHaveBeenCalled();
    expect(still.container.querySelector("video").muted).toBe(false);
    still.unmount();

    const { container, rerender } = await show({ autoplay: true });
    const video = container.querySelector("video");
    playable(video);
    expect(video.muted).toBe(true);
    expect(video.loop).toBe(true);
    // not yet on screen
    expect(play).not.toHaveBeenCalled();
    onScreen(true);
    expect(play).toHaveBeenCalledTimes(1);
    onScreen(false);
    expect(pause).toHaveBeenCalled();

    // another tab is shown: it stops, and doesn't start there
    onScreen(true);
    play.mockClear();
    pause.mockClear();
    rerender(<VideoEmbed id="v1" link={link} autoplay shown={false} />);
    expect(pause).toHaveBeenCalled();
    onScreen(true);
    expect(play).not.toHaveBeenCalled();
  });

  it("shows a play button over a video that isn't playing, and where the user is can be read", async () => {
    const { container } = await show({ width: 720, height: 405 });
    const video = container.querySelector("video");
    const button = () => container.querySelector(".video-embed__play");
    expect(button().style.width).toBe("88px");

    Object.defineProperties(video, {
      readyState: { value: 4, configurable: true },
      paused: { value: false, configurable: true },
      currentTime: { value: 7.26, configurable: true },
      duration: { value: 30, configurable: true },
    });
    fireEvent.play(video);
    expect(button()).toBeNull();
    expect(playbackOf("v1")).toEqual({ at: 7.3, length: 30, playing: true });

    Object.defineProperty(video, "paused", { value: true, configurable: true });
    fireEvent.pause(video);
    expect(button()).not.toBeNull();

    cleanup();
    expect(playbackOf("v1")).toBeNull();
  });

  it("answers a play or a pause with a mark that swells and goes, and not the video's own end", async () => {
    const { container } = await show({ width: 720, height: 405 });
    const video = container.querySelector("video");
    const flash = () => container.querySelector(".video-embed__flash");
    // nothing until the user does something
    expect(flash()).toBeNull();

    vi.useFakeTimers();
    try {
      fireEvent.play(video);
      expect(flash().dataset.kind).toBe("play");
      const first = flash();
      fireEvent.pause(video);
      act(() => vi.advanceTimersByTime(150));
      expect(flash().dataset.kind).toBe("pause");
      // a new mark each time, so it runs again from the start
      expect(flash()).not.toBe(first);
      fireEvent.play(video);
      act(() => vi.advanceTimersByTime(600));
      expect(flash()).toBeNull();

      fireEvent.ended(video);
      act(() => vi.advanceTimersByTime(150));
      expect(flash()).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows no mark for the pause and play the player makes around a seek", async () => {
    const { container } = await show({ width: 720, height: 405 });
    const video = container.querySelector("video");
    const flash = () => container.querySelector(".video-embed__flash");
    vi.useFakeTimers();
    try {
      fireEvent.play(video);
      act(() => vi.advanceTimersByTime(700));
      expect(flash()).toBeNull();
      // the timeline of a playing video is dragged: paused, moved, played again
      fireEvent.pause(video);
      fireEvent.seeking(video);
      act(() => vi.advanceTimersByTime(400));
      fireEvent.seeking(video);
      fireEvent.play(video);
      act(() => vi.advanceTimersByTime(150));
      expect(flash()).toBeNull();
      // a pause the user makes after that is marked again
      fireEvent.pause(video);
      act(() => vi.advanceTimersByTime(150));
      expect(flash().dataset.kind).toBe("pause");
      // and so is the play after a seek made while paused
      fireEvent.seeking(video);
      fireEvent.play(video);
      expect(flash().dataset.kind).toBe("play");
    } finally {
      vi.useRealTimers();
    }
  });

  // the player as the browser would report it, driven by the mocked play() and pause()
  const playable = (video) => {
    let paused = true;
    Object.defineProperty(video, "paused", { get: () => paused, configurable: true });
    play.mockImplementation(async () => {
      paused = false;
    });
    pause.mockImplementation(() => {
      paused = true;
    });
    return {
      start: () => {
        paused = false;
      },
      stop: () => {
        paused = true;
      },
    };
  };
  const setVisibility = (state) => {
    Object.defineProperty(document, "visibilityState", { value: state, configurable: true });
    act(() => document.dispatchEvent(new window.Event("visibilitychange")));
  };
  const setFullscreen = (element) => {
    Object.defineProperty(document, "fullscreenElement", { value: element, configurable: true });
    act(() => document.dispatchEvent(new window.Event("fullscreenchange")));
  };

  it("stops a video the user started when it can't be seen, and goes on when it can", async () => {
    const { container } = await show();
    const user = playable(container.querySelector("video"));
    onScreen(true);
    user.start();
    onScreen(false);
    expect(pause).toHaveBeenCalledTimes(1);
    onScreen(true);
    expect(play).toHaveBeenCalledTimes(1);

    // one the user paused themselves stays paused
    user.stop();
    play.mockClear();
    pause.mockClear();
    onScreen(false);
    onScreen(true);
    expect(pause).not.toHaveBeenCalled();
    expect(play).not.toHaveBeenCalled();
  });

  it("keeps playing into full screen, though the page counts as hidden on the way there", async () => {
    const { container } = await show();
    const video = container.querySelector("video");
    const user = playable(video);
    onScreen(true);
    user.start();
    try {
      setFullscreen(video);
      setVisibility("hidden");
      onScreen(false);
      setVisibility("visible");
      expect(pause).not.toHaveBeenCalled();
      // back in the window, where it can be seen: still nothing to stop
      onScreen(true);
      setFullscreen(null);
      expect(pause).not.toHaveBeenCalled();
      // the window hidden for a moment outside full screen: stopped, then on again
      setVisibility("hidden");
      expect(pause).toHaveBeenCalledTimes(1);
      setVisibility("visible");
      expect(play).toHaveBeenCalledTimes(1);
    } finally {
      setFullscreen(null);
      setVisibility("visible");
    }
  });

  it("names a video that has gone, offers to find it, and looks again when the user comes back", async () => {
    window.electronAPI.locateVideo.mockResolvedValue({
      status: "missing",
      path: "/Users/me/take.mov",
    });
    const onLocate = vi.fn();
    const onLocated = vi.fn();
    const { container } = await show({ onLocate, onLocated });
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByText("take.mov")).toBeTruthy();
    expect(screen.getByText("Video not found")).toBeTruthy();
    expect(screen.getByText("/Users/me/take.mov")).toBeTruthy();
    expect(onLocated).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Locate…"));
    expect(onLocate).toHaveBeenCalledWith("v1");

    // the file was put back while the user was in Finder: read afresh, not from before
    window.electronAPI.locateVideo.mockResolvedValue(found);
    await act(async () => {
      window.dispatchEvent(new window.Event("focus"));
    });
    expect(container.querySelector("video").src).toBe(`${found.url}?look=1`);
  });

  it("notices a playing video's file was deleted when the user comes back, and leaves one that wasn't", async () => {
    const { container } = await show();
    const video = container.querySelector("video");
    await act(async () => {
      window.dispatchEvent(new window.Event("focus"));
    });
    // the same player, not a new one starting from the beginning
    expect(container.querySelector("video")).toBe(video);

    window.electronAPI.locateVideo.mockResolvedValue({ status: "missing", path: found.path });
    await act(async () => {
      window.dispatchEvent(new window.Event("focus"));
    });
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByText("Video not found")).toBeTruthy();
  });

  it("says when the file is there but can't be played, and opens it in the Mac's player", async () => {
    const { container } = await show();
    fireEvent.error(container.querySelector("video"));
    expect(container.querySelector("video")).toBeNull();
    expect(screen.getByText("The app can't play this video's format")).toBeTruthy();
    fireEvent.click(screen.getByText("Open in Player"));
    expect(window.electronAPI.openVideo).toHaveBeenCalledWith("/Users/me/take.mov");
    // a video that is only missing has nothing to open
    cleanup();
    window.electronAPI.locateVideo.mockResolvedValue({ status: "unreadable", path: "/x/a.mov" });
    await show();
    expect(screen.getByText("The app isn't allowed to read this video")).toBeTruthy();
    expect(screen.queryByText("Open in Player")).toBeNull();
  });

  it("treats a failed look as a missing video", async () => {
    window.electronAPI.locateVideo.mockRejectedValue(new Error("no reply"));
    await show();
    expect(screen.getByText("Video not found")).toBeTruthy();
  });
});
