import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, waitFor, act, screen, cleanup, fireEvent } from "@testing-library/react";
import { createRequire } from "module";

const require = createRequire(import.meta.url);
const { TITLE_BAR_HEIGHT, TRAFFIC_LIGHT_INSET } = require("../../electron/windowChrome.js");

// the real Excalidraw can't render in jsdom; capture the props App passes instead,
// and hand each canvas a minimal editor API the way the real one does once it mounts
const excalidrawProps = { current: null };
const canvases = new Map();
const renderCounts = new Map();
vi.mock("@excalidraw/excalidraw", async () => {
  const { useEffect } = await import("react");
  const FakeExcalidraw = (props) => {
    if (props.tabKey) {
      canvases.set(props.tabKey, props);
      renderCounts.set(props.tabKey, (renderCounts.get(props.tabKey) ?? 0) + 1);
    }
    excalidrawProps.current = props;
    const { excalidrawAPI, tabKey } = props;
    useEffect(() => {
      excalidrawAPI?.({
        id: tabKey,
        getFiles: () => ({}),
        updateLibrary: async () => {},
        getAppState: () => ({ isLoading: false }),
        getSceneElements: () => [],
        onChange: () => () => {},
      });
    }, [excalidrawAPI, tabKey]);
    // the element the real editor listens for keys on
    return <div className="excalidraw-container" data-tab={tabKey} tabIndex={0} />;
  };
  return {
    Excalidraw: FakeExcalidraw,
    serializeAsJSON: vi.fn(() => "{}"),
    CaptureUpdateAction: {},
    // scene snapshots hash the elements; the value only has to be stable
    hashElementsVersion: () => "0",
    // the real hook needs a live editor; App's own tests cover the props, not the library
    useHandleLibrary: () => {},
  };
});
vi.mock("@excalidraw/excalidraw/index.css", () => ({}));

const { default: App } = await import("./App");

let themeChangedHandler;
let chromeHandler;
let beforeCloseHandler;
let saveAsRequestHandler;
let menuSaveHandler;
let selectTabHandler;
let menuOpenHandler;
let openFileHandler;
let mcpRequestHandler;

const emptyTabs = { blank: false, openDialog: false, tabs: [], activeIndex: 0 };

const createElectronAPI = ({ theme = "light", lastPath = null, openTabs, files = {} } = {}) => {
  const noopSubscribe = vi.fn(() => () => {});
  const restored =
    openTabs ??
    (lastPath
      ? { blank: false, openDialog: false, tabs: [{ filePath: lastPath }], activeIndex: 0 }
      : emptyTabs);
  const api = {
    getConfig: vi.fn(() => Promise.resolve(null)),
    getPendingFile: vi.fn(() => Promise.resolve(null)),
    getOpenTabs: vi.fn(() => Promise.resolve(restored)),
    readFile: vi.fn((filePath) => Promise.resolve(files[filePath] ?? null)),
    writeFile: vi.fn(() => Promise.resolve(true)),
    openFileDialog: vi.fn(() => Promise.resolve(null)),
    saveFileDialog: vi.fn(() => Promise.resolve(null)),
    acknowledgeClose: vi.fn(),
    sendSaveAsResult: vi.fn(),
    confirmCloseTab: vi.fn(() => Promise.resolve("cancel")),
    showTabLimit: vi.fn(() => Promise.resolve()),
    onMenuNewTab: noopSubscribe,
    onMenuCloseTab: noopSubscribe,
    onMenuOpen: vi.fn((callback) => {
      menuOpenHandler = callback;
      return () => {};
    }),
    onMenuSave: vi.fn((callback) => {
      menuSaveHandler = callback;
      return () => {};
    }),
    onMenuSaveAs: noopSubscribe,
    onMenuInsertFormula: noopSubscribe,
    onMenuInsertGraph: noopSubscribe,
    onMenuInsertCode: noopSubscribe,
    onMenuInsertTable: noopSubscribe,
    onMenuPresent: noopSubscribe,
    onMenuCarryToNextSlide: noopSubscribe,
    getSlidesShown: vi.fn(() => Promise.resolve(false)),
    setSlidesShown: vi.fn(),
    onSlidesShownChanged: noopSubscribe,
    getSlideLinksShown: vi.fn(() => Promise.resolve(true)),
    setSlideLinksShown: vi.fn(),
    onSlideLinksShownChanged: noopSubscribe,
    setPresenting: vi.fn(),
    onMenuSelectTab: vi.fn((callback) => {
      selectTabHandler = callback;
      return () => {};
    }),
    onOpenFile: vi.fn((callback) => {
      openFileHandler = callback;
      return () => {};
    }),
    onActivateTab: noopSubscribe,
    onSaveAsRequest: vi.fn((callback) => {
      saveAsRequestHandler = callback;
      return () => {};
    }),
    onBeforeClose: vi.fn((callback) => {
      beforeCloseHandler = callback;
      return () => {};
    }),
    setDocumentState: vi.fn(),
    getLibrary: vi.fn(() => Promise.resolve(null)),
    saveLibrary: vi.fn(() => Promise.resolve(true)),
    takePendingLibraryInstalls: vi.fn(() => Promise.resolve([])),
    onLibraryInstallRequested: noopSubscribe,
    onMcpRequest: vi.fn((callback) => {
      mcpRequestHandler = callback;
      return () => {};
    }),
    sendMcpResponse: vi.fn(),
    getTheme: vi.fn(() => Promise.resolve(theme)),
    setThemePreference: vi.fn(),
    onThemeChanged: vi.fn((callback) => {
      themeChangedHandler = callback;
      return () => {};
    }),
    onWindowChrome: vi.fn((callback) => {
      chromeHandler = callback;
      return () => {};
    }),
  };
  window.electronAPI = api;
  return api;
};

