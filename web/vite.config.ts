import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const repoRoot = resolve(import.meta.dirname, "..");

export default defineConfig({
  root: resolve(repoRoot, "web"),
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@nodereel/browser": resolve(repoRoot, "src/browser-engine.ts"),
    },
  },
  server: {
    port: 5178,
    proxy: {
      "/api": "http://127.0.0.1:4180",
    },
  },
  build: {
    outDir: resolve(repoRoot, "docs"),
    emptyOutDir: false,
    assetsDir: "app",
    sourcemap: false,
    target: "es2022",
    rollupOptions: {
      input: resolve(repoRoot, "web/index.html"),
      output: {
        entryFileNames: "app/index.js",
        chunkFileNames: "app/[name].js",
        assetFileNames: (assetInfo) => {
          if (assetInfo.name?.endsWith(".css")) {
            return "app/index.css";
          }
          return "app/[name][extname]";
        },
      },
    },
  },
});
