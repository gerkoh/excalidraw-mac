import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import TabBar from "./components/TabBar";
import EditHighlight from "./components/EditHighlight";
import TabCanvas from "./components/TabCanvas";
import useTheme from "./hooks/useTheme";
import { useLibraryInstalls } from "./hooks/useLibrary";
import useAssistantBridge from "./assistant/useAssistantBridge";
import { keepTextEditingOnAppSwitch } from "./utils/keepTextEditing";
import { newDrawingAppState } from "../../shared/newDrawingDefaults.mjs";
import { canAddTab } from "../../electron/tabSession.js";
import {
  addBlankTab,
  addPathTab,
  blankSession,
  closeTab,
  markLoaded,
  withActiveLoaded,
  selectAdjacentTab,
  selectTabByNumber,
  sessionFromFiles,
  toSessionReport,
  updateTabState,
} from "./tabs/tabModel";

// A layer of its own to paint in, on top: parts of a hidden tab's Excalidraw are stacked above
// its canvas and say they are visible again, so they showed through the shown tab's drawing.
const shownLayer = { position: "absolute", inset: 0, zIndex: 1, isolation: "isolate" };
const hiddenLayer = {
  position: "absolute",
  inset: 0,
  zIndex: 0,
  isolation: "isolate",
  visibility: "hidden",
  opacity: 0,
  pointerEvents: "none",
};

// inert is set as the layer renders, not in an effect: the canvas takes the keyboard focus in an
// effect of its own, which runs first and can't focus anything in a layer that is still inert
const CanvasLayer = ({ active, children }) => {
  return (
    <div
      inert={!active}
      aria-hidden={active ? undefined : true}
      style={active ? shownLayer : hiddenLayer}
    >
      {children}
    </div>
  );
};

