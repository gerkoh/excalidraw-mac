import { useEffect, useState } from "react";
import {
  createSaveController,
  resolveDebounceMs,
  resolveIntervalMs,
} from "../utils/saveController";

// Creates the save controller for one drawing (see saveController.js).
// onStateChange receives this drawing's state; the shell folds it into the window session
// it reports to main.
const useAutoSave = ({ config, getSerializedScene, onStateChange }) => {
  const [saver] = useState(() =>
    createSaveController({
      writeFile: (filePath, content) => window.electronAPI.writeFile(filePath, content),
      saveFileDialog: (content) => window.electronAPI.saveFileDialog(content),
      // { filePath, hasFilePath, dirty, hasContent }
      onStateChange,
    }),
  );

  useEffect(() => {
    saver.setReporter(onStateChange);
  }, [saver, onStateChange]);

  useEffect(() => {
    saver.setDebounceMs(resolveDebounceMs(config));
    saver.setIntervalMs(resolveIntervalMs(config));
  }, [saver, config]);

  useEffect(() => {
    saver.setSerializer(getSerializedScene);
  }, [saver, getSerializedScene]);

  useEffect(() => () => saver.dispose(), [saver]);

  return saver;
};

export default useAutoSave;
