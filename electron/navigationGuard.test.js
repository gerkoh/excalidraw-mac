import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createRequire } from "module";
import { EventEmitter } from "events";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { isExternallyOpenable, attachNavigationGuard } = require("./navigationGuard");

const APP_URL = "file:///Applications/excalidraw-mac.app/Contents/Resources/app/dist/index.html";

const DENIED = [
  "file:///etc/passwd",
  "file:///Users/me/drawing.excalidraw",
  "javascript:alert(1)",
  " javascript:alert(1)",
  "JAVASCRIPT:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "blob:https://example.com/uuid",
  "vbscript:msgbox",
  "ftp://example.com",
  "ssh://example.com",
  "smb://server/share",
  "x-apple.systempreferences:com.apple.preference",
  "vscode://file/etc/passwd",
  "slack://open",
  "tel:+123456",
  "about:blank",
  "chrome://settings",
  "devtools://devtools",
  "",
  "not a url",
  "//example.com",
  "example.com",
];

describe("isExternallyOpenable", () => {
  cases(DENIED)("denies %j", (url) => {
    expect(isExternallyOpenable(url)).toBe(false);
  });
});

describe("attachNavigationGuard", () => {
  let webContents;
  let openExternal;
  let windowOpenHandler;

  const navigate = (url) => {
    const event = { url, preventDefault: vi.fn() };
    webContents.emit("will-navigate", event, url);
    return event;
  };

  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    webContents = new EventEmitter();
    webContents.setWindowOpenHandler = vi.fn((handler) => {
      windowOpenHandler = handler;
    });
    openExternal = vi.fn(() => Promise.resolve());
    attachNavigationGuard(webContents, { appUrl: APP_URL, openExternal });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("window.open (links, Browse libraries)", () => {
    it("logs, rather than throws, when the OS fails to open the URL", async () => {
      openExternal.mockRejectedValue(new Error("no handler"));
      expect(windowOpenHandler({ url: "https://example.com" })).toEqual({ action: "deny" });
      await vi.waitFor(() =>
        expect(console.error).toHaveBeenCalledWith(
          "[main] Failed to open URL externally:",
          "https://example.com",
          expect.any(Error),
        ),
      );
    });
  });

  describe("will-navigate", () => {
    it("lets the app navigate to its own index (e.g. hash changes)", () => {
      const event = navigate(`${APP_URL}#scene`);
      expect(event.preventDefault).not.toHaveBeenCalled();
      expect(openExternal).not.toHaveBeenCalled();
    });

    it("falls back to the legacy url argument when the event has none", () => {
      const event = { preventDefault: vi.fn() };
      webContents.emit("will-navigate", event, "https://example.com");
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(openExternal).toHaveBeenCalledWith("https://example.com");
    });

    it("blocks when no url is given at all", () => {
      const event = { preventDefault: vi.fn() };
      webContents.emit("will-navigate", event);
      expect(event.preventDefault).toHaveBeenCalledTimes(1);
      expect(openExternal).not.toHaveBeenCalled();
    });
  });
});
