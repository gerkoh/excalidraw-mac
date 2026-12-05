import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import TabBar from "./TabBar";

const tabs = [
  { id: "tab-1", filePath: "/d/plan.excalidraw", dirty: false },
  { id: "tab-2", filePath: "/d/notes.excalidraw", dirty: true },
];

const renderBar = (claudeTabIds) =>
  render(
    <TabBar
      theme="dark"
      tabs={tabs}
      activeId="tab-1"
      claudeTabIds={claudeTabIds}
      trafficLights
      onSelect={vi.fn()}
      onClose={vi.fn()}
      onNew={vi.fn()}
    />,
  );

describe("TabBar", () => {
  afterEach(cleanup);

  it("marks the tabs Claude just edited, for sight and for screen readers", () => {
    renderBar(new Set(["tab-2"]));
    expect(
      screen.getByRole("tab", { name: /^notes\s*\(edited\)\s*\(Claude edited\)$/ }),
    ).toBeTruthy();
    expect(screen.getByRole("tab", { name: "plan" })).toBeTruthy();
    expect(document.querySelectorAll(".drawing-tab-claude")).toHaveLength(1);
  });

  it("shows no marker when Claude has not edited anything", () => {
    renderBar(undefined);
    expect(document.querySelectorAll(".drawing-tab-claude")).toHaveLength(0);
  });
});
