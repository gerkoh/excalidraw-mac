import { afterEach, describe, expect, it, vi } from "vitest";
import { probeVideo } from "./probeVideo";

const fakeVideo = (fields = {}) => ({
  removeAttribute: vi.fn(),
  load: vi.fn(),
  ...fields,
});

afterEach(() => vi.useRealTimers());

describe("probeVideo", () => {
  it("reads a video's size and length from the file, then lets go of it", async () => {
    const video = fakeVideo({ videoWidth: 1920, videoHeight: 1080, duration: 12.34 });
    const probing = probeVideo("excalidraw-video://local/a.mov", { create: () => video });
    expect(video.src).toBe("excalidraw-video://local/a.mov");
    expect(video.preload).toBe("metadata");
    video.onloadedmetadata();
    expect(await probing).toEqual({ width: 1920, height: 1080, seconds: 12.3 });
    expect(video.removeAttribute).toHaveBeenCalledWith("src");
  });

  it("gives nothing for a video it can't read: an error, no picture, or no answer", async () => {
    const broken = fakeVideo();
    const failing = probeVideo("u", { create: () => broken });
    broken.onerror();
    expect(await failing).toBeNull();

    // sound only, as a codec the app lacks can leave it
    const blank = fakeVideo({ videoWidth: 0, videoHeight: 0, duration: 5 });
    const empty = probeVideo("u", { create: () => blank });
    blank.onloadedmetadata();
    expect(await empty).toBeNull();

    vi.useFakeTimers();
    const silent = probeVideo("u", { create: () => fakeVideo(), timeoutMs: 100 });
    vi.advanceTimersByTime(100);
    expect(await silent).toBeNull();
  });

  it("leaves out the length of a video that has none yet", async () => {
    const live = fakeVideo({ videoWidth: 640, videoHeight: 480, duration: Infinity });
    const probing = probeVideo("u", { create: () => live });
    live.onloadedmetadata();
    expect(await probing).toEqual({ width: 640, height: 480 });
  });
});
