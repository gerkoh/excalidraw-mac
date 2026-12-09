import { useState, useEffect } from "react";
import { parseInitialData } from "../utils/sceneUtils";

// Loads one tab's drawing and hands the shell that tab's save actions.
// saver is the save controller from useAutoSave; it owns the current file path and dirty state.
// startupPath is the file this tab opens, or null for a blank tab. The shell owns the menu,
// so a tab never subscribes to menu events itself; it answers through the actions in onReady.
const useFileOperations = ({ excalidrawAPI, saver, startupPath, onReady }) => {
  // undefined until we know what to show, so Excalidraw doesn't mount with the wrong scene
  const [initialData, setInitialData] = useState(undefined);

  useEffect(() => {
    // startDocument before Excalidraw renders the data, so the initial load isn't an edit
    const showInitialData = (filePath, data) => {
      saver.startDocument(filePath);
      setInitialData(data);
    };

    const loadInitialData = async () => {
      if (!startupPath) {
        showInitialData(null, null);
        return;
      }
      try {
        const content = await window.electronAPI.readFile(startupPath);
        if (!content) {
          console.error("[useFileOperations] Failed to read file on startup:", startupPath);
          showInitialData(null, null);
          return;
        }
        const data = parseInitialData(content);
        if (!data) {
          console.error("[useFileOperations] Failed to parse file on startup:", startupPath);
          showInitialData(null, null);
          return;
        }
        // the drawing inside a PNG or SVG opens untitled, so saving never writes the image
        showInitialData(/\.(png|svg)$/i.test(startupPath) ? null : startupPath, data);
      } catch (err) {
        console.error("[useFileOperations] Error loading initial file:", err);
        showInitialData(null, null);
      }
    };
    loadInitialData();
  }, [saver, startupPath]);

  useEffect(() => {
    if (!excalidrawAPI) return undefined;
    onReady?.({
      save: () => saver.save(),
      saveIfChanged: () => saver.saveIfChanged(),
      saveAs: () => saver.saveAs(),
      getState: () => saver.getState(),
    });
    return () => onReady?.(null);
  }, [excalidrawAPI, saver, onReady]);

  return { initialData };
};

export default useFileOperations;
