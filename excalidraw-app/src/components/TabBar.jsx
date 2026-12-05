import { canAddTab } from "../../../electron/tabSession.js";
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHT_INSET } from "../../../electron/windowChrome.js";
import { tabLabel } from "../tabs/tabModel";
import "./TabBar.css";

// Drawn as SVG so they sit on the pixel grid like Excalidraw's own toolbar icons.
const CloseIcon = () => (
  <svg width="8" height="8" viewBox="0 0 8 8" aria-hidden="true">
    <path d="M1 1l6 6M7 1L1 7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
  </svg>
);

const PlusIcon = () => (
  <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
    <path d="M6 1v10M1 6h10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
  </svg>
);

const nameFor = (tab) => tabLabel(tab.filePath ?? tab.initialFilePath);

const TabBar = ({
  theme,
  tabs,
  activeId,
  claudeTabIds,
  trafficLights,
  onSelect,
  onClose,
  onNew,
}) => {
  const canAdd = canAddTab(tabs.length);
  return (
    <div
      role="tablist"
      aria-label="Drawings"
      className={`drawing-tabs drawing-tabs-${theme === "dark" ? "dark" : "light"}`}
      style={{
        height: TITLE_BAR_HEIGHT,
        paddingLeft: trafficLights ? TRAFFIC_LIGHT_INSET : 8,
        // Empty parts of this strip drag the window, since it replaces the title bar.
        WebkitAppRegion: "drag",
      }}
    >
      {tabs.map((tab) => {
        const active = tab.id === activeId;
        const name = nameFor(tab);
        const claudeEditing = claudeTabIds?.has(tab.id) ?? false;
        return (
          <div
            key={tab.id}
            className="drawing-tab"
            data-active={active ? "true" : "false"}
            data-dirty={tab.dirty ? "true" : "false"}
            role="presentation"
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
              title={tab.dirty ? `${name} — Edited` : name}
              className="drawing-tab-main"
              onClick={() => onSelect(tab.id)}
            >
              <span className="drawing-tab-label">{name}</span>
              {tab.dirty && <span className="drawing-tab-sr"> (edited)</span>}
              {claudeEditing && (
                <>
                  <span className="drawing-tab-claude" aria-hidden="true">
                    Claude
                  </span>
                  <span className="drawing-tab-sr"> (Claude edited)</span>
                </>
              )}
            </button>
            {/* Unsaved tabs show a dot here, which turns into the close button on hover. */}
            <button
              type="button"
              aria-label={`Close ${name}`}
              className="drawing-tab-close"
              onClick={() => onClose(tab.id)}
            >
              <span className="drawing-tab-dot" aria-hidden="true" />
              <CloseIcon />
            </button>
          </div>
        );
      })}
      <button
        type="button"
        aria-label="New tab"
        title="New tab (⌘T)"
        className="drawing-tab-new"
        disabled={!canAdd}
        onClick={onNew}
      >
        <PlusIcon />
      </button>
    </div>
  );
};

export default TabBar;
