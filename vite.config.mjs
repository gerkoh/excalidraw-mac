import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { cspSafeExcalidraw } from "./scripts/cspSafeExcalidraw.mjs";

export default defineConfig({
  root: "excalidraw-app",
  base: "./",
  plugins: [react(), cspSafeExcalidraw()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