export default function App() {
  const [config, setConfig] = useState(null);
  // canvases wait for config, so a blank tab at launch gets newDrawingDefaults too
  const [configLoaded, setConfigLoaded] = useState(false);
  const [session, setSession] = useState(null);
  const [fullScreen, setFullScreen] = useState(false);
  // View -> Show Slides; null until main answers, so a panel doesn't pop in after the drawing
  const [slidesShown, setSlidesShown] = useState(null);
  const [slideLinksShown, setSlideLinksShown] = useState(true);
  // the tab whose slides are being presented. It stays on screen whatever else opens meanwhile.
  const [presentingId, setPresentingId] = useState(null);
  // presenting in the window as it is, which is how it starts unless full screen is asked for
  const [windowed, setWindowed] = useState(true);
  const startPresenting = useCallback((tabId, options) => {
    setWindowed(options?.fullScreen !== true);
    setPresentingId(tabId);
  }, []);
  const toggleWindowed = useCallback(() => setWindowed((on) => !on), []);
  const sessionRef = useRef(null);
  const actionsRef = useRef(new Map());
  const [activeApi, setActiveApi] = useState(null);

  const { theme, handleAppThemeChange } = useTheme();
  useLibraryInstalls({ excalidrawAPI: activeApi });

  // every session change goes through here, so the tab being shown is always loaded
  const commit = useCallback((proposed) => {
    const next = proposed ? withActiveLoaded(proposed) : proposed;
    sessionRef.current = next;
    setSession(next);
    if (next) window.electronAPI.setDocumentState(toSessionReport(next));
  }, []);

  useEffect(() => {
    const loadConfig = async () => {
      try {
        const cfg = await window.electronAPI.getConfig();
        setConfig(cfg);
      } catch (err) {
        console.error("[App] Failed to load config:", err);
      } finally {
        setConfigLoaded(true);
      }
    };
    loadConfig();
  }, []);

  useEffect(() => {
    window.electronAPI.getSlidesShown().then(setSlidesShown, () => setSlidesShown(false));
    window.electronAPI.getSlideLinksShown().then(setSlideLinksShown, () => {});
    const stopLinks = window.electronAPI.onSlideLinksShownChanged((_event, shown) =>
      setSlideLinksShown(shown),
    );
    const stopSlides = window.electronAPI.onSlidesShownChanged((_event, shown) =>
      setSlidesShown(shown),
    );
    return () => {
      stopLinks();
      stopSlides();
    };
  }, []);

  const endPresentation = useCallback(() => setPresentingId(null), []);
  const presenting = presentingId !== null && session?.tabs.some((tab) => tab.id === presentingId);
  useEffect(() => {
    if (!presenting) return undefined;
    return () => window.electronAPI.setPresenting(false);
  }, [presenting]);
  // at the start, and again when the presenter swaps full screen for the window
  useEffect(() => {
    if (presenting) window.electronAPI.setPresenting(true, { windowed });
  }, [presenting, windowed]);

  // config.json `keepTextEditingOnAppSwitch`: on unless set to false
  const keepTextEditing = config ? config.keepTextEditingOnAppSwitch !== false : false;
  useEffect(() => (keepTextEditing ? keepTextEditingOnAppSwitch() : undefined), [keepTextEditing]);

  // config.json `newDrawingDefaults`: only the keys the user set, applied to blank tabs
  const newDrawing = useMemo(() => newDrawingAppState(config?.newDrawingDefaults), [config]);

  // writes a tab's pending edits (the auto-save debounce) or moved view before its canvas is
  // unmounted; untitled drawings have nowhere to go, and main has already asked about those
  const flushTab = useCallback(async (tabId) => {
    const actions = actionsRef.current.get(tabId);
    if (actions?.getState().hasFilePath) await actions.saveIfChanged();
  }, []);

  // Shows the file in its tab, or a new one. Returns "focus", "add", or "full" when the window
  // already has MAX_TABS tabs: then nothing changes, and the caller tells the user (or an assistant).
  const openPath = useCallback(
    (filePath) => {
      const current = sessionRef.current;
      if (!current || !filePath) return null;
      const decision = addPathTab(current, filePath);
      if (decision.mode !== "full") commit(decision.session);
      return decision.mode;
    },
    [commit],
  );

  const openFromDialog = useCallback(async () => {
    // a full window says so up front, rather than after a file has been picked
    const current = sessionRef.current;
    if (current && !canAddTab(current.tabs.length)) {
      await window.electronAPI.showTabLimit();
      return;
    }
    const result = await window.electronAPI.openFileDialog();
    if (!result?.path) return;
    if (openPath(result.path) === "full") await window.electronAPI.showTabLimit();
  }, [openPath]);

  const closeTabById = useCallback(
    async (tabId) => {
      const result = await window.electronAPI.confirmCloseTab(tabId);
      if (result !== "remove") return;
      await flushTab(tabId);
      const current = sessionRef.current;
      if (!current) return;
      actionsRef.current.delete(tabId);
      commit(closeTab(current, tabId));
    },
    [commit, flushTab],
  );

  const addTab = useCallback(() => {
    const current = sessionRef.current;
    if (!current) return;
    if (!canAddTab(current.tabs.length)) {
      window.electronAPI.showTabLimit();
      return;
    }
    commit(addBlankTab(current));
  }, [commit]);

  useEffect(() => {
    let cancelled = false;
    const loadStartup = async () => {
      try {
        const pending = await window.electronAPI.getPendingFile();
        const startup = await window.electronAPI.getOpenTabs();
        if (cancelled) return;
        let next;
        if (pending) next = sessionFromFiles([pending], 0);
        else if (startup.blank || !startup.tabs?.length) next = blankSession();
        else
          next = sessionFromFiles(
            startup.tabs.map((tab) => tab.filePath),
            startup.activeIndex,
          );
        commit(next);
        if (startup.openDialog) openFromDialog();
      } catch (err) {
        console.error("[App] Failed to restore tabs:", err);
        if (!cancelled) commit(blankSession());
      }
    };
    loadStartup();
    return () => {
      cancelled = true;
    };
  }, [commit, openFromDialog]);

  useEffect(() => {
    return window.electronAPI.onWindowChrome((_event, chrome) => {
      setFullScreen(Boolean(chrome?.fullScreen));
      // leaving full screen from the menu bar or the green button ends the presentation
      if (chrome?.endsPresentation) setPresentingId(null);
    });
  }, []);

  const menusReady = session !== null;
  useEffect(() => {
    if (!menusReady) return undefined;
    const api = window.electronAPI;
    const unsubs = [
      // a tab command from the menu ends a presentation first, so what it does can be seen
      api.onMenuNewTab(() => {
        endPresentation();
        addTab();
      }),
      api.onMenuCloseTab(() => {
        endPresentation();
        const current = sessionRef.current;
        if (current?.activeId) closeTabById(current.activeId);
      }),
      api.onMenuOpen(() => {
        endPresentation();
        openFromDialog();
      }),
      // ⌘S on an untitled tab has no file to write, so it asks where to save, like ⌘⇧S
      api.onMenuSave(() => {
        const actions = actionsRef.current.get(sessionRef.current?.activeId);
        if (!actions) return undefined;
        return actions.getState().hasFilePath ? actions.save() : actions.saveAs();
      }),
      api.onMenuSaveAs(() => actionsRef.current.get(sessionRef.current?.activeId)?.saveAs()),
      api.onMenuSelectTab((_event, { offset, number } = {}) => {
        endPresentation();
        const current = sessionRef.current;
        if (!current) return;
        const next =
          number !== undefined
            ? selectTabByNumber(current, number)
            : selectAdjacentTab(current, offset ?? 0);
        if (next !== current) commit(next);
      }),
      // main checks for room first; the popup covers a tab added in the meantime
      api.onOpenFile((_event, filePath) => {
        endPresentation();
        if (openPath(filePath) === "full") api.showTabLimit();
      }),
      api.onActivateTab((_event, tabId) => {
        endPresentation();
        const current = sessionRef.current;
        if (!current?.tabs.some((tab) => tab.id === tabId)) return;
        commit({ ...current, activeId: tabId });
      }),
      api.onBeforeClose(async () => {
        try {
          await Promise.all(
            [...actionsRef.current.values()].map((actions) => actions.saveIfChanged()),
          );
        } finally {
          api.acknowledgeClose();
        }
      }),
      api.onSaveAsRequest(async (_event, tabId) => {
        const actions =
          actionsRef.current.get(tabId) ?? actionsRef.current.get(sessionRef.current?.activeId);
        let saved = false;
        try {
          saved = (await actions?.saveAs()) != null;
        } finally {
          api.sendSaveAsResult(saved);
        }
      }),
    ];
    return () => unsubs.forEach((unsub) => unsub?.());
    // Menus read the live session through sessionRef, so tab edits must not resubscribe.
  }, [menusReady, addTab, closeTabById, openFromDialog, openPath, commit, endPresentation]);

  const onTabState = useCallback(
    (tabId, state) => {
      const current = sessionRef.current;
      if (!current) return;
      const next = updateTabState(current, tabId, state);
      if (next !== current) commit(next);
    },
    [commit],
  );

  const onReady = useCallback((tabId, actions) => {
    if (actions) actionsRef.current.set(tabId, actions);
    else actionsRef.current.delete(tabId);
  }, []);

  const onActiveApi = useCallback((api) => setActiveApi(api), []);

  const selectTab = useCallback(
    (tabId) => {
      const current = sessionRef.current;
      if (!current || current.activeId === tabId) return;
      commit({ ...current, activeId: tabId });
    },
    [commit],
  );

  // An assistant can work in a tab without it being shown; that tab loads then
  const loadTab = useCallback(
    (tabId) => {
      const current = sessionRef.current;
      if (!current) return;
      const next = markLoaded(current, tabId);
      if (next !== current) commit(next);
    },
    [commit],
  );

  // an AI assistant drawing in this window's tabs (relayed by main over IPC)
  const assistant = useAssistantBridge({
    sessionRef,
    commit,
    openPath,
    loadTab,
    saveTabTo: (tabId, filePath) => actionsRef.current.get(tabId)?.saveTo(filePath) ?? null,
    sessionLoaded: session !== null,
    activeId: session?.activeId,
    config,
  });

  if (!session || theme === undefined || !configLoaded || slidesShown === null) return null;

  const shownId = presenting ? presentingId : session.activeId;

  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      {!presenting && (
        <TabBar
          theme={theme}
          tabs={session.tabs}
          activeId={session.activeId}
          assistantTabs={assistant.assistantTabs}
          editors={assistant.editors}
          trafficLights={!fullScreen}
          onSelect={selectTab}
          onClose={closeTabById}
          onNew={addTab}
        />
      )}
      <div style={{ position: "relative", flex: 1, minHeight: 0 }}>
        {session.tabs
          .filter((tab) => tab.loaded)
          .map((tab) => (
            <CanvasLayer key={tab.id} active={tab.id === shownId}>
              <TabCanvas
                tabId={tab.id}
                startupPath={tab.initialFilePath}
                config={config}
                newDrawingAppState={newDrawing}
                theme={theme}
                active={tab.id === shownId}
                slidesShown={slidesShown}
                slideLinksShown={slideLinksShown}
                presenting={presenting && tab.id === presentingId}
                onPresent={startPresenting}
                presentingWindowed={windowed}
                onTogglePresentingWindowed={toggleWindowed}
                onEndPresentation={endPresentation}
                onState={onTabState}
                onReady={onReady}
                onActiveApi={onActiveApi}
                onApi={assistant.apiReporter(tab.id)}
                onThemeChange={handleAppThemeChange}
              />
            </CanvasLayer>
          ))}
        {!presenting && assistant.flash?.tabId === session.activeId && (
          <EditHighlight
            key={assistant.flash.key}
            flash={assistant.flash}
            theme={theme}
            onDone={assistant.endFlash}
          />
        )}
      </div>
    </div>
  );
}
