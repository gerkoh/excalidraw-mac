import { useState, useEffect, useRef } from "react";
import { parseInitialData } from "../utils/sceneUtils";
import { blankInitialData } from "../../../shared/newDrawingDefaults.mjs";

// Loads one tab's drawing and hands the shell that tab's save actions.
// saver is the save controller from useAutoSave; it owns the current file path and dirty state.
// startupPath is the file this tab opens, or null for a blank tab. The shell owns the menu,
// so a tab never subscribes to menu events itself; it answers through the actions in onReady.
// newDrawingAppState (config.json newDrawingDefaults) styles a blank tab only: never a file
// that is opened or restored, nor one that failed to load.
const useFileOperations = ({ excalidrawAPI, saver, startupPath, onReady, newDrawingAppState }) => {
  // undefined until we know what to show, so Excalidraw doesn't mount with the wrong scene
  const [initialData, setInitialData] = useState(undefined);
  // read once, when the tab first loads: a later config change must not reload the drawing
  const newDrawingRef = useRef(newDrawingAppState);

  useEffect(() => {
    // startDocument before Excalidraw renders the data, so the initial load isn't an edit
    const showInitialData = (filePath, data) => {
      saver.startDocument(filePath);
      setInitialData(data);
    };

    const loadInitialData = async () => {
      if (!startupPath) {
        showInitialData(null, blankInitialData(newDrawingRef.current));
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
      saveTo: (filePath) => saver.saveTo(filePath),
      getState: () => saver.getState(),
    });
    return () => onReady?.(null);
  }, [excalidrawAPI, saver, onReady]);

  return { initialData };
};

export default useFileOperations;
