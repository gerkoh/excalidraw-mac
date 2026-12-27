// Still pictures of a video at given seconds, for an assistant that can't watch it: the user
// pauses on what they mean, and the assistant looks at that moment.
//
// The page that shows the drawing can play a video but not read it (see electron/videoFile.js),
// so the pictures are taken here, in main: the video is opened in a window of its own that is
// never shown and holds nothing but the video, moved to each moment, and photographed.

// The longer side of a picture. Enough to read a screen recording's text, small enough to send.
const MAX_FRAME_SIDE = 1280;
const MAX_FRAMES = 6;
const LOAD_TIMEOUT_MS = 8000;
const SEEK_TIMEOUT_MS = 5000;

const pageFor = (url) =>
  `data:text/html,${encodeURIComponent(
    `<body style="margin:0;background:#000;overflow:hidden">` +
      `<video id="v" muted preload="auto" style="display:block;width:100vw;height:100vh" src="${url.replace(/"/g, "%22")}"></video>`,
  )}`;

const READ_SIZE = `new Promise((resolve) => {
  const v = document.getElementById("v");
  const done = () => resolve({ width: v.videoWidth, height: v.videoHeight, length: v.duration });
  if (v.readyState >= 1) done();
  else { v.onloadedmetadata = done; v.onerror = () => resolve(null); }
})`;

// resolves once the frame at that moment is drawn
const seekTo = (seconds) => `new Promise((resolve) => {
  const v = document.getElementById("v");
  const drawn = () => (v.requestVideoFrameCallback ? setTimeout(resolve, 120) : resolve());
  if (Math.abs(v.currentTime - ${seconds}) < 0.001 && v.readyState >= 2) drawn();
  else { v.onseeked = drawn; v.currentTime = ${seconds}; }
})`;

const within = (promise, ms, message) =>
  Promise.race([
    promise,
    new Promise((_resolve, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);

const tenth = (seconds) => Math.round(seconds * 10) / 10;

// The moments to photograph: inside the video, no moment twice, at most MAX_FRAMES.
const frameTimes = (times, length) => {
  const last = Number.isFinite(length) ? Math.max(0, length - 0.05) : Infinity;
  const kept = [];
  for (const time of Array.isArray(times) ? times : []) {
    if (typeof time !== "number" || !Number.isFinite(time)) continue;
    const clamped = tenth(Math.min(Math.max(time, 0), last));
    if (!kept.includes(clamped)) kept.push(clamped);
  }
  return kept.slice(0, MAX_FRAMES);
};

const frameSize = ({ width, height }, maxSide = MAX_FRAME_SIDE) => {
  const scale = Math.min(1, maxSide / Math.max(width, height));
  return {
    width: Math.max(2, Math.round(width * scale)),
    height: Math.max(2, Math.round(height * scale)),
  };
};

// createWindow({ width, height }) -> an unseen window (Electron's BrowserWindow, offscreen).
// grab({ url, times }) -> { length, pixels, frames: [{ seconds, data }] }, data a base64 JPEG.
const createFrameGrabber =
  ({ createWindow }) =>
  async ({ url, times }) => {
    const win = createWindow({ width: 640, height: 360 });
    try {
      await within(win.loadURL(pageFor(url)), LOAD_TIMEOUT_MS, "The video did not open in time.");
      const own = await within(
        win.webContents.executeJavaScript(READ_SIZE),
        LOAD_TIMEOUT_MS,
        "The video did not open in time.",
      );
      if (!own || !(own.width > 0) || !(own.height > 0)) {
        throw new Error(
          "The app can't play this video's format, so it has no pictures of it. H.264 in an MP4 or MOV always plays.",
        );
      }
      const size = frameSize(own);
      win.setContentSize(size.width, size.height);
      const frames = [];
      for (const seconds of frameTimes(times, own.length)) {
        await within(
          win.webContents.executeJavaScript(seekTo(seconds)),
          SEEK_TIMEOUT_MS,
          `The video could not be moved to ${seconds} s.`,
        );
        const image = await win.webContents.capturePage();
        frames.push({ seconds, data: image.toJPEG(82).toString("base64") });
      }
      return {
        ...(Number.isFinite(own.length) && { length: tenth(own.length) }),
        pixels: { width: own.width, height: own.height },
        frames,
      };
    } finally {
      if (!win.isDestroyed()) win.destroy();
    }
  };

module.exports = { MAX_FRAMES, createFrameGrabber, frameSize, frameTimes };
