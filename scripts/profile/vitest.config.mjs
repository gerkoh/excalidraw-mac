import path from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Only for `npm run profile`: runs the stand-in app the way the renderer tests run (jsdom, the
// canvas stub, the real @excalidraw/excalidraw). `npm test` uses the config at the top of the
// repo, which doesn't include the stand-in: it serves until told to stop, so it never finishes.
const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

export default defineConfig({
  root: repoRoot,
  test: {
    environment: "jsdom",
    include: ["scripts/profile/mockapp.vitest.js"],
    setupFiles: ["excalidraw-app/src/test/setup.js"],
    server: { deps: { inline: ["@excalidraw/excalidraw"] } },
  },
});
