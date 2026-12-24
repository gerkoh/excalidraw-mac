import { useCallback, useEffect, useRef, useState } from "react";
import { addBlankTab, closeTab, isBlankTab } from "../tabs/tabModel";
import { assistantName } from "./assistantName.js";

// The request handler (scene editing, diagram layout, formulas, graphs, code blocks) loads on
// an assistant's first request, so a launch where none connects never pays for it.
const loadHandler = () => import("./handleMcpRequest");

// How long a tab shows its marker after an assistant changes it, and how long it then
// takes to fade out (matches the exit animation in TabBar.css).
const MARKER_MS = 4000;
const MARKER_EXIT_MS = 100;
const API_WAIT_MS = 8000;
const API_POLL_MS = 50;
// How long a tab handed out by new_tab is kept for whoever asked. Two an assistant sessions can share
// the app, and planning a drawing takes a minute or so, during which the tab is still blank.
const NEW_TAB_CLAIM_MS = 10 * 60 * 1000;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Answers an assistant's tool calls for this window: keeps every tab's Excalidraw editor,
// runs each request through handleMcpRequest, and tracks which tabs an assistant just edited.
// The elements an assistant changed are outlined (flash) once the user sees them: right away in
// the tab they're looking at, otherwise when they switch to that tab or back to the window.
const useAssistantBridge = ({
  sessionRef,
  commit,
  openPath,
  loadTab,
  saveTabTo,
  sessionLoaded,
  activeId,
  config,
}) => {
  const apisRef = useRef(new Map());
  const reportersRef = useRef(new Map());
  // tabId -> wake(): gives a hidden tab back the canvases it released (see useCanvasRelease)
  const wakersRef = useRef(new Map());
  const timersRef = useRef(new Map());
  const unseenRef = useRef(new Map());
  // tabs whose marker stays until the user looks at them
  const waitingRef = useRef(new Set());
  // tabId -> when new_tab handed it out
  const claimsRef = useRef(new Map());
  const flashCountRef = useRef(0);
  const openPathRef = useRef(openPath);
  const loadTabRef = useRef(loadTab);
  const saveTabToRef = useRef(saveTabTo);
  const configRef = useRef(config);
  // tabId -> "editing" while the marker shows, "leaving" while it fades out.
  const [assistantTabs, setAssistantTabs] = useState(() => new Map());
  // tabId -> who made the edit the marker is for ("Claude", "Codex"), when it said who it is
  const [editors, setEditors] = useState(() => new Map());
  const [flash, setFlash] = useState(null);

  useEffect(() => {
    openPathRef.current = openPath;
    loadTabRef.current = loadTab;
    saveTabToRef.current = saveTabTo;
    configRef.current = config;
  });

  // One stable callback per tab, so TabCanvas's effect doesn't rerun on every render.
  const apiReporter = useCallback((tabId) => {
    let reporter = reportersRef.current.get(tabId);
    if (!reporter) {
      reporter = (api, wake) => {
        if (api) {
          apisRef.current.set(tabId, api);
          if (wake) wakersRef.current.set(tabId, wake);
        } else {
          apisRef.current.delete(tabId);
          wakersRef.current.delete(tabId);
          reportersRef.current.delete(tabId);
          unseenRef.current.delete(tabId);
          waitingRef.current.delete(tabId);
        }
      };
      reportersRef.current.set(tabId, reporter);
    }
    return reporter;
  }, []);

  // Outlines what an assistant changed in a tab, if the user is looking at it now.
  const showUnseen = useCallback(
    (tabId) => {
      const ids = unseenRef.current.get(tabId);
      const api = apisRef.current.get(tabId);
      if (!ids || !api || sessionRef.current?.activeId !== tabId || !document.hasFocus()) return;
      unseenRef.current.delete(tabId);
      flashCountRef.current += 1;
      setFlash({ key: flashCountRef.current, tabId, api, ids: [...ids] });
    },
    [sessionRef],
  );

  // Outlines these elements for a moment: what an assistant changed, or what it is pointing at.
  const outline = useCallback(
    (tabId, ids = []) => {
      if (ids.length === 0) return;
      const unseen = unseenRef.current.get(tabId) ?? new Set();
      ids.forEach((id) => unseen.add(id));
      unseenRef.current.set(tabId, unseen);
      showUnseen(tabId);
    },
    [showUnseen],
  );

  // The marker on a tab: "editing" while it shows, "leaving" while it fades, then gone.
  const setMarker = useCallback((tabId, status) => {
    setAssistantTabs((current) => {
      const next = new Map(current);
      if (status) next.set(tabId, status);
      else next.delete(tabId);
      return next;
    });
  }, []);

  // Fades a tab's marker out a moment from now: called once the user is looking at the tab.
  const fadeMarker = useCallback(
    (tabId) => {
      const later = (ms, run) =>
        timersRef.current.set(
          tabId,
          setTimeout(() => {
            timersRef.current.delete(tabId);
            run();
          }, ms),
        );
      clearTimeout(timersRef.current.get(tabId));
      later(MARKER_MS, () => {
        setMarker(tabId, "leaving");
        later(MARKER_EXIT_MS, () => setMarker(tabId, null));
      });
    },
    [setMarker],
  );

  const looksAt = useCallback(
    (tabId) => sessionRef.current?.activeId === tabId && document.hasFocus(),
    [sessionRef],
  );

  const markAssistantEdit = useCallback(
    (tabId, ids = [], by = null) => {
      outline(tabId, ids);
      setEditors((current) => {
        if ((current.get(tabId) ?? null) === by) return current;
        const next = new Map(current);
        if (by) next.set(tabId, by);
        else next.delete(tabId);
        return next;
      });

      // Another edit while the marker fades brings it straight back. On a tab the user isn't
      // looking at (another tab, or another app in front) it stays until they do: the marker
      // is how they learn that the drawing changed while they were away.
      clearTimeout(timersRef.current.get(tabId));
      timersRef.current.delete(tabId);
      setMarker(tabId, "editing");
      if (looksAt(tabId)) fadeMarker(tabId);
      else waitingRef.current.add(tabId);
    },
    [outline, setMarker, fadeMarker, looksAt],
  );

  // The user came to a tab (or back to the window): what changed there is outlined, and a
  // marker that waited for them starts to go.
  const arrive = useCallback(
    (tabId) => {
      showUnseen(tabId);
      if (waitingRef.current.has(tabId) && looksAt(tabId)) {
        waitingRef.current.delete(tabId);
        fadeMarker(tabId);
      }
    },
    [showUnseen, looksAt, fadeMarker],
  );

  useEffect(() => {
    if (activeId) arrive(activeId);
    const onFocus = () => {
      const current = sessionRef.current?.activeId;
      if (current) arrive(current);
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, [activeId, arrive, sessionRef]);

  const endFlash = useCallback(() => setFlash(null), []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  useEffect(() => {
    // A new or just-opened tab mounts its editor a moment later, and a file loads after that.
    // Editing before the load finishes would be overwritten by it.
    // A background tab that was never shown has no editor yet: load it (it stays hidden).
    // One that released its canvases gets them back, so an assistant works with the real viewport.
    const waitForApi = async (tabId) => {
      loadTabRef.current?.(tabId);
      const deadline = Date.now() + API_WAIT_MS;
      while (Date.now() < deadline) {
        const api = apisRef.current.get(tabId);
        wakersRef.current.get(tabId)?.();
        if (api && !api.getAppState().isLoading && api.getAppState().width !== 0) return api;
        await delay(API_POLL_MS);
      }
      throw new Error("That tab's drawing did not finish loading.");
    };

    // the canvas is asked too: a shape drawn this instant may not be in the session yet
    const isEmptyTab = (tab) =>
      isBlankTab(tab) && !apisRef.current.get(tab.id)?.getSceneElements().length;

    const isClaimed = (tabId) =>
      Date.now() - (claimsRef.current.get(tabId) ?? -Infinity) < NEW_TAB_CLAIM_MS;

    const ctx = {
      getSession: () => sessionRef.current,
      getConfig: () => configRef.current,
      waitForApi,
      markAssistantEdit,
      outline,
      selectTab: (tabId) => {
        const current = sessionRef.current;
        if (current?.tabs.some((tab) => tab.id === tabId)) commit({ ...current, activeId: tabId });
      },
      isEmptyTab,
      // shows a blank tab that is already open, so abandoned ones don't pile up, or adds one
      addTab: () => {
        const current = sessionRef.current;
        if (!current) return null;
        const blank = current.tabs.find((tab) => isEmptyTab(tab) && !isClaimed(tab.id));
        const next = blank ? { ...current, activeId: blank.id } : addBlankTab(current);
        if (next === current) return null;
        commit(next);
        claimsRef.current.set(next.activeId, Date.now());
        return next.activeId;
      },
      closeTab: (tabId) => {
        claimsRef.current.delete(tabId);
        commit(closeTab(sessionRef.current, tabId));
      },
      saveTabTo: (tabId, filePath) => saveTabToRef.current(tabId, filePath),
      openPath: async (filePath) => {
        // a full window is left alone: an assistant gets the error, the user gets no popup
        if (openPathRef.current(filePath) === "full") {
          throw new Error((await loadHandler()).TAB_LIMIT_ERROR);
        }
        const tab = sessionRef.current?.tabs.find(
          (candidate) => (candidate.filePath ?? candidate.initialFilePath) === filePath,
        );
        return tab?.id ?? null;
      },
    };

    const unsubscribe = window.electronAPI.onMcpRequest(
      async (_event, { requestId, method, params, client }) => {
        try {
          const { handleMcpRequest } = await loadHandler();
          // an edit made for this request is marked with who asked for it
          const by = assistantName(client);
          const asked = {
            ...ctx,
            markAssistantEdit: (tabId, ids) => markAssistantEdit(tabId, ids, by),
          };
          const result = await handleMcpRequest(asked, method, params);
          window.electronAPI.sendMcpResponse({ requestId, result });
        } catch (err) {
          window.electronAPI.sendMcpResponse({ requestId, error: err?.message ?? String(err) });
        }
      },
    );
    return unsubscribe;
  }, [sessionRef, commit, markAssistantEdit, outline]);

  // Ready once the tabs are restored, so a first list_tabs (e.g. right after an assistant started
  // the app) sees them; main holds requests until then.
  useEffect(() => {
    if (sessionLoaded) window.electronAPI.mcpReady?.();
  }, [sessionLoaded]);

  return { apiReporter, assistantTabs, editors, flash, endFlash, markAssistantEdit };
};

export default useAssistantBridge;