const renderReady = async (options) => {
  const api = createElectronAPI(options);
  render(<App />);
  await waitFor(() => expect(excalidrawProps.current).not.toBeNull());
  return api;
};

beforeEach(() => {
  excalidrawProps.current = null;
  canvases.clear();
  renderCounts.clear();
  chromeHandler = undefined;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  // an App left mounted can render again during the next test and replace the captured props
  cleanup();
  delete window.electronAPI;
  vi.restoreAllMocks();
});

describe("App: theme", () => {
  it("doesn't mount Excalidraw until the theme is known", async () => {
    const api = createElectronAPI();
    api.getTheme.mockReturnValue(new Promise(() => {}));
    render(<App />);
    await waitFor(() => expect(api.getOpenTabs).toHaveBeenCalled());
    await act(async () => {});
    expect(excalidrawProps.current).toBeNull();
  });

  it.each(["light", "dark"])(
    "passes the effective %s theme as Excalidraw's theme prop",
    async (theme) => {
      await renderReady({ theme });
      expect(excalidrawProps.current.theme).toBe(theme);
    },
  );

  it("keeps Excalidraw's in-app theme toggle visible", async () => {
    await renderReady();
    expect(excalidrawProps.current.UIOptions.canvasActions.toggleTheme).toBe(true);
  });

  it("keeps the existing canvas actions disabled", async () => {
    await renderReady();
    expect(excalidrawProps.current.UIOptions.canvasActions).toMatchObject({
      loadScene: false,
      saveToActiveFile: false,
      export: false,
    });
  });

  it("applies one theme to every open canvas", async () => {
    const scene = JSON.stringify({ elements: [], appState: {} });
    await renderReady({
      theme: "light",
      openTabs: {
        blank: false,
        openDialog: false,
        tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
        activeIndex: 0,
      },
      files: { "/a.excalidraw": scene, "/b.excalidraw": scene },
    });
    await waitFor(() => expect(selectTabHandler).toBeTypeOf("function"));
    act(() => selectTabHandler({}, { number: 2 }));
    await waitFor(() => expect(canvases.size).toBe(2));
    for (const props of canvases.values()) expect(props.theme).toBe("light");

    act(() => themeChangedHandler({}, "dark"));

    for (const props of canvases.values()) expect(props.theme).toBe("dark");
  });

  it("updates the theme prop when main reports a change", async () => {
    await renderReady({ theme: "light" });
    act(() => themeChangedHandler({}, "dark"));
    expect(excalidrawProps.current.theme).toBe("dark");
  });

  it("forwards an in-app toggle from onChange as an explicit preference", async () => {
    const api = await renderReady({ theme: "light" });
    act(() => excalidrawProps.current.onChange([], { theme: "light" }));
    act(() => excalidrawProps.current.onChange([], { theme: "dark" }));
    expect(api.setThemePreference).toHaveBeenCalledWith("dark");
  });

  it("doesn't set a preference when the theme prop drives the change", async () => {
    const api = await renderReady({ theme: "light" });
    act(() => excalidrawProps.current.onChange([], { theme: "light" }));
    act(() => themeChangedHandler({}, "dark"));
    act(() => excalidrawProps.current.onChange([], { theme: "dark" }));
    expect(api.setThemePreference).not.toHaveBeenCalled();
  });

  it("loads a dark-themed file without passing its theme to Excalidraw", async () => {
    const content = JSON.stringify({
      elements: [],
      appState: { theme: "dark", scrollX: 1, scrollY: 2 },
    });
    await renderReady({
      theme: "light",
      lastPath: "/a.excalidraw",
      files: { "/a.excalidraw": content },
    });
    expect(excalidrawProps.current.theme).toBe("light");
    expect(excalidrawProps.current.initialData.appState).not.toHaveProperty("theme");
  });
});

