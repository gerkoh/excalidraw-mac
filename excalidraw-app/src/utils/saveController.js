const DEFAULT_AUTOSAVE_DEBOUNCE_MS = 2000;
const DEFAULT_AUTOSAVE_INTERVAL_MS = 30000;

// a missing or malformed config must not disable auto-save
const validMsOr = (value, fallback) => (Number.isFinite(value) && value >= 0 ? value : fallback);
const resolveDebounceMs = (config) =>
  validMsOr(config?.autoSaveDebounceMs, DEFAULT_AUTOSAVE_DEBOUNCE_MS);
const resolveIntervalMs = (config) =>
  validMsOr(config?.autoSaveIntervalMs, DEFAULT_AUTOSAVE_INTERVAL_MS);

// Owns everything about saving the current drawing:
// - which file it belongs to (null = untitled)
// - whether it has edits since the last successful save/load (dirty)
// - auto-save, driven by observe() from Excalidraw's onChange: after a pause in editing
//   (debounceMs), but no sooner than intervalMs after the previous save, and no edit waits
//   longer than intervalMs. Each save rewrites the whole file, so spacing them out is what
//   keeps disk writes down; intervalMs is also the most work a crash can lose. 0 turns it off.
// - coalescing: a save requested while one is in flight runs exactly once more afterwards,
//   with the scene as it is then, so no save is ever dropped
// Every renderer write of the current file (auto-save, ⌘S, before switching, before close)
// goes through save(), so writes to one file never overlap.
const createSaveController = ({ writeFile, saveFileDialog, onStateChange }) => {
  // set by the owner once config / the Excalidraw API are available
  let debounceMs = DEFAULT_AUTOSAVE_DEBOUNCE_MS;
  let intervalMs = DEFAULT_AUTOSAVE_INTERVAL_MS;
  // when the last successful write finished, and when the oldest edit it lacks was made
  let lastWriteAt = -Infinity;
  let firstUnsavedAt = null;
  let serialize = () => {
    throw new Error("Scene serializer not set yet");
  };
  let filePath = null;
  let dirty = false;
  let hasContent = false;
  let lastSnapshotKey = null;
  // the view (scroll, zoom) isn't an edit, but saves carry it; the file has savedViewKey's view
  let viewKey;
  let savedViewKey;
  // the next observed snapshot is the freshly loaded scene, not an edit
  let awaitingBaseline = true;
  // bumped on every edit and document switch; a save only clears dirty if nothing happened meanwhile
  let changeCount = 0;
  let debounceTimer = null;
  let inFlight = null;
  let saveRequestedDuringFlight = false;
  let lastReported = null;
  let reporter = onStateChange;

  const getState = () => ({ filePath, hasFilePath: filePath !== null, dirty, hasContent });

  // the owner can retarget reports (one tab's state joins the window session) without
  // rebuilding the controller, which would drop an in-flight save
  const setReporter = (next) => {
    reporter = next;
  };

  const notify = () => {
    const state = getState();
    const unchanged =
      lastReported !== null &&
      lastReported.filePath === state.filePath &&
      lastReported.dirty === state.dirty &&
      lastReported.hasContent === state.hasContent;
    if (unchanged) return;
    lastReported = state;
    reporter(state);
  };

  const cancelDebounce = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  // one write of the latest scene to the current file; never throws
  const saveOnce = async () => {
    const targetPath = filePath;
    if (targetPath === null) return false;
    const changeCountAtStart = changeCount;
    const viewKeyAtStart = viewKey;
    // this write carries every edit so far
    firstUnsavedAt = null;
    let saved = false;
    try {
      saved = (await writeFile(targetPath, serialize())) === true;
      if (!saved) console.error("[saveController] ❌ Save returned failure:", targetPath);
    } catch (err) {
      console.error("[saveController] ❌ Save failed:", targetPath, err);
    }
    if (saved) lastWriteAt = Date.now();
    if (saved && filePath === targetPath) savedViewKey = viewKeyAtStart;
    if (saved && changeCount === changeCountAtStart && filePath === targetPath) {
      dirty = false;
      notify();
    }
    return saved;
  };

  const drainSaves = async () => {
    let saved;
    do {
      saveRequestedDuringFlight = false;
      saved = await saveOnce();
    } while (saveRequestedDuringFlight);
    return saved;
  };

  // saves now (cancelling any pending debounce); resolves true if the latest scene was written.
  // Untitled drawings resolve false without writing.
  const save = async () => {
    cancelDebounce();
    if (inFlight) {
      saveRequestedDuringFlight = true;
      return inFlight;
    }
    inFlight = drainSaves();
    try {
      return await inFlight;
    } finally {
      inFlight = null;
    }
  };

  // For closing a tab or quitting: writes only if the file would change (an unsaved edit, or a
  // moved view), so leaving drawings you only looked at costs no disk writes.
  // A save already running is waited for first: it may be writing exactly what is needed.
  const saveIfChanged = async () => {
    if (inFlight) await inFlight;
    const unchanged = !dirty && debounceTimer === null && viewKey === savedViewKey;
    if (unchanged && filePath !== null) return true;
    return save();
  };

  const scheduleSave = () => {
    cancelDebounce();
    const now = Date.now();
    let due = now + debounceMs;
    if (intervalMs > 0) {
      due = Math.max(due, lastWriteAt + intervalMs);
      if (firstUnsavedAt !== null) due = Math.min(due, firstUnsavedAt + intervalMs);
    }
    debounceTimer = setTimeout(
      () => {
        debounceTimer = null;
        save();
      },
      Math.max(0, due - now),
    );
  };

  // takes effect from the next edit; a pending debounce keeps its delay
  const setDebounceMs = (ms) => {
    debounceMs = ms;
  };

  const setIntervalMs = (ms) => {
    intervalMs = ms;
  };

  const setSerializer = (nextSerialize) => {
    serialize = nextSerialize;
  };

  // call before replacing the scene (startup load, ⌘N, ⌘O, OS open-file)
  const startDocument = (nextFilePath) => {
    cancelDebounce();
    saveRequestedDuringFlight = false;
    filePath = nextFilePath ?? null;
    dirty = false;
    lastWriteAt = -Infinity;
    firstUnsavedAt = null;
    awaitingBaseline = true;
    changeCount += 1;
    notify();
  };

  // call from Excalidraw's onChange with getSceneSnapshot(elements, appState)
  const observe = (snapshot) => {
    hasContent = snapshot.hasContent;
    viewKey = snapshot.viewKey;
    if (awaitingBaseline) {
      awaitingBaseline = false;
      savedViewKey = snapshot.viewKey;
      lastSnapshotKey = snapshot.key;
      notify();
      return;
    }
    if (snapshot.key === lastSnapshotKey) {
      notify();
      return;
    }
    lastSnapshotKey = snapshot.key;
    changeCount += 1;
    dirty = true;
    if (firstUnsavedAt === null) firstUnsavedAt = Date.now();
    notify();
    if (filePath !== null) scheduleSave();
  };

  // Writes the scene with write(content), which resolves the path it went to (or null); on
  // success the drawing now belongs to that file. Resolves the path or null.
  const adoptFile = async (write) => {
    const changeCountAtStart = changeCount;
    const viewKeyAtStart = viewKey;
    let newPath;
    try {
      newPath = await write(serialize());
    } catch (err) {
      console.error("[saveController] ❌ Save As failed:", err);
      return null;
    }
    if (!newPath) return null;

    filePath = newPath;
    savedViewKey = viewKeyAtStart;
    if (changeCount === changeCountAtStart) {
      cancelDebounce();
      dirty = false;
    } else {
      scheduleSave(); // edited while the dialog was open
    }
    notify();
    return newPath;
  };

  // Save As dialog
  const saveAs = () => adoptFile(saveFileDialog);

  // Save As to a path chosen elsewhere (an assistant's save_as, where main picked the file)
  const saveTo = (targetPath) =>
    adoptFile(async (content) =>
      (await writeFile(targetPath, content)) === true ? targetPath : null,
    );

  const dispose = () => cancelDebounce();

  return {
    getState,
    setReporter,
    setDebounceMs,
    setIntervalMs,
    setSerializer,
    startDocument,
    observe,
    save,
    saveIfChanged,
    saveAs,
    saveTo,
    dispose,
  };
};

export {
  createSaveController,
  resolveDebounceMs,
  resolveIntervalMs,
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  DEFAULT_AUTOSAVE_INTERVAL_MS,
};
