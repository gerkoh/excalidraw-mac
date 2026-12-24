import { useEffect, useRef, useState } from "react";
import { MAX_TABS } from "../../../electron/tabSession.js";
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHT_INSET } from "../../../electron/windowChrome.js";
import { tabLabel } from "../tabs/tabModel";
import "./TabBar.css";
import { UNNAMED_ASSISTANT } from "../assistant/assistantName.js";

// How long ⌘ is held on its own before the ⌘N badges appear.
export const BADGE_DELAY_MS = 400;

// How long the pointer rests on a tab before its card appears.
const HOVER_CARD_DELAY_MS = 450;

// Drawn as SVG so they sit on the pixel grid like Excalidraw's own toolbar icons.
const CloseIcon = () => (
  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
    <path d="M1 1l6 6M7 1L1 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

// Shown before the title for a few seconds after an AI assistant edits the drawing, the way
// Rex puts an agent's icon before a tab's title.
const SparkleIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path
      d="M6 0.5c.3 2.6 1.6 4.4 5.5 5.5-3.9 1.1-5.2 2.9-5.5 5.5C5.7 8.9 4.4 7.1.5 6 4.4 4.9 5.7 3.1 6 .5z"
      fill="currentColor"
    />
  </svg>
);

const PlusIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const nameFor = (tab) => tabLabel(tab.filePath ?? tab.initialFilePath);
const pathFor = (tab) => tab.filePath ?? tab.initialFilePath ?? null;

// "/Users/me/Drawings/plan.excalidraw" -> "~/Drawings"
const folderFor = (filePath) => {
  if (!filePath) return null;
  const folder = filePath.slice(0, filePath.lastIndexOf("/")) || "/";
  return folder.replace(/^\/Users\/[^/]+/, "~");
};

const statusFor = (tab) => {
  if (!pathFor(tab)) return "Not saved yet";
  return tab.dirty ? "Edited" : "Saved";
};

// ⌘1…⌘8 match the tab's position; the window can hold at most MAX_TABS (8) tabs.
const shortcutFor = (index) => (index < MAX_TABS ? `⌘${index + 1}` : null);