describe("App: window title", () => {
  it("reports the startup file to main", async () => {
    const api = await renderReady({
      lastPath: "/Users/me/diagram.excalidraw",
      files: { "/Users/me/diagram.excalidraw": JSON.stringify({ elements: [], appState: {} }) },
    });
    await waitFor(() =>
      expect(api.setDocumentState).toHaveBeenCalledWith(
        expect.objectContaining({
          tabs: [expect.objectContaining({ filePath: "/Users/me/diagram.excalidraw" })],
        }),
      ),
    );
  });

  it("reports untitled (null) when there is no file", async () => {
    const api = await renderReady();
    await waitFor(() =>
      expect(api.setDocumentState).toHaveBeenCalledWith(
        expect.objectContaining({
          tabs: [expect.objectContaining({ filePath: null })],
        }),
      ),
    );
  });

  it("reports untitled when the last file can't be read", async () => {
    const api = await renderReady({ lastPath: "/gone.excalidraw" });
    await waitFor(() =>
      expect(api.setDocumentState).toHaveBeenCalledWith(
        expect.objectContaining({
          tabs: [expect.objectContaining({ filePath: null })],
        }),
      ),
    );
    const reported = api.setDocumentState.mock.calls.flatMap(([state]) =>
      (state.tabs ?? []).map((tab) => tab.filePath),
    );
    expect(reported).not.toContain("/gone.excalidraw");
  });
});

describe("App: title bar", () => {
  it("keeps the tabs in the title-bar row, clear of the traffic lights", async () => {
    cleanup();
    await renderReady();
    const bar = screen.getByRole("tablist", { name: "Drawings" });
    expect(bar.style.height).toBe(`${TITLE_BAR_HEIGHT}px`);
    expect(bar.style.paddingLeft).toBe(`${TRAFFIC_LIGHT_INSET}px`);

    act(() => chromeHandler(null, { fullScreen: true }));
    expect(bar.style.paddingLeft).toBe("8px");

    act(() => chromeHandler(null, { fullScreen: false }));
    expect(bar.style.paddingLeft).toBe(`${TRAFFIC_LIGHT_INSET}px`);
  });

  it("names a tab after its file, and leaves an unsaved drawing Untitled", async () => {
    cleanup();
    await renderReady({ lastPath: "/Users/me/diagram.excalidraw" });
    expect(screen.getByRole("tab", { name: "diagram" }).textContent).toBe("diagram");

    cleanup();
    await renderReady();
    expect(screen.getByRole("tab", { name: "Untitled" }).textContent).toBe("Untitled");
  });
});

