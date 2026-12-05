import { builtinModules } from "module";
import { fileURLToPath } from "url";
import { defineConfig } from "vite";

// Bundles the MCP bridge and its dependencies into one CommonJS file. electron-builder copies
// it to Contents/Resources/mcp/, where it runs on the app's own binary in Node mode.
export default defineConfig({
  build: {
    outDir: fileURLToPath(new URL("./dist", import.meta.url)),
    emptyOutDir: true,
    target: "node22",
    minify: false,
    ssr: fileURLToPath(new URL("./server.cjs", import.meta.url)),
    rollupOptions: {
      external: [...builtinModules, ...builtinModules.map((name) => `node:${name}`)],
      output: { format: "cjs", entryFileNames: "excalidraw-mac-mcp.cjs" },
    },
  },
  ssr: { noExternal: true },
});
