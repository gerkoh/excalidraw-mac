import { defineConfig } from "vitest/config";

// two projects so each test runs in the environment its code runs in:
// electron main/preload in node, renderer in jsdom
// a test that asserts nothing passes whatever the code does: it fails here instead
const expect = { requireAssertions: true };

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "main",
          environment: "node",
          expect,
          include: [
            "*.test.js",
            "electron/**/*.test.js",
            "shared/**/*.test.js",
            "mcp/**/*.test.js",
            "scripts/**/*.test.js",
          ],
        },
      },
      {
        test: {
          name: "renderer",
          environment: "jsdom",
          expect,
          include: ["excalidraw-app/src/**/*.test.{js,jsx}"],
          setupFiles: ["excalidraw-app/src/test/setup.js"],
          server: { deps: { inline: ["@excalidraw/excalidraw"] } },
        },
      },
    ],
  },
});