describe("App: answering main's close and Save As requests", () => {
  const scene = JSON.stringify({ elements: [], appState: { scrollX: 0, scrollY: 0 } });
  const twoFiles = {
    openTabs: {
      blank: false,
      openDialog: false,
      tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
      activeIndex: 0,
    },
    files: { "/a.excalidraw": scene, "/b.excalidraw": scene },
  };

  // every tab has handed App its save actions once its file has been read
  const renderTabs = async (options) => {
    const api = await renderReady(options);
    await waitFor(() => expect(beforeCloseHandler).toBeTypeOf("function"));
    // only the active tab reads its file at startup
    await waitFor(() =>
      expect(api.readFile).toHaveBeenCalledTimes(Math.min(1, options?.openTabs?.tabs.length ?? 0)),
    );
    await act(async () => {});
    return api;
  };

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    beforeCloseHandler = undefined;
    saveAsRequestHandler = undefined;
  });

  // the fake editor reports a first view (the baseline), then a scrolled one: a change to save
  const scrollFirstTab = async () => {
    const [props] = [...canvases.values()];
    const view = (scrollX) => ({ scrollX, scrollY: 0, zoom: { value: 1 } });
    await act(async () => props.onChange([], view(0), {}));
    await act(async () => props.onChange([], view(50), {}));
  };

  it("writes nothing for tabs that were only looked at, and still acknowledges the close", async () => {
    const api = await renderTabs(twoFiles);

    await act(async () => beforeCloseHandler());

    expect(api.writeFile).not.toHaveBeenCalled();
    expect(api.acknowledgeClose).toHaveBeenCalledTimes(1);
  });

  it("writes only the tab that changed, before acknowledging a close", async () => {
    const api = await renderTabs(twoFiles);
    await scrollFirstTab();

    await act(async () => beforeCloseHandler());

    expect(api.writeFile).toHaveBeenCalledTimes(1);
    expect(api.acknowledgeClose).toHaveBeenCalledTimes(1);
    expect(api.writeFile.mock.invocationCallOrder[0]).toBeLessThan(
      api.acknowledgeClose.mock.invocationCallOrder[0],
    );
  });

  it("still acknowledges the close when a write throws", async () => {
    const api = await renderTabs(twoFiles);
    await scrollFirstTab();
    api.writeFile.mockRejectedValue(new Error("disk full"));

    await act(async () => beforeCloseHandler());

    expect(api.writeFile).toHaveBeenCalledTimes(1);
    expect(api.acknowledgeClose).toHaveBeenCalledTimes(1);
  });

  it("runs Save As for the requested tab and reports success", async () => {
    const api = await renderTabs();
    api.saveFileDialog.mockResolvedValue("/saved.excalidraw");

    await act(async () => saveAsRequestHandler({}, "tab-unknown"));

    expect(api.saveFileDialog).toHaveBeenCalledTimes(1);
    expect(api.sendSaveAsResult).toHaveBeenCalledWith(true);
  });

  it.each([
    ["the user cancels the dialog", (api) => api.saveFileDialog.mockResolvedValue(null)],
    ["the dialog fails", (api) => api.saveFileDialog.mockRejectedValue(new Error("ipc down"))],
  ])("reports false when %s", async (_label, arrange) => {
    const api = await renderTabs();
    arrange(api);

    await act(async () => saveAsRequestHandler({}, "tab-unknown"));

    expect(api.sendSaveAsResult).toHaveBeenCalledTimes(1);
    expect(api.sendSaveAsResult).toHaveBeenCalledWith(false);
  });
});

describe("App: ⌘S", () => {
  const scene = JSON.stringify({ type: "excalidraw", elements: [], appState: {} });

  const renderWithActions = async (options) => {
    const api = await renderReady(options);
    await waitFor(() => expect(menuSaveHandler).toBeTypeOf("function"));
    await waitFor(() =>
      expect(api.readFile).toHaveBeenCalledTimes(Math.min(1, options?.openTabs?.tabs.length ?? 0)),
    );
    await act(async () => {});
    return api;
  };

  beforeEach(() => {
    menuSaveHandler = undefined;
  });

  it("opens the Save As dialog when the tab is untitled", async () => {
    const api = await renderWithActions();
    api.saveFileDialog.mockResolvedValue("/new.excalidraw");

    await act(async () => menuSaveHandler());

    expect(api.saveFileDialog).toHaveBeenCalledTimes(1);
    expect(api.writeFile).not.toHaveBeenCalled();
  });

  it("writes the tab's own file without a dialog when it has one", async () => {
    const api = await renderWithActions({
      openTabs: {
        blank: false,
        openDialog: false,
        tabs: [{ filePath: "/a.excalidraw" }],
        activeIndex: 0,
      },
      files: { "/a.excalidraw": scene },
    });

    await act(async () => menuSaveHandler());

    expect(api.saveFileDialog).not.toHaveBeenCalled();
    expect(api.writeFile).toHaveBeenCalledWith("/a.excalidraw", expect.any(String));
  });
});

