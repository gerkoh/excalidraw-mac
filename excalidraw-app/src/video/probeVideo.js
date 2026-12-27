// A video's own size and length, read from the start of the file without playing it. Null when
// the app can't read it: a format Chromium doesn't play, or a file that isn't finished.
export const probeVideo = (url, { timeoutMs = 4000, create } = {}) =>
  new Promise((resolve) => {
    const video = create ? create() : document.createElement("video");
    video.preload = "metadata";
    video.muted = true;
    const done = (value) => {
      clearTimeout(timer);
      video.onloadedmetadata = null;
      video.onerror = null;
      // lets go of the file
      video.removeAttribute?.("src");
      video.load?.();
      resolve(value);
    };
    const timer = setTimeout(() => done(null), timeoutMs);
    video.onloadedmetadata = () =>
      done(
        video.videoWidth > 0 && video.videoHeight > 0
          ? {
              width: video.videoWidth,
              height: video.videoHeight,
              ...(Number.isFinite(video.duration) && {
                seconds: Math.round(video.duration * 10) / 10,
              }),
            }
          : null,
      );
    video.onerror = () => done(null);
    video.src = url;
  });
