import { describe, expect, it, vi } from "vitest";
import { cases } from "../../../test/cases.js";
import {
  isOnPlayButton,
  playbackOf,
  playButtonSize,
  registerPlayer,
  showFullScreen,
  togglePlayback,
} from "./videoPlayback";

const player = (fields = {}) => ({
  readyState: 4,
  currentTime: 12.44,
  duration: 41.52,
  paused: true,
  ended: false,
  play: vi.fn(async () => {}),
  pause: vi.fn(),
  ...fields,
});

describe("playbackOf", () => {
  it("says where the user is in a loaded video, and nothing for one that isn't there", () => {
    const unregister = registerPlayer("v1", player());
    expect(playbackOf("v1")).toEqual({ at: 12.4, length: 41.5, playing: false });
    expect(playbackOf("other")).toBeNull();
    unregister();
    expect(playbackOf("v1")).toBeNull();

    registerPlayer("v2", player({ paused: false, duration: Infinity }));
    expect(playbackOf("v2")).toEqual({ at: 12.4, playing: true });
    // finished is not playing; not yet loaded is not known
    registerPlayer("v3", player({ paused: false, ended: true }));
    expect(playbackOf("v3").playing).toBe(false);
    registerPlayer("v4", player({ readyState: 0 }));
    expect(playbackOf("v4")).toBeNull();
  });

  it("keeps a newer player when an older one for the same video lets go", () => {
    const older = registerPlayer("v5", player({ currentTime: 1 }));
    registerPlayer("v5", player({ currentTime: 9 }));
    older();
    expect(playbackOf("v5").at).toBe(9);
  });
});

describe("togglePlayback", () => {
  it("plays a paused or finished video and pauses a playing one", () => {
    const paused = player();
    registerPlayer("a", paused);
    expect(togglePlayback("a")).toBe(true);
    expect(paused.play).toHaveBeenCalledTimes(1);

    const playing = player({ paused: false });
    registerPlayer("b", playing);
    togglePlayback("b");
    expect(playing.pause).toHaveBeenCalledTimes(1);
    expect(playing.play).not.toHaveBeenCalled();

    const ended = player({ paused: false, ended: true });
    registerPlayer("c", ended);
    togglePlayback("c");
    expect(ended.play).toHaveBeenCalledTimes(1);

    expect(togglePlayback("nobody")).toBe(false);
  });
});

describe("showFullScreen", () => {
  it("asks the video's player to go full screen, and says no when there is none", () => {
    const video = player({ requestFullscreen: vi.fn(async () => {}) });
    registerPlayer("fs", video);
    expect(showFullScreen("fs")).toBe(true);
    expect(video.requestFullscreen).toHaveBeenCalledTimes(1);
    expect(showFullScreen("nobody")).toBe(false);
  });
});

describe("the play button", () => {
  cases([
    [{ width: 720, height: 405 }, 88],
    [{ width: 200, height: 120 }, 33.6],
    [{ width: 60, height: 40 }, 24],
  ])("is sized to its video, within limits: %j", (box, size) => {
    expect(playButtonSize(box)).toBeCloseTo(size);
  });

  it("is in the middle of the video, and a little easier to hit than it looks", () => {
    const box = { width: 720, height: 405 };
    expect(isOnPlayButton(box, 360, 202)).toBe(true);
    expect(isOnPlayButton(box, 360 + 50, 202)).toBe(true);
    expect(isOnPlayButton(box, 360 + 60, 202)).toBe(false);
    // the controls along the bottom, and the corners, are not the button
    expect(isOnPlayButton(box, 40, 390)).toBe(false);
    expect(isOnPlayButton(box, 0, 0)).toBe(false);
  });
});