describe("App: a full window (8 tabs) never replaces a drawing", () => {
  const scene = JSON.stringify({ elements: [], appState: { scrollX: 0, scrollY: 0 } });
  const paths = Array.from({ length: 8 }, (_, index) => `/tab-${index + 1}.excalidraw`);
  const newPath = "/new.excalidraw";

  const renderFullWindow = async () => {
    const api = await renderReady({
      openTabs: {
        blank: false,
        openDialog: false,
        tabs: paths.map((filePath) => ({ filePath })),
        activeIndex: 0,
      },
      files: {
        ...Object.fromEntries(paths.map((filePath) => [filePath, scene])),
        [newPath]: scene,
      },
    });
    await waitFor(() => expect(canvases.size).toBe(1));
    await waitFor(() => expect(api.readFile).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(menuOpenHandler).toBeTypeOf("function"));
    await act(async () => {});
    return api;
  };

  const expectNothingReplaced = (api, canvasesBefore) => {
    expect(api.readFile).not.toHaveBeenCalledWith(newPath);
    expect([...canvases.values()]).toEqual(canvasesBefore);
    expect(screen.getAllByRole("tab")).toHaveLength(8);
  };

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    menuOpenHandler = undefined;
    openFileHandler = undefined;
    cleanup(); // the tests above leave their apps mounted
  });
  afterEach(() => cleanup());

  it("⌘O shows the tab-limit popup instead of the open dialog", async () => {
    const api = await renderFullWindow();
    const before = [...canvases.values()];

    await act(async () => menuOpenHandler());

    expect(api.showTabLimit).toHaveBeenCalledTimes(1);
    expect(api.openFileDialog).not.toHaveBeenCalled();
    expectNothingReplaced(api, before);
  });

  it("a file sent from Finder while the window filled up shows the popup", async () => {
    const api = await renderFullWindow();
    const before = [...canvases.values()];

    await act(async () => openFileHandler({}, newPath, "add"));

    expect(api.showTabLimit).toHaveBeenCalledTimes(1);
    expectNothingReplaced(api, before);
  });

  it("the + button shows the popup instead of adding a tab", async () => {
    const api = await renderFullWindow();
    const before = [...canvases.values()];

    await act(async () => fireEvent.click(screen.getByRole("button", { name: "New tab" })));

    expect(api.showTabLimit).toHaveBeenCalledTimes(1);
    expectNothingReplaced(api, before);
  });

  it("a file that is already open still just switches to its tab", async () => {
    const api = await renderFullWindow();

    await act(async () => openFileHandler({}, paths[3], "focus"));

    expect(api.showTabLimit).not.toHaveBeenCalled();
    expect(screen.getAllByRole("tab")[3].getAttribute("aria-selected")).toBe("true");
  });
});

