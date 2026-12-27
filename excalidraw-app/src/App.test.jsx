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
// The stage and the panel's pictures draw with the real editor, and have their own tests:
// here it only matters that presenting starts, and with what.
vi.mock("./slides/PresentationStage", () => ({
  default: ({ startId }) => <div data-testid="stage" data-start={startId ?? ""} />,
}));
vi.mock("./slides/useThumbnails", () => ({ default: () => new Map() }));

const { default: App } = await import("./App");
const { linkToElement } = await import("./slides/links");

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
    onMenuInsertVideo: noopSubscribe,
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
    onThemeChanged: vi.fn(() => () => {}),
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

  it("forwards an in-app toggle from onChange as an explicit preference", async () => {
    const api = await renderReady({ theme: "light" });
    act(() => excalidrawProps.current.onChange([], { theme: "light" }));
    act(() => excalidrawProps.current.onChange([], { theme: "dark" }));
    expect(api.setThemePreference).toHaveBeenCalledWith("dark");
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
});

describe("App: image data survives undo", () => {
  const image = { id: "img-1", type: "image", fileId: "f1", isDeleted: false };
  const f1 = { id: "f1", mimeType: "image/png", dataURL: "data:image/png;base64,AAAA", created: 1 };
  const rectangle = { id: "rect-1", type: "rectangle", isDeleted: false };

  // dropping a .excalidraw file (or a PNG/SVG with an embedded scene) replaces Excalidraw's
  // files; undoing the drop brings back the image element, but its data is no longer there
  it("hands the image data back when undo restores an image Excalidraw dropped the file of", async () => {
    await renderReady();
    // the stand-in canvas hands over its own API in an effect: let that happen first, so the
    // one given here is the one the app keeps
    await act(async () => {});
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

// What the menu bar and the main process ask of the window: tabs added, closed, chosen, opened.
describe("App: commands from the menu bar", () => {
  const scene = JSON.stringify({ elements: [], appState: { scrollX: 0, scrollY: 0 } });
  const twoTabs = {
    openTabs: {
      blank: false,
      openDialog: false,
      tabs: [{ filePath: "/one.excalidraw" }, { filePath: "/two.excalidraw" }],
      activeIndex: 0,
    },
    files: { "/one.excalidraw": scene, "/two.excalidraw": scene, "/three.excalidraw": scene },
  };
  let handlers;
  const open = async (options = twoTabs) => {
    const api = createElectronAPI(options);
    handlers = {};
    for (const name of ["onMenuNewTab", "onMenuCloseTab", "onActivateTab"]) {
      api[name] = vi.fn((callback) => {
        handlers[name] = callback;
        return () => {};
      });
    }
    render(<App />);
    await waitFor(() => expect(excalidrawProps.current).not.toBeNull());
    await waitFor(() => expect(handlers.onMenuNewTab).toBeTypeOf("function"));
    await act(async () => {});
    return api;
  };
  const tabs = () => screen.getAllByRole("tab");
  const names = () => tabs().map((tab) => tab.textContent.trim());
  const selected = () => tabs().findIndex((tab) => tab.getAttribute("aria-selected") === "true");

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    menuOpenHandler = undefined;
    cleanup();
  });
  afterEach(() => cleanup());

  it("adds a tab from File > New Tab and goes to it", async () => {
    await open();
    expect(names()).toEqual(["one", "two"]);
    await act(async () => handlers.onMenuNewTab());
    expect(names()).toEqual(["one", "two", "Untitled"]);
    expect(selected()).toBe(2);
  });

  it("closes the tab in front from File > Close Tab only when the user agrees", async () => {
    const api = await open();
    await act(async () => handlers.onMenuCloseTab());
    expect(api.confirmCloseTab).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(["one", "two"]);
    api.confirmCloseTab.mockResolvedValueOnce("remove");
    await act(async () => handlers.onMenuCloseTab());
    await waitFor(() => expect(names()).toEqual(["two"]));
    expect(selected()).toBe(0);
  });

  it("goes to the tab the main process names, and ignores one that isn't in this window", async () => {
    await open();
    await waitFor(() => expect(canvases.size).toBeGreaterThan(0));
    const [first] = [...canvases.keys()];
    await act(async () => handlers.onMenuNewTab());
    expect(selected()).toBe(2);
    await act(async () => handlers.onActivateTab({}, first));
    expect(selected()).toBe(0);
    await act(async () => handlers.onActivateTab({}, "not-a-tab"));
    expect(selected()).toBe(0);
  });

  it("opens the file picked in File > Open in a new tab, and nothing when the dialog is cancelled", async () => {
    const api = await open();
    await waitFor(() => expect(menuOpenHandler).toBeTypeOf("function"));
    await act(async () => menuOpenHandler());
    expect(api.openFileDialog).toHaveBeenCalledTimes(1);
    expect(names()).toEqual(["one", "two"]);
    api.openFileDialog.mockResolvedValueOnce({ path: "/three.excalidraw" });
    await act(async () => menuOpenHandler());
    await waitFor(() => expect(names()).toEqual(["one", "two", "three"]));
    expect(selected()).toBe(2);
    // a file that is already open is gone to, not opened twice
    api.openFileDialog.mockResolvedValueOnce({ path: "/one.excalidraw" });
    await act(async () => menuOpenHandler());
    await waitFor(() => expect(selected()).toBe(0));
    expect(names()).toEqual(["one", "two", "three"]);
  });

  it("asks which file to open as it starts, when it was started to open one", async () => {
    const api = await open({
      openTabs: { blank: true, openDialog: true, tabs: [], activeIndex: 0 },
    });
    await waitFor(() => expect(api.openFileDialog).toHaveBeenCalledTimes(1));
    expect(names()).toEqual(["Untitled"]);
    cleanup();
    const plain = await open({
      openTabs: { blank: true, openDialog: false, tabs: [], activeIndex: 0 },
    });
    await act(async () => {});
    expect(plain.openFileDialog).not.toHaveBeenCalled();
  });
});

// What the canvas does beyond drawing: following a link to something in the drawing, starting
// the slides, and passing on the keys the Slides panel has no use for.
describe("App: links, presenting and the Slides panel's keys", () => {
  const slide = { id: "s1", type: "frame", x: 0, y: 0, width: 800, height: 600, versionNonce: 1 };
  const box = {
    id: "box",
    type: "rectangle",
    frameId: "s1",
    x: 10,
    y: 10,
    width: 50,
    height: 50,
    versionNonce: 1,
  };
  const loose = {
    id: "loose",
    type: "rectangle",
    x: 2000,
    y: 0,
    width: 50,
    height: 50,
    versionNonce: 1,
  };
  let handlers;
  const open = async ({ elements = [slide, box, loose], slidesShown = false } = {}) => {
    const api = createElectronAPI();
    api.getSlidesShown = vi.fn(() => Promise.resolve(slidesShown));
    handlers = {};
    for (const name of ["onMenuPresent", "onMenuSaveAs"]) {
      api[name] = vi.fn((callback) => {
        handlers[name] = callback;
        return () => {};
      });
    }
    render(<App />);
    await waitFor(() => expect(excalidrawProps.current).not.toBeNull());
    await act(async () => {});
    // the drawing, as the canvas reports it
    const canvas = {
      scrollToContent: vi.fn(),
      getSceneElements: () => elements,
      getSceneElementsIncludingDeleted: () => elements,
      getAppState: () => ({ isLoading: false, selectedElementIds: {} }),
      getFiles: () => ({}),
      updateScene: vi.fn(),
      onChange: () => () => {},
    };
    await act(async () => excalidrawProps.current.excalidrawAPI(canvas));
    await act(async () => {});
    return { api, canvas };
  };
  const follow = (link) => {
    const event = { preventDefault: vi.fn() };
    act(() => excalidrawProps.current.onLinkOpen({ link }, event));
    return event;
  };

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    cleanup();
  });
  afterEach(() => cleanup());

  it("shows the slide a linked thing is on, or the thing itself when it is on none", async () => {
    const { canvas } = await open();
    const toBox = follow(linkToElement("box"));
    expect(toBox.preventDefault).toHaveBeenCalled();
    expect(canvas.scrollToContent).toHaveBeenLastCalledWith(slide, {
      fitToViewport: true,
      viewportZoomFactor: 0.9,
      animate: true,
      duration: 250,
    });
    follow(linkToElement("loose"));
    expect(canvas.scrollToContent.mock.calls.at(-1)[0]).toBe(loose);
    follow(linkToElement("s1"));
    expect(canvas.scrollToContent.mock.calls.at(-1)[0]).toBe(slide);
  });

  it("leaves a web link to open as usual, and does nothing for a link to something that is gone", async () => {
    const { canvas } = await open();
    const web = follow("https://example.com/page");
    expect(web.preventDefault).not.toHaveBeenCalled();
    const gone = follow(linkToElement("deleted-long-ago"));
    expect(gone.preventDefault).toHaveBeenCalled();
    expect(canvas.scrollToContent).not.toHaveBeenCalled();
  });

  it("opens the Slides panel instead of presenting a drawing that has no slides", async () => {
    const { api } = await open({ elements: [loose] });
    await waitFor(() => expect(handlers.onMenuPresent).toBeTypeOf("function"));
    await act(async () => handlers.onMenuPresent({}, {}));
    expect(api.setSlidesShown).toHaveBeenCalledWith(true);
    expect(api.setPresenting).not.toHaveBeenCalledWith(true, expect.anything());
  });

  it("presents from the first slide, in the window unless full screen is asked for", async () => {
    const { api } = await open();
    await waitFor(() => expect(handlers.onMenuPresent).toBeTypeOf("function"));
    await act(async () => handlers.onMenuPresent({}, { fromStart: true }));
    await waitFor(() => expect(api.setPresenting).toHaveBeenCalledWith(true, { windowed: true }));
    expect(api.setSlidesShown).not.toHaveBeenCalled();
    expect(screen.getByTestId("stage").dataset.start).toBe("s1");
    cleanup();
    const again = await open();
    await waitFor(() => expect(handlers.onMenuPresent).toBeTypeOf("function"));
    await act(async () => handlers.onMenuPresent({}, { fullScreen: true }));
    await waitFor(() =>
      expect(again.api.setPresenting).toHaveBeenCalledWith(true, { windowed: false }),
    );
  });

  it("gives a tool's key pressed in the Slides panel to the canvas, where tools listen", async () => {
    await open({ slidesShown: true });
    const list = await waitFor(() => {
      const found = document.querySelector(".slides-list");
      expect(found).not.toBeNull();
      return found;
    });
    const heard = [];
    document
      .querySelector(".excalidraw-container")
      .addEventListener("keydown", (event) =>
        heard.push([event.key, event.metaKey, event.shiftKey]),
      );
    fireEvent.keyDown(list, { key: "r", code: "KeyR" });
    fireEvent.keyDown(list, { key: "z", code: "KeyZ", metaKey: true, shiftKey: true });
    expect(heard).toEqual([
      ["r", false, false],
      ["z", true, true],
    ]);
  });

  it("asks where to save from File > Save As, for the tab in front", async () => {
    const { api } = await open();
    await waitFor(() => expect(handlers.onMenuSaveAs).toBeTypeOf("function"));
    await act(async () => handlers.onMenuSaveAs());
    await waitFor(() => expect(api.saveFileDialog).toHaveBeenCalledTimes(1));
  });
});
