// Remembers the image data a drawing has shown, so undo can't bring back an image without it.
//
// Dropping a .excalidraw file, or a PNG/SVG with an embedded scene, on the canvas replaces
// Excalidraw's files with the dropped scene's, but the drop is one undo step: undo brings the
// old image elements back while their data is gone, and the next save writes image elements
// with no data. The cache keeps that data so it can be handed back with addFiles and saved.
//
// A fileId is a hash of the image bytes, so an id always names the same data. Entries share
// the objects Excalidraw holds; the extra memory is only for files Excalidraw has let go of.
// Undo history lives in memory for the life of the canvas, so the cache does too.
const createImageFileCache = () => {
  const files = new Map();

  const isLiveImage = (element) =>
    !element.isDeleted && element.type === "image" && Boolean(element.fileId);

  // files: Excalidraw's BinaryFiles map ({ [fileId]: { id, dataURL, mimeType, ... } })
  const remember = (currentFiles) => {
    for (const [id, file] of Object.entries(currentFiles || {})) {
      if (file?.dataURL) files.set(id, file);
    }
  };

  // remembered files that live image elements reference but currentFiles lacks, each once
  const findMissing = (elements, currentFiles) => {
    const missing = new Map();
    for (const element of elements || []) {
      if (!isLiveImage(element)) continue;
      const { fileId } = element;
      if (currentFiles?.[fileId] || missing.has(fileId)) continue;
      const cached = files.get(fileId);
      if (cached) missing.set(fileId, cached);
    }
    return [...missing.values()];
  };

  // currentFiles plus any missing remembered files; currentFiles itself if nothing is missing
  const withMissing = (elements, currentFiles) => {
    const missing = findMissing(elements, currentFiles);
    if (missing.length === 0) return currentFiles;
    const merged = { ...currentFiles };
    for (const file of missing) merged[file.id] = file;
    return merged;
  };

  const clear = () => files.clear();

  return { remember, findMissing, withMissing, clear };
};

export { createImageFileCache };
