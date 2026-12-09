import { useCallback, useEffect, useRef, useState } from "react";
import { addBlankTab } from "../tabs/tabModel";
import { handleMcpRequest, TAB_LIMIT_ERROR } from "./handleMcpRequest";

// How long a tab shows the "Claude" marker after Claude changes it.
const MARKER_MS = 4000;
const API_WAIT_MS = 8000;
const API_POLL_MS = 50;

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Answers Claude's tool calls for this window: keeps every tab's Excalidraw editor,
// runs each request through handleMcpRequest, and tracks which tabs Claude just edited.
const useClaudeBridge = ({ sessionRef, commit, openPath, loadTab, sessionLoaded }) => {
  const apisRef = useRef(new Map());
  const reportersRef = useRef(new Map());
  const timersRef = useRef(new Map());
  const openPathRef = useRef(openPath);
  const loadTabRef = useRef(loadTab);
  const [editingTabIds, setEditingTabIds] = useState(() => new Set());

  useEffect(() => {
    openPathRef.current = openPath;
    loadTabRef.current = loadTab;
  });

  // One stable callback per tab, so TabCanvas's effect doesn't rerun on every render.
  const apiReporter = useCallback((tabId) => {
    let reporter = reportersRef.current.get(tabId);
    if (!reporter) {
      reporter = (api) => {
        if (api) apisRef.current.set(tabId, api);
        else {
          apisRef.current.delete(tabId);
          reportersRef.current.delete(tabId);
        }
      };
      reportersRef.current.set(tabId, reporter);
    }
    return reporter;
  }, []);

  const markClaudeEdit = useCallback((tabId) => {
    clearTimeout(timersRef.current.get(tabId));
    setEditingTabIds((current) => new Set(current).add(tabId));
    timersRef.current.set(
      tabId,
      setTimeout(() => {
        timersRef.current.delete(tabId);
        setEditingTabIds((current) => {
          const next = new Set(current);
          next.delete(tabId);
          return next;
        });
      }, MARKER_MS),
    );
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    return () => timers.forEach((timer) => clearTimeout(timer));
  }, []);

  useEffect(() => {
    // A new or just-opened tab mounts its editor a moment later, and a file loads after that.
    // Editing before the load finishes would be overwritten by it.
    // A background tab that was never shown has no editor yet: load it (it stays hidden).
    const waitForApi = async (tabId) => {
      loadTabRef.current?.(tabId);
      const deadline = Date.now() + API_WAIT_MS;
      while (Date.now() < deadline) {
        const api = apisRef.current.get(tabId);
        if (api && !api.getAppState().isLoading) return api;
        await delay(API_POLL_MS);
      }
      throw new Error("That tab's drawing did not finish loading.");
    };

    const ctx = {
      getSession: () => sessionRef.current,
      waitForApi,
      markClaudeEdit,
      selectTab: (tabId) => {
        const current = sessionRef.current;
        if (current?.tabs.some((tab) => tab.id === tabId)) commit({ ...current, activeId: tabId });
      },
      addTab: () => {
        const current = sessionRef.current;
        if (!current) return null;
        const next = addBlankTab(current);
        if (next === current) return null;
        commit(next);
        return next.activeId;
      },
      openPath: async (filePath) => {
        // a full window is left alone: Claude gets the error, the user gets no popup
        if (openPathRef.current(filePath) === "full") throw new Error(TAB_LIMIT_ERROR);
        const tab = sessionRef.current?.tabs.find(
          (candidate) => (candidate.filePath ?? candidate.initialFilePath) === filePath,
        );
        return tab?.id ?? null;
      },
    };

    const unsubscribe = window.electronAPI.onMcpRequest(
      async (_event, { requestId, method, params }) => {
        try {
          const result = await handleMcpRequest(ctx, method, params);
          window.electronAPI.sendMcpResponse({ requestId, result });
        } catch (err) {
          window.electronAPI.sendMcpResponse({ requestId, error: err?.message ?? String(err) });
        }
      },
    );
    return unsubscribe;
  }, [sessionRef, commit, markClaudeEdit]);

  // Ready once the tabs are restored, so a first list_tabs (e.g. right after Claude started
  // the app) sees them; main holds requests until then.
  useEffect(() => {
    if (sessionLoaded) window.electronAPI.mcpReady?.();
  }, [sessionLoaded]);

  return { apiReporter, editingTabIds };
};

export default useClaudeBridge;
