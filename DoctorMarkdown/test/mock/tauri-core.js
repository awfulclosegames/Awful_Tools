// Test mock for @tauri-apps/api/core — no filesystem access in the harness.
// The ?reload=1 harness variant defines window.__MOCK_DISK__ (a path -> content
// map); read_file then serves from it so reload-from-disk is testable without
// a real Tauri backend. Everything else throws so tests never touch disk.
export const invoke = async (cmd, args = {}) => {
  if (cmd === "read_file" && window.__MOCK_DISK__ && args.path in window.__MOCK_DISK__) {
    return window.__MOCK_DISK__[args.path];
  }
  throw new Error("invoke() is unavailable in the test harness");
};