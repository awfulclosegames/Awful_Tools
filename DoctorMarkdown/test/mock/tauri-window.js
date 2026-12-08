// Test mock for @tauri-apps/api/window.
export const getCurrentWindow = () => ({
  setTitle: async () => {},
  onCloseRequested: async () => {},
  close: async () => {},
});