describe("App: hidden tabs stay still", () => {
  const scene = JSON.stringify({ elements: [], appState: { scrollX: 0, scrollY: 0 } });
  const paths = ["/a", "/b", "/c", "/d"].map((name) => `${name}.excalidraw`);

  const renderFourTabs = async () => {
    const api = await renderReady({
      openTabs: {
        blank: false,
        openDialog: false,
        tabs: paths.map((filePath) => ({ filePath })),
        activeIndex: 0,
      },
      files: Object.fromEntries(paths.map((filePath) => [filePath, scene])),
    });
    await waitFor(() => expect(selectTabHandler).toBeTypeOf("function"));
    // every tab has been shown once, so all four canvases exist
    for (const number of [2, 3, 4, 1]) await act(async () => selectTabHandler({}, { number }));
    await waitFor(() => expect(canvases.size).toBe(4));
    await waitFor(() => expect(api.readFile).toHaveBeenCalledTimes(4));
    await act(async () => {});
    return api;
  };

  const rendersDuring = async (action) => {
    const before = new Map(renderCounts);
    await act(async () => action());
    return [...renderCounts].filter(([tabKey, count]) => count !== before.get(tabKey)).length;
  };

  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));

  it("re-renders only the two canvases whose visibility changed on a tab switch", async () => {
    await renderFourTabs();
    expect(await rendersDuring(() => selectTabHandler({}, { number: 3 }))).toBe(2);
  });

  it("re-renders no canvas when an edit marks the active tab dirty", async () => {
    const api = await renderFourTabs();
    const [firstTab] = canvases.keys();
    // the first onChange after a load is its baseline, not an edit
    act(() => canvases.get(firstTab).onChange([], { viewBackgroundColor: "#fff" }));
    const edit = () => canvases.get(firstTab).onChange([], { viewBackgroundColor: "#000" });

    expect(await rendersDuring(edit)).toBe(0);
    expect(api.setDocumentState).toHaveBeenLastCalledWith(
      expect.objectContaining({
        tabs: expect.arrayContaining([expect.objectContaining({ id: firstTab, dirty: true })]),
      }),
    );
  });
});

describe("App: the keyboard focus goes to the canvas", () => {
  const scene = JSON.stringify({ elements: [], appState: {} });
  const twoTabs = {
    openTabs: {
      blank: false,
      openDialog: false,
      tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
      activeIndex: 0,
    },
    files: { "/a.excalidraw": scene, "/b.excalidraw": scene },
  };
  const shownCanvas = () => document.querySelector("div:not([inert]) > * .excalidraw-container");

  it("focuses the canvas at launch, with no click", async () => {
    await renderReady();
    await waitFor(() => expect(document.activeElement).toBe(shownCanvas()));
    expect(document.activeElement.className).toBe("excalidraw-container");
  });

  it("moves the focus to a tab's canvas when it is shown, and back again", async () => {
    await renderReady(twoTabs);
    await waitFor(() => expect(document.activeElement.className).toBe("excalidraw-container"));
    const first = document.activeElement;

    await act(async () => selectTabHandler({}, { number: 2 }));
    await waitFor(() => expect(canvases.size).toBe(2));
    await waitFor(() => expect(document.activeElement).not.toBe(first));
    const second = document.activeElement;
    expect(second.className).toBe("excalidraw-container");
    expect(second.closest("[inert]")).toBeNull();
    expect(first.closest("[inert]")).not.toBeNull();

    await act(async () => selectTabHandler({}, { number: 1 }));
    await waitFor(() => expect(document.activeElement).toBe(first));
  });

  it("keeps the focus on the canvas when a tab is picked with the mouse", async () => {
    await renderReady(twoTabs);
    await waitFor(() => expect(document.activeElement.className).toBe("excalidraw-container"));
    const tab = screen.getAllByRole("tab")[1];
    // the tab button doesn't take the focus on the way
    expect(fireEvent.mouseDown(tab)).toBe(false);
    await act(async () => fireEvent.click(tab));
    await waitFor(() => expect(canvases.size).toBe(2));
    await waitFor(() => expect(document.activeElement.closest("[inert]")).toBeNull());
    expect(document.activeElement.className).toBe("excalidraw-container");
  });

  it("gives the focus back to the canvas when the window returns from another app", async () => {
    await renderReady();
    await waitFor(() => expect(document.activeElement.className).toBe("excalidraw-container"));
    const canvas = document.activeElement;
    canvas.blur();
    expect(document.activeElement).toBe(document.body);
    act(() => void window.dispatchEvent(new window.FocusEvent("focus")));
    expect(document.activeElement).toBe(canvas);
  });

  it("leaves the focus on a tab reached with the keyboard", async () => {
    await renderReady(twoTabs);
    await waitFor(() => expect(document.activeElement.className).toBe("excalidraw-container"));
    const tab = screen.getAllByRole("tab")[0];
    tab.focus();
    act(() => void window.dispatchEvent(new window.FocusEvent("focus")));
    expect(document.activeElement).toBe(tab);
  });
});

