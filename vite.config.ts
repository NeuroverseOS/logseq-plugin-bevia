import { defineConfig } from "vite";

// A Logseq plugin is a small web page Logseq loads from the plugin's own folder, so every path is relative.
export default defineConfig({
  base: "./",
  build: { target: "es2020", outDir: "dist", emptyOutDir: true, sourcemap: false },
});
