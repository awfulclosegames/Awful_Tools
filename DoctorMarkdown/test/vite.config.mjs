// Vite config for the test harness: serves the real app sources from the
// project root with the Tauri API modules swapped for mocks, so doc.js runs
// unmodified in a plain browser.
import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  root: here(".."),
  server: {
    port: 5199,
    strictPort: true,
    // The Tauri build output holds locked binaries (.exe) that make the dev
    // server's file watcher throw EBUSY and crash; never watch them.
    watch: { ignored: ["**/src-tauri/target/**", "**/node_modules/**", "**/.git/**"] },
  },
  resolve: {
    alias: [
      { find: "@tauri-apps/api/core", replacement: here("./mock/tauri-core.js") },
      { find: "@tauri-apps/api/window", replacement: here("./mock/tauri-window.js") },
      { find: "@tauri-apps/plugin-dialog", replacement: here("./mock/tauri-dialog.js") },
    ],
  },
});
