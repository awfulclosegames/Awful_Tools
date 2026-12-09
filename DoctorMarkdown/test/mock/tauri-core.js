// Test mock for @tauri-apps/api/core — no filesystem access in the harness.
// Every call is recorded in window.__MOCK_INVOKES__ so tests can assert what
// the app tried to do. read_file serves from window.__MOCK_DISK__ (a path ->
// content map defined by the ?reload=1 harness variant); write_file and the
// open_*_document commands succeed without touching disk. Everything else
// throws so tests never reach anything real.
export const invoke = async (cmd, args = {}) => {
  (window.__MOCK_INVOKES__ ||= []).push({ cmd, args });
  if (cmd === "read_file") {
    if (window.__MOCK_DISK__ && args.path in window.__MOCK_DISK__) return window.__MOCK_DISK__[args.path];
    throw new Error(`read_file: no fake disk entry for ${args.path}`);
  }
  if (cmd === "write_file" || cmd === "open_document" || cmd === "open_unsaved_document") return;
  throw new Error("invoke() is unavailable in the test harness");
};