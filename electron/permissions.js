// What a page may ask Chromium for. Electron allows everything unless told otherwise (camera,
// microphone, location, notifications, USB, ...); a drawing app only needs these, and only for
// its own page: an embedded video can go full screen, but nothing embedded gets the clipboard.
const APP_PERMISSIONS = new Set(["clipboard-read", "clipboard-sanitized-write", "fullscreen"]);
const EMBED_PERMISSIONS = new Set(["fullscreen"]);

const originOf = (url) => {
  try {
    const { protocol, host } = new URL(url);
    return `${protocol}//${host}`;
  } catch {
    return null;
  }
};

const isPermissionAllowed = (permission, requestingUrl, appUrl) =>
  (originOf(requestingUrl) === originOf(appUrl) ? APP_PERMISSIONS : EMBED_PERMISSIONS).has(
    permission,
  );

const restrictPermissions = (session, appUrl) => {
  // the page asks for something...
  session.setPermissionRequestHandler((_webContents, permission, callback, details) =>
    callback(isPermissionAllowed(permission, details.requestingUrl, appUrl)),
  );
  // ...or checks whether it would get it, which some features use without ever asking
  session.setPermissionCheckHandler((_webContents, permission, requestingOrigin) =>
    isPermissionAllowed(permission, requestingOrigin, appUrl),
  );
  session.setDevicePermissionHandler(() => false);
};

module.exports = { isPermissionAllowed, restrictPermissions };
