import { convertToExcalidrawElements, newElementWith } from "@excalidraw/excalidraw";
import { isVideoLink, pathFromFileLink } from "../../../shared/videoLink.mjs";

// A video in a drawing: an Excalidraw embed whose link is the file:// URL of a video file, so
// it moves, resizes, copies and undoes like any element, and the file stays where it is.
// customData.video holds what the link can't: { relativePath?, description? }. relativePath is
// the file's place beside the drawing, tried first, so a folder moved with its videos still plays.

export const isVideo = (element) =>
  element?.type === "embeddable" && !element.isDeleted && isVideoLink(element.link);

export const videoPath = (element) => (isVideo(element) ? pathFromFileLink(element.link) : null);

// The size given to a video whose own can't be read (a format the app can't play).
export const FALLBACK_VIDEO_SIZE = { width: 1280, height: 720 };

const videoData = ({ relativePath, description }) => {
  const video = { ...(relativePath && { relativePath }), ...(description && { description }) };
  return Object.keys(video).length ? { video } : undefined;
};

// The middle of what is on screen, in drawing coordinates.
const viewCentre = ({ scrollX, scrollY, zoom, width, height }) => ({
  x: -scrollX + width / 2 / zoom.value,
  y: -scrollY + height / 2 / zoom.value,
});

// Adds a video, to be selected: its top-left at `at` ({ x, y }, either may be left out), else in
// the middle of the view. video: { link, relativePath?, description? }.
export const insertVideo = (elements, appState, video, { width, height }, at = {}) => {
  const centre = viewCentre(appState);
  // Excalidraw's converter fills in a rectangle (angle, version, seed, ...) but passes an embed
  // through as given, and an element without those is never drawn. So: a rectangle, retyped.
  const [box] = convertToExcalidrawElements([
    {
      type: "rectangle",
      id: crypto.randomUUID(),
      x: at.x ?? centre.x - width / 2,
      y: at.y ?? centre.y - height / 2,
      width,
      height,
      strokeColor: "transparent",
      backgroundColor: "transparent",
      roundness: null,
      link: video.link,
      customData: videoData(video),
    },
  ]);
  const element = { ...box, type: "embeddable" };
  return {
    elements: [...elements, element],
    element,
    selectedElementIds: { [element.id]: true },
  };
};

// Points a video at where its file is now. Null when it already says so.
export const relinkVideo = (elements, id, { link, relativePath }) => {
  const current = elements.find((element) => element.id === id);
  if (!isVideo(current)) return null;
  const { video: was = {}, ...others } = current.customData ?? {};
  if (current.link === link && (was.relativePath ?? null) === (relativePath ?? null)) return null;
  const data = { ...others, ...videoData({ description: was.description, relativePath }) };
  const updated = newElementWith(current, {
    link,
    customData: Object.keys(data).length ? data : undefined,
  });
  return elements.map((element) => (element.id === id ? updated : element));
};
