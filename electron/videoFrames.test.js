import { createRequire } from "module";
import { describe, expect, it, vi } from "vitest";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { createFrameGrabber, frameSize, frameTimes } = require("./videoFrames");

describe("frameTimes", () => {
  cases([
    [[12.44, 3], 41.5, [12.4, 3], "to a tenth of a second, in the order asked"],
    [[-2, 0.5], 41.5, [0, 0.5], "not before the start"],
    [[41.5, 99], 41.5, [41.5], "not past the end, and the end once"],
    [[1, 1, 1.04], 41.5, [1], "no moment twice"],
    [[0, 1, 2, 3, 4, 5, 6, 7], 41.5, [0, 1, 2, 3, 4, 5], "six at most"],
    [["3", null, NaN, 2], 41.5, [2], "only numbers"],
    [[5], Infinity, [5], "a video whose length isn't known"],
    [undefined, 41.5, [], "nothing asked for"],
  ])("keeps the moments a video has: %j of %s", (times, length, expected) => {
    expect(frameTimes(times, length)).toEqual(expected);
  });
});

describe("frameSize", () => {
  cases([
    [
      { width: 1920, height: 1080 },
      { width: 1280, height: 720 },
    ],
    [
      { width: 1080, height: 1920 },
      { width: 720, height: 1280 },
    ],
    [
      { width: 640, height: 360 },
      { width: 640, height: 360 },
    ],
  ])("shrinks a large video to fit, and never enlarges a small one: %j", (own, expected) => {
    expect(frameSize(own)).toEqual(expected);
  });
});

// a window that answers the two questions the grabber asks its page
const fakeWindow = (own) => {
  const seeks = [];
  const win = {
    seeks,
    destroyed: false,
    loadURL: vi.fn(async () => {}),
    setContentSize: vi.fn(),
    isDestroyed: () => win.destroyed,
    destroy: vi.fn(() => {
      win.destroyed = true;
    }),
    webContents: {
      executeJavaScript: vi.fn(async (code) => {
        const seek = /v\.currentTime = ([\d.]+)/.exec(code);
        if (!seek) return own;
        seeks.push(Number(seek[1]));
        return undefined;
      }),
      capturePage: vi.fn(async () => ({
        toJPEG: () => Buffer.from(`frame at ${seeks.at(-1)}`),
      })),
    },
  };
  return win;
};

describe("createFrameGrabber", () => {
  it("photographs the video at each moment, in a window sized to it that is then closed", async () => {
    const win = fakeWindow({ width: 1920, height: 1080, length: 41.52 });
    const createWindow = vi.fn(() => win);
    const result = await createFrameGrabber({ createWindow })({
      url: 'excalidraw-video://local/d/a"b.mov',
      times: [12.4, 99],
    });
    expect(result).toEqual({
      length: 41.5,
      pixels: { width: 1920, height: 1080 },
      frames: [
        { seconds: 12.4, data: Buffer.from("frame at 12.4").toString("base64") },
        { seconds: 41.5, data: Buffer.from("frame at 41.5").toString("base64") },
      ],
    });
    expect(win.seeks).toEqual([12.4, 41.5]);
    expect(win.setContentSize).toHaveBeenCalledWith(1280, 720);
    // the page holds the video and nothing that could break out of its src
    const page = decodeURIComponent(win.loadURL.mock.calls[0][0]);
    expect(page).toContain('src="excalidraw-video://local/d/a%22b.mov"');
    expect(page).not.toContain("<script");
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });

  it("says so, and closes the window, for a video the app can't play", async () => {
    for (const own of [null, { width: 0, height: 0, length: 3 }]) {
      const win = fakeWindow(own);
      await expect(
        createFrameGrabber({ createWindow: () => win })({ url: "u", times: [1] }),
      ).rejects.toThrow(/can't play this video's format/);
      expect(win.destroy).toHaveBeenCalledTimes(1);
      expect(win.webContents.capturePage).not.toHaveBeenCalled();
    }
  });

  it("closes the window when the video never opens", async () => {
    const win = fakeWindow({ width: 10, height: 10, length: 1 });
    win.loadURL.mockRejectedValue(new Error("ERR_FAILED"));
    await expect(
      createFrameGrabber({ createWindow: () => win })({ url: "u", times: [0] }),
    ).rejects.toThrow("ERR_FAILED");
    expect(win.destroy).toHaveBeenCalledTimes(1);
  });
});
