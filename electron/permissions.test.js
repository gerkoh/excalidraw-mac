import { describe, it, expect, vi } from "vitest";
import { createRequire } from "module";
import { cases } from "../test/cases.js";

const require = createRequire(import.meta.url);
const { isPermissionAllowed, restrictPermissions } = require("./permissions");

const APP_URL = "excalidraw-app://bundle/index.html";
const YOUTUBE = "https://www.youtube.com/embed/x";

describe("isPermissionAllowed", () => {
  cases(["clipboard-read", "clipboard-sanitized-write", "fullscreen"])(
    "lets the app use %s",
    (permission) => {
      expect(isPermissionAllowed(permission, APP_URL, APP_URL)).toBe(true);
      // a permission check passes an origin, with a trailing slash
      expect(isPermissionAllowed(permission, "excalidraw-app://bundle/", APP_URL)).toBe(true);
    },
  );

  cases(["media", "geolocation", "notifications", "midi", "hid", "usb", "openExternal", "new"])(
    "denies %s, even to the app",
    (permission) => {
      expect(isPermissionAllowed(permission, APP_URL, APP_URL)).toBe(false);
    },
  );

  it("lets an embedded page go full screen, and nothing else", () => {
    expect(isPermissionAllowed("fullscreen", YOUTUBE, APP_URL)).toBe(true);
    expect(isPermissionAllowed("clipboard-read", YOUTUBE, APP_URL)).toBe(false);
    expect(isPermissionAllowed("clipboard-read", "", APP_URL)).toBe(false);
    expect(isPermissionAllowed("clipboard-read", undefined, APP_URL)).toBe(false);
  });
});

describe("restrictPermissions", () => {
  it("answers requests, checks and device prompts", () => {
    const handlers = {};
    restrictPermissions(
      {
        setPermissionRequestHandler: (handler) => (handlers.request = handler),
        setPermissionCheckHandler: (handler) => (handlers.check = handler),
        setDevicePermissionHandler: (handler) => (handlers.device = handler),
      },
      APP_URL,
    );
    const callback = vi.fn();
    handlers.request(null, "media", callback, { requestingUrl: APP_URL });
    handlers.request(null, "clipboard-read", callback, { requestingUrl: APP_URL });
    expect(callback.mock.calls).toEqual([[false], [true]]);
    expect(handlers.check(null, "geolocation", "excalidraw-app://bundle/")).toBe(false);
    expect(handlers.check(null, "fullscreen", "excalidraw-app://bundle/")).toBe(true);
    expect(handlers.device({ deviceType: "hid" })).toBe(false);
  });
});
