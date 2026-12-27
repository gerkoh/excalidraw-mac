const path = require("path");
const { pathToFileURL } = require("url");
const { LIBRARY_HOST } = require("../shared/libraryUrl.mjs");
const { VIDEO_SCHEME } = require("../shared/videoLink.mjs");

// The app's page is served from its own scheme, not file://. A file:// page gets extra powers in
// Electron (such as fetching other local files), and can't be given a security policy by header.
const APP_SCHEME = "excalidraw-app";
const APP_ORIGIN = `${APP_SCHEME}://bundle`;
const APP_URL = `${APP_ORIGIN}/index.html`;

// The sites Excalidraw can embed (ALLOWED_DOMAINS in its embeddable.ts). Anything else it is
// given stays a link.
const EMBED_HOSTS = [
  "youtube.com",
  "youtube-nocookie.com",
  "vimeo.com",
  "drive.google.com",
  "figma.com",
  "link.excalidraw.com",
  "simplepdf.eu",
  "stackblitz.com",
  "val.town",
  "giphy.com",
  "forms.microsoft.com",
  "instagram.com",
];

// What the page may load and run. Scripts come only from the app itself: no inline scripts, no
// eval, so text that ends up in the page as HTML can't run. Tweets, Reddit posts and gists are
// embedded by running those sites' scripts, so they don't render.
const CONTENT_SECURITY_POLICY = Object.entries({
  "default-src": ["'none'"],
  // Excalidraw subsets fonts with WebAssembly, for SVG exports
  "script-src": ["'self'", "'wasm-unsafe-eval'"],
  "worker-src": ["'self'", "blob:"],
  // Excalidraw styles its elements inline
  "style-src": ["'self'", "'unsafe-inline'"],
  "img-src": ["'self'", "data:", "blob:"],
  "font-src": ["'self'", "data:"],
  // videos in a drawing, streamed from their files by main (electron/videoFile.js)
  "media-src": [`${VIDEO_SCHEME}:`],
  // data: and blob: are the page's own images and fonts; the host is for shape libraries
  "connect-src": ["'self'", "data:", "blob:", `https://${LIBRARY_HOST}`],
  "frame-src": EMBED_HOSTS.flatMap((host) => [`https://${host}`, `https://*.${host}`]),
  "base-uri": ["'none'"],
  "form-action": ["'none'"],
  "frame-ancestors": ["'none'"],
})
  .map(([directive, sources]) => `${directive} ${sources.join(" ")}`)
  .join("; ");

// must run before the app is ready
const registerAppScheme = (protocol) =>
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true },
    },
    // stream: a <video> asks for its file a range at a time
    { scheme: VIDEO_SCHEME, privileges: { standard: true, secure: true, stream: true } },
  ]);

// The file in the bundle a URL asks for, or null if it points anywhere else.
const resolveBundleFile = (url, rootDir) => {
  let parsed;
  let pathname;
  try {
    parsed = new URL(url);
    pathname = decodeURIComponent(parsed.pathname);
  } catch {
    return null;
  }
  if (`${parsed.protocol}//${parsed.host}` !== APP_ORIGIN || /\0|\/$/.test(pathname)) return null;
  const file = path.join(rootDir, pathname);
  return file.startsWith(rootDir + path.sep) ? file : null;
};

const createAppProtocolHandler =
  ({ rootDir, fetchFile }) =>
  async (request) => {
    const file = resolveBundleFile(request.url, rootDir);
    if (!file || request.method !== "GET") return new Response(null, { status: 403 });
    let response;
    try {
      response = await fetchFile(pathToFileURL(file).href);
    } catch {
      return new Response(null, { status: 404 });
    }
    const headers = new Headers(response.headers);
    headers.set("Content-Security-Policy", CONTENT_SECURITY_POLICY);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(response.body, { status: response.status, headers });
  };

module.exports = {
  APP_SCHEME,
  APP_URL,
  CONTENT_SECURITY_POLICY,
  createAppProtocolHandler,
  registerAppScheme,
  resolveBundleFile,
};