const TabBar = ({
  theme,
  tabs,
  activeId,
  assistantTabs,
  // tabId -> the name of the assistant that made the edit, when it gave one
  editors,
  trafficLights,
  onSelect,
  onClose,
  onNew,
}) => {
  const [card, setCard] = useState(null);
  const hoverTimer = useRef(null);

  useEffect(() => () => clearTimeout(hoverTimer.current), []);

  // The ⌘N badges work as in Rex: they appear once ⌘ has been held on its own for a moment,
  // so a quick ⌘S or ⌘C never flashes them, and any ⌘ shortcut other than ⌘1…⌘9 puts them
  // away until ⌘ is pressed again.
  const [commandHeld, setCommandHeld] = useState(false);
  useEffect(() => {
    let timer = null;
    let dismissed = false;
    const hide = () => {
      clearTimeout(timer);
      timer = null;
      setCommandHeld(false);
    };
    const release = () => {
      dismissed = false;
      hide();
    };
    const onKeyDown = (event) => {
      if (!event.metaKey && event.key !== "Meta") return release();
      if (event.key === "Meta") {
        if (timer || dismissed) return;
        timer = setTimeout(() => {
          timer = null;
          setCommandHeld(true);
        }, BADGE_DELAY_MS);
        return;
      }
      if (/^[1-9]$/.test(event.key)) return;
      dismissed = true;
      hide();
    };
    const onKeyUp = (event) => {
      if (event.key === "Meta" || !event.metaKey) release();
    };
    // A key-up can also be missed while the window keeps focus (the ⌘⇧4 screenshot overlay
    // takes it), so any pointer move made with ⌘ up hides the badges too.
    const onPointerMove = (event) => {
      if (!event.metaKey) release();
    };
    // Capture phase, so the canvas can't stop the keys before the badges hear them.
    const capture = { capture: true };
    window.addEventListener("keydown", onKeyDown, capture);
    window.addEventListener("keyup", onKeyUp, capture);
    window.addEventListener("pointermove", onPointerMove, capture);
    // ⌘Tab to another app never delivers the key-up here.
    window.addEventListener("blur", release);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, capture);
      window.removeEventListener("keyup", onKeyUp, capture);
      window.removeEventListener("pointermove", onPointerMove, capture);
      window.removeEventListener("blur", release);
    };
  }, []);

  const showCardLater = (tabId, element) => {
    clearTimeout(hoverTimer.current);
    hoverTimer.current = setTimeout(() => {
      const rect = element.getBoundingClientRect();
      setCard({ tabId, left: rect.left, top: rect.bottom + 6 });
    }, HOVER_CARD_DELAY_MS);
  };

  const hideCard = () => {
    clearTimeout(hoverTimer.current);
    setCard(null);
  };

  const cardTab = card && tabs.find((tab) => tab.id === card.tabId);

  return (
    <div
      role="tablist"
      aria-label="Drawings"
      className={`drawing-tabs drawing-tabs-${theme === "dark" ? "dark" : "light"}`}
      data-shortcuts={commandHeld ? "true" : "false"}
      // A click here leaves the keyboard focus where it was, on the canvas, so a tool key works
      // straight after picking a tab. The Tab key still reaches these buttons.
      onMouseDown={(event) => event.preventDefault()}
      style={{
        height: TITLE_BAR_HEIGHT,
        paddingLeft: trafficLights ? TRAFFIC_LIGHT_INSET : 8,
        // Empty parts of this strip drag the window, since it replaces the title bar.
        WebkitAppRegion: "drag",
      }}
    >
      <div className="drawing-tabs-track" role="presentation">
        {tabs.map((tab, index) => {
          const active = tab.id === activeId;
          const name = nameFor(tab);
          const shortcut = shortcutFor(index);
          // "editing" or "leaving" (fading out); the screen-reader note goes as the fade starts
          const markerStatus = assistantTabs?.get(tab.id);
          const editor = editors?.get(tab.id) ?? UNNAMED_ASSISTANT;
          return (
            <div
              key={tab.id}
              className="drawing-tab"
              data-active={active ? "true" : "false"}
              data-dirty={tab.dirty ? "true" : "false"}
              role="presentation"
              onMouseEnter={(event) => showCardLater(tab.id, event.currentTarget)}
              onMouseLeave={hideCard}
              onMouseDown={hideCard}
              onAuxClick={(event) => {
                if (event.button !== 1) return;
                event.preventDefault();
                onClose(tab.id);
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                aria-describedby={card?.tabId === tab.id ? "drawing-tab-card" : undefined}
                className="drawing-tab-main"
                onClick={() => onSelect(tab.id)}
              >
                {markerStatus && (
                  <span
                    className="drawing-tab-assistant"
                    data-leaving={markerStatus === "leaving" ? "true" : undefined}
                    aria-hidden="true"
                    title={`${editor} edited this drawing`}
                  >
                    <SparkleIcon />
                  </span>
                )}
                <span className="drawing-tab-label">{name}</span>
                {tab.dirty && <span className="drawing-tab-sr"> (edited)</span>}
                {markerStatus === "editing" && (
                  <span className="drawing-tab-sr"> ({editor} edited)</span>
                )}
              </button>
              {/* One slot: the unsaved dot, the close button on hover, the ⌘N badge while ⌘ is held. */}
              <span className="drawing-tab-end">
                <span className="drawing-tab-dot" aria-hidden="true" />
                {shortcut && (
                  <kbd className="drawing-tab-key" aria-hidden="true">
                    {shortcut}
                  </kbd>
                )}
                <button
                  type="button"
                  aria-label={`Close ${name}`}
                  className="drawing-tab-close"
                  onClick={() => onClose(tab.id)}
                >
                  <CloseIcon />
                </button>
              </span>
            </div>
          );
        })}
      </div>
      <button
        type="button"
        aria-label="New tab"
        title="New tab (⌘T)"
        className="drawing-tab-new"
        onClick={onNew}
      >
        <PlusIcon />
      </button>
      {cardTab && (
        <div
          id="drawing-tab-card"
          role="tooltip"
          className="drawing-tab-card"
          style={{ left: card.left, top: card.top }}
        >
          <div className="drawing-tab-card-title">{nameFor(cardTab)}</div>
          <div className="drawing-tab-card-row">
            <span className="drawing-tab-card-path">
              {folderFor(pathFor(cardTab)) ?? "Untitled drawing"}
            </span>
            <span className="drawing-tab-card-status">{statusFor(cardTab)}</span>
          </div>
        </div>
      )}
    </div>
  );
};

export default TabBar;
