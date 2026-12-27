// Where the user is in each video on the canvas, by element id. An assistant is told this when
// it reads the drawing ("at 12.4 s of 41"), so the user can pause on what they mean and say
// "this". The players are kept too, for the play button drawn over a video.

const players = new Map();

export const registerPlayer = (id, video) => {
  players.set(id, video);
  return () => {
    if (players.get(id) === video) players.delete(id);
  };
};

const tenth = (seconds) => Math.round(seconds * 10) / 10;

// { at, length?, playing } for a video that is loaded, else null.
export const playbackOf = (id) => {
  const video = players.get(id);
  if (!video || !(video.readyState >= 1)) return null;
  return {
    at: tenth(video.currentTime),
    ...(Number.isFinite(video.duration) && { length: tenth(video.duration) }),
    playing: !video.paused && !video.ended,
  };
};

// Plays a paused video, or pauses a playing one. False when there is no such player.
export const togglePlayback = (id) => {
  const video = players.get(id);
  if (!video) return false;
  if (video.paused || video.ended) video.play()?.catch(() => {});
  else video.pause();
  return true;
};

// Shows a video full screen, as a double-click on a player does. False when there is no such
// player (the file is missing, or can't be played).
export const showFullScreen = (id) => {
  const video = players.get(id);
  if (!video?.requestFullscreen) return false;
  video.requestFullscreen()?.catch?.(() => {});
  return true;
};

// The play button's size on a video's box, in the box's own units, and whether a point (from
// the box's top-left) is on it.
export const playButtonSize = ({ width, height }) =>
  Math.max(24, Math.min(88, Math.min(width, height) * 0.28));
export const isOnPlayButton = (box, x, y) =>
  Math.hypot(x - box.width / 2, y - box.height / 2) <= playButtonSize(box) * 0.6;