describe("App: image data survives undo", () => {
  const image = { id: "img-1", type: "image", fileId: "f1", isDeleted: false };
  const f1 = { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 1 };
  const rectangle = { id: "rect-1", type: "rectangle", isDeleted: false };

  // dropping a .excalidraw file (or a PNG/SVG with an embedded scene) replaces Excalidraw's
  // files; undoing the drop brings back the image element, but its data is no longer there
  it("hands the image data back when undo restores an image Excalidraw dropped the file of", async () => {
    await renderReady();
    const canvas = excalidrawProps.current;
    const excalidrawAPI = {
      addFiles: vi.fn(),
      getFiles: vi.fn(() => ({})),
      getAppState: () => ({ isLoading: false }),
    };
    act(() => canvas.excalidrawAPI(excalidrawAPI));
    const props = () => excalidrawProps.current;

    act(() => props().onChange([image], {}, { f1 })); // image on the canvas
    act(() => props().onChange([{ ...image, isDeleted: true }, rectangle], {}, {})); // scene dropped
    expect(excalidrawAPI.addFiles).not.toHaveBeenCalled();

    act(() => props().onChange([image], {}, {})); // undo
    expect(excalidrawAPI.addFiles).toHaveBeenCalledTimes(1);
    expect(excalidrawAPI.addFiles).toHaveBeenCalledWith([f1]);
  });
});

describe("App: background tabs load when first shown", () => {
  const scene = JSON.stringify({ elements: [], appState: {} });
  const twoFiles = {
    openTabs: {
      blank: false,
      openDialog: false,
      tabs: [{ filePath: "/a.excalidraw" }, { filePath: "/b.excalidraw" }],
      activeIndex: 0,
    },
    files: { "/a.excalidraw": scene, "/b.excalidraw": scene },
  };

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    mcpRequestHandler = undefined;
    cleanup(); // the tests above leave their apps mounted
  });
  afterEach(() => cleanup());

  it("reads only the active tab's file at startup", async () => {
    const api = await renderReady(twoFiles);
    await waitFor(() => expect(api.readFile).toHaveBeenCalledWith("/a.excalidraw"));
    await act(async () => {});
    expect(api.readFile).not.toHaveBeenCalledWith("/b.excalidraw");
    expect(canvases.size).toBe(1);
  });

  it("still reports the background tab's file, so quitting restores it", async () => {
    const api = await renderReady(twoFiles);
    await waitFor(() => expect(api.setDocumentState).toHaveBeenCalled());
    const report = api.setDocumentState.mock.calls.at(-1)[0];
    expect(report.tabs.map((tab) => tab.filePath)).toEqual(["/a.excalidraw", "/b.excalidraw"]);
  });

  it("loads a background tab the first time it is shown, and keeps it loaded", async () => {
    const api = await renderReady(twoFiles);
    await waitFor(() => expect(selectTabHandler).toBeTypeOf("function"));

    await act(async () => selectTabHandler({}, { number: 2 }));
    await waitFor(() => expect(api.readFile).toHaveBeenCalledWith("/b.excalidraw"));
    await act(async () => selectTabHandler({}, { number: 1 }));

    expect(canvases.size).toBe(2);
    expect(api.readFile).toHaveBeenCalledTimes(2);
  });

  it("loads a background tab an assistant asks about, without switching to it", async () => {
    const api = await renderReady(twoFiles);
    await waitFor(() => expect(mcpRequestHandler).toBeTypeOf("function"));

    const listed = await new Promise((resolve) => {
      api.sendMcpResponse.mockImplementationOnce(resolve);
      mcpRequestHandler({}, { requestId: 2, method: "list_tabs", params: {} });
    });
    const background = listed.result.tabs[1].tabId;
    act(() => {
      mcpRequestHandler(
        {},
        { requestId: 3, method: "read_drawing_json", params: { tabId: background } },
      );
    });

    await waitFor(() => expect(api.readFile).toHaveBeenCalledWith("/b.excalidraw"));
    await act(async () => {});
    const selected = screen.getAllByRole("tab").map((tab) => tab.getAttribute("aria-selected"));
    expect(selected).toEqual(["true", "false"]);
  });
});
