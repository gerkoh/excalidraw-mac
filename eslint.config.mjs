import js from "@eslint/js";
import reactHooks from "eslint-plugin-react-hooks";
import prettier from "eslint-config-prettier";

export default [
  js.configs.recommended,

  // React (JSX) files in excalidraw-app/src
  {
    files: ["excalidraw-app/src/**/*.{js,jsx}"],
    plugins: {
      "react-hooks": reactHooks,
    },
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      parserOptions: {
        ecmaFeatures: { jsx: true },
      },
      globals: {
        window: "readonly",
        document: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        Array: "readonly",
        fetch: "readonly",
        URL: "readonly",
        Blob: "readonly",
        FileReader: "readonly",
        createImageBitmap: "readonly",
        Image: "readonly",
        XMLSerializer: "readonly",
        TextEncoder: "readonly",
        atob: "readonly",
        btoa: "readonly",
        crypto: "readonly",
      },
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
    },
  },

  // Electron main process + preload (CommonJS, Node globals)
  {
    files: ["main.js", "preload.js", "electron/**/*.js", "mcp/**/*.cjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "commonjs",
      globals: {
        __dirname: "readonly",
        require: "readonly",
        module: "readonly",
        process: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        URL: "readonly",
        Buffer: "readonly",
        Headers: "readonly",
        Response: "readonly",
      },
    },
  },

  // Loaded by index.html before the app's modules
  {
    files: ["excalidraw-app/public/**/*.js"],
    languageOptions: { globals: { window: "readonly", URL: "readonly" } },
  },

  // Code shared by main and renderer (plain ESM, only globals both environments have)
  {
    files: ["shared/**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        URL: "readonly",
        URLSearchParams: "readonly",
        decodeURIComponent: "readonly",
        console: "readonly",
      },
    },
  },

  // Developer scripts (ESM, Node)
  {
    files: ["scripts/**/*.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        process: "readonly",
        console: "readonly",
        setTimeout: "readonly",
        clearTimeout: "readonly",
        setInterval: "readonly",
        clearInterval: "readonly",
        performance: "readonly",
        Buffer: "readonly",
        fetch: "readonly",
        WebSocket: "readonly",
      },
    },
  },

  // The stand-in app of `npm run profile` (ESM, run by Vitest in jsdom, serves on Node sockets)
  {
    files: ["scripts/profile/*.vitest.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { process: "readonly", console: "readonly", setTimeout: "readonly" },
    },
  },

  // Vite + Vitest config (ESM, Node)
  {
    files: ["vite.config.mjs", "vitest.config.mjs", "mcp/vite.config.mjs", "stryker.config.mjs"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: { URL: "readonly", process: "readonly" },
    },
  },

  // Tests (ESM, run by Vitest; vitest APIs are imported explicitly, not globals)
  // main-process tests load the CommonJS modules under test via createRequire
  {
    files: ["**/*.test.{js,jsx}", "excalidraw-app/src/test/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        window: "readonly",
        console: "readonly",
        process: "readonly",
        HTMLCanvasElement: "readonly",
        document: "readonly",
        setTimeout: "readonly",
        URL: "readonly",
        Blob: "readonly",
        fetch: "readonly",
        Buffer: "readonly",
        Response: "readonly",
      },
    },
  },

  // Prettier must be last to turn off conflicting rules
  prettier,

  // Ignore build output & dependencies
  {
    ignores: [
      "node_modules/",
      "dist/",
      "excalidraw-app/dist/",
      "mcp/dist/",
      ".stryker-tmp*/",
      "reports/",
      "scripts/profile/results/",
    ],
  },
];
