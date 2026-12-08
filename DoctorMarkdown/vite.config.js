import { defineConfig } from "vite";

// Tauri expects a fixed dev port and no auto-open.
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    // Don't let the watcher descend into the Rust side. cargo compiles into
    // src-tauri/target concurrently and locks build-script .exe files there;
    // on Windows fs.watch() then throws EBUSY and crashes the dev server.
    // Rust changes are picked up by Tauri CLI's own cargo watcher instead.
    watch: {
      ignored: ["**/src-tauri/**", "**/target/**", "**/dist/**"],
    },
  },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  build: {
    target: "es2021",
    outDir: "dist",
  },
});
