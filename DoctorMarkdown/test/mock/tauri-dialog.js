// Test mock for @tauri-apps/plugin-dialog.
// Tests control the result via window.__MOCK_SAVE_PATH__ / window.__MOCK_OPEN_PATH__
// (unset = null, i.e. the user cancelled the dialog).
export const open = async () => window.__MOCK_OPEN_PATH__ ?? null;
export const save = async () => window.__MOCK_SAVE_PATH__ ?? null;