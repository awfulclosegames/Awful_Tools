// Shared helpers: theme, toasts, drag & drop, recent files.

export const MD_FILTERS = [
  { name: "Markdown", extensions: ["md", "markdown", "mdown", "txt"] },
];

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  try { localStorage.setItem("dm-theme", theme); } catch (_) {}
}

export function initialTheme() {
  try {
    const saved = localStorage.getItem("dm-theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch (_) {}
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

// ---- Remembered view mode (shared across windows via localStorage) ----
const VIEW_MODES = ["raw", "split", "rendered"];

export function saveViewMode(mode) {
  try { localStorage.setItem("dm-viewmode", mode); } catch (_) {}
}

export function initialViewMode() {
  try {
    const saved = localStorage.getItem("dm-viewmode");
    if (VIEW_MODES.includes(saved)) return saved;
  } catch (_) {}
  return "split";
}

// ---- Remembered outline-sidebar visibility (shared across windows) ----
// Only meaningful in Rendered view; the pane is hidden in every other mode.
export function saveTocVisible(visible) {
  try { localStorage.setItem("dm-toc", visible ? "1" : "0"); } catch (_) {}
}

export function initialTocVisible() {
  try {
    const saved = localStorage.getItem("dm-toc");
    if (saved === "0") return false;
    if (saved === "1") return true;
  } catch (_) {}
  return true; // shown by default
}

// ---- Remembered outline-sidebar width (shared across windows) ----
// The pane is resizable via its right-edge handle; long, deeply indented
// headings need more room than the 220px default.
export const TOC_MIN_PX = 150;
export const TOC_MAX_PX = 600;

export function saveTocWidth(px) {
  try { localStorage.setItem("dm-toc-width", String(Math.round(px))); } catch (_) {}
}

export function initialTocWidth() {
  try {
    const w = parseInt(localStorage.getItem("dm-toc-width"), 10);
    if (Number.isFinite(w) && w >= TOC_MIN_PX && w <= TOC_MAX_PX) return w;
  } catch (_) {}
  return 220; // matches the .pane.toc default in styles.css
}

export function toast(message, kind = "info") {
  let host = document.querySelector(".toast-host");
  if (!host) {
    host = document.createElement("div");
    host.className = "toast-host";
    Object.assign(host.style, {
      position: "fixed", bottom: "42px", left: "50%", transform: "translateX(-50%)",
      display: "flex", flexDirection: "column", gap: "8px", zIndex: "200", pointerEvents: "none",
    });
    document.body.appendChild(host);
  }
  const el = document.createElement("div");
  el.textContent = message;
  Object.assign(el.style, {
    background: kind === "error" ? "#7f1d1d" : "var(--bg-raise)",
    color: kind === "error" ? "#fecaca" : "var(--text)",
    border: "1px solid var(--border)", borderRadius: "10px",
    padding: "9px 16px", fontSize: "13px", boxShadow: "var(--shadow)",
    opacity: "0", transition: "opacity .2s",
  });
  host.appendChild(el);
  requestAnimationFrame(() => (el.style.opacity = "1"));
  setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 250); }, 3200);
}

// ---- Remembered window size (shared across windows via localStorage) ----
// The home window and the document windows each remember their last inner size.
// Restored on startup; position is still decided by the OS / `center` config.
export function rememberWindowSize() {
  if (!window.__TAURI_INTERNALS__) return; // plain-browser dev: nothing to restore
  const key = window.__DOC__ ? "dm-size-doc" : "dm-size-main";

  const write = () => {
    try {
      localStorage.setItem(key, JSON.stringify({ w: window.innerWidth, h: window.innerHeight }));
    } catch (_) {}
  };
  let timer = null;
  const save = (flush = false) => {
    clearTimeout(timer);
    if (flush) return write(); // e.g. on exit — don't lose a last-second resize
    timer = setTimeout(write, 250); // debounce drag-resize storms
  };

  (async () => {
    try {
      const { getCurrentWindow, LogicalSize } = await import("@tauri-apps/api/window");
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(key) || "null"); } catch (_) {}
      if (saved && Number.isFinite(saved.w) && Number.isFinite(saved.h) && saved.w >= 100 && saved.h >= 100) {
        await getCurrentWindow().setSize(new LogicalSize(saved.w, saved.h));
      }
      window.addEventListener("resize", () => save());
      window.addEventListener("pagehide", () => save(true));
    } catch (_) {}
  })();
}

// ---- Recent files (shared across windows via localStorage) ----
const RECENT_KEY = "dm-recent";

export function getRecents() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]"); } catch (_) { return []; }
}

export function addRecent({ name, path }) {
  if (!path) return;
  const list = getRecents().filter((r) => r.path !== path);
  list.unshift({ name, path, t: Date.now() });
  try { localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 8))); } catch (_) {}
}

export function removeRecent(path) {
  try {
    const list = getRecents().filter((r) => r.path !== path);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list));
  } catch (_) {}
}

// ---- Context menu (shared across windows) ----
// Used by the doc window's source pane and the home window's recent list.
// DOM contract the tests rely on: #ctxmenu > button.ctx-item (with
// .disabled when the item can't run). `items` is a list of
// { label, fn, disabled? }; fn only runs for enabled items.
let ctxMenu = null;

const ctxCloseOnKey = (e) => { if (e.key === "Escape") closeContextMenu(); };
const ctxCloseOnAway = (e) => { if (ctxMenu && !ctxMenu.contains(e.target)) closeContextMenu(); };
const ctxCloseOnScroll = () => closeContextMenu();

export function closeContextMenu() {
  if (!ctxMenu) return;
  ctxMenu.remove();
  ctxMenu = null;
  window.removeEventListener("keydown", ctxCloseOnKey, true);
  document.removeEventListener("pointerdown", ctxCloseOnAway, true);
  window.removeEventListener("scroll", ctxCloseOnScroll, true);
}

export function openContextMenu(x, y, items) {
  closeContextMenu();
  const menu = document.createElement("div");
  menu.id = "ctxmenu";
  for (const it of items) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = it.disabled ? "ctx-item disabled" : "ctx-item";
    b.textContent = it.label;
    b.addEventListener("click", () => {
      closeContextMenu();
      if (!it.disabled) it.fn();
    });
    menu.appendChild(b);
  }
  document.body.appendChild(menu);
  ctxMenu = menu;
  // Keep the menu fully inside the viewport.
  const r = menu.getBoundingClientRect();
  menu.style.left = `${Math.max(4, Math.min(x, window.innerWidth - r.width - 4))}px`;
  menu.style.top = `${Math.max(4, Math.min(y, window.innerHeight - r.height - 4))}px`;
  window.addEventListener("keydown", ctxCloseOnKey, true);
  document.addEventListener("pointerdown", ctxCloseOnAway, true);
  window.addEventListener("scroll", ctxCloseOnScroll, true);
}

// ---- Drag & drop of files from the OS ----

export async function enableFileDrop(onFiles) {
  const handlePaths = (paths) => {
    const files = (paths || [])
      .filter((p) => typeof p === "string" && p.length)
      .map((path) => ({ path, name: path.split(/[\\/]/).pop() }));
    if (!files.length) return;
    onFiles(files);
  };

  // On Windows, Tauri replaces WebView2's drag & drop handler with its own native
  // OLE handler (enabled by default): Explorer file drags are intercepted at the
  // window level and delivered as `tauri://drag-*` events carrying real disk
  // paths — the DOM never sees a usable HTML5 drop. Use the first-party API for
  // that; the HTML5 path below stays only for plain-browser dev (vite without Tauri).
  if (window.__TAURI_INTERNALS__) {
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().onDragDropEvent((event) => {
        const p = event.payload;
        if (p.type === "enter") document.body.classList.add("dragging");
        else if (p.type === "leave" || p.type === "drop") {
          document.body.classList.remove("dragging");
          if (p.type === "drop") handlePaths(p.paths);
        }
      });
      return;
    } catch (_) {}
  }

  let depth = 0;
  // Accept drops that carry files either as File objects or as a uri-list
  // (WebView2 on Windows sometimes only advertises the latter).
  const hasFiles = (e) => {
    const types = Array.from(e.dataTransfer?.types || []);
    return types.includes("Files") || types.includes("text/uri-list");
  };

  window.addEventListener("dragenter", (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    document.body.classList.add("dragging");
  });
  window.addEventListener("dragover", (e) => {
    if (!hasFiles(e)) e.preventDefault();
  });
  window.addEventListener("dragleave", (e) => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) document.body.classList.remove("dragging");
  });
  window.addEventListener("drop", async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth = 0;
    document.body.classList.remove("dragging");

    const out = await collectDroppedFiles(e.dataTransfer);
    if (!out.length) {
      const types = Array.from(e.dataTransfer?.types || []).join(", ") || "none";
      toast(`Couldn't open the dropped file (data types: ${types})`, "error");
      return;
    }
    onFiles(out);
  });
}

const isAbsPath = (p) => /^[A-Za-z]:[\\/]/.test(p) || p.startsWith("/") || p.startsWith("\\");

// Convert a dropped URI ("file:///D:/a%20b/x.md") to an OS path; pass through
// values that are already plain paths. Returns null for anything else.
function uriToPath(t) {
  if (isAbsPath(t)) return t;
  try {
    const u = new URL(t);
    if (u.protocol !== "file:") return null;
    let p = decodeURIComponent(u.pathname);
    if (/^\/[A-Za-z]:[\\/]/.test(p)) p = p.slice(1);               // /D:/... -> D:/...
    else if (u.host && u.host !== "localhost") p = `\\\\${u.host}${p}`; // UNC share
    return p.replace(/\//g, "\\");
  } catch {
    return null;
  }
}

function extractPaths(raw) {
  const out = [];
  for (const line of String(raw).split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const p = uriToPath(t);
    if (p && isAbsPath(p)) out.push(p);
  }
  return out;
}

async function collectDroppedFiles(dt) {
  const files = Array.from(dt?.files || []);
  // WebView2 (Windows) often leaves dataTransfer.files empty when files are
  // dropped from Explorer — the paths still arrive in the text/uri-list payload.
  const uriPaths = extractPaths(
    dt ? dt.getData("text/uri-list") || dt.getData("text/plain") : ""
  );

  // Prefer real disk paths whenever we can get them, so the document keeps its
  // location on save. (Tauri v1 exposed file.path; some webviews still do.)
  const byPath = files
    .map((f) => ({ path: typeof f.path === "string" ? f.path : "", name: f.name }))
    .filter((f) => isAbsPath(f.path));
  if (byPath.length) return byPath;

  if (uriPaths.length && (!files.length || uriPaths.length === files.length)) {
    return uriPaths.map((p) => ({ path: p, name: p.split(/[\\/]/).pop() }));
  }

  // Last resort: read the content in-page (opens as an unsaved document).
  const out = [];
  for (const file of files) {
    try {
      out.push({ path: null, name: file.name, content: await file.text() });
    } catch (err) {
      toast(`Could not read ${file.name}: ${err}`, "error");
    }
  }
  return out;
}
