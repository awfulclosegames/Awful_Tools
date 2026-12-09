// Home / landing window: drop zone, New/Open actions, recent files.
import { invoke } from "@tauri-apps/api/core";
import { open as dlgOpen } from "@tauri-apps/plugin-dialog";
import { ICONS, makeButton } from "./icons.js";
import {
  MD_FILTERS, addRecent, applyTheme, enableFileDrop, getRecents, initialTheme,
  openContextMenu, removeRecent, toast,
} from "./shared.js";

export function initHome(root) {
  // Theme: shared across windows via localStorage; defaults to the OS scheme.
  let theme = initialTheme();
  applyTheme(theme);

  root.innerHTML = `
    <div class="home">
      <div class="home-logo">${ICONS.logo}</div>
      <h1>DoctorMarkdown</h1>
      <p class="tagline">A fast, high-tech markdown editor — one window per document.</p>
      <div class="dropzone">
        <div class="dz-icon">&#8681;</div>
        <div><strong>Drop .md files here</strong> to open them,<br/>or use the buttons below.</div>
      </div>
      <div class="home-actions"></div>
      <div class="recent" id="recent"></div>
    </div>`;

  const actions = root.querySelector(".home-actions");
  const btnNew = makeButton("Create a new document", ICONS.plus, { cls: "primary big" });
  const btnOpen = makeButton("Open a file from disk", ICONS.folder, { cls: "big" });
  // append text labels next to the icons
  for (const [btn, text] of [[btnNew, "  New Document"], [btnOpen, "  Open File…"]]) {
    const s = document.createElement("span");
    s.textContent = text;
    btn.appendChild(s);
  }
  actions.append(btnNew, btnOpen);

  // Floating theme toggle (top-right corner).
  const btnTheme = makeButton("Toggle light/dark theme", ICONS.sun, { cls: "home-theme" });
  const syncThemeBtn = () => { btnTheme.innerHTML = theme === "dark" ? ICONS.sun : ICONS.moon; };
  syncThemeBtn();
  btnTheme.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    syncThemeBtn();
  });
  document.body.appendChild(btnTheme);

  btnNew.addEventListener("click", () =>
    invoke("open_unsaved_document", { name: "Untitled.md", content: "" }).catch((e) => toast(String(e), "error"))
  );

  btnOpen.addEventListener("click", async () => {
    try {
      const path = await dlgOpen({ filters: MD_FILTERS, multiple: false });
      if (path) await invoke("open_document", { path });
    } catch (e) { toast(String(e), "error"); }
  });

  renderRecents(root);
  // Re-sync theme + recents when this window regains focus (other windows may
  // have changed the shared theme choice).
  window.addEventListener("focus", () => {
    theme = initialTheme();
    applyTheme(theme);
    syncThemeBtn();
    renderRecents(root);
  });

  enableFileDrop(async (files) => {
    for (const f of files) {
      if (f.path) {
        addRecent({ name: f.name, path: f.path });
        await invoke("open_document", { path: f.path }).catch((e) => toast(String(e), "error"));
      } else {
        await invoke("open_unsaved_document", { name: f.name, content: f.content })
          .catch((e) => toast(String(e), "error"));
      }
    }
  });
}

function renderRecents(root) {
  const host = root.querySelector("#recent");
  if (!host) return;
  const recents = getRecents();
  if (!recents.length) { host.innerHTML = ""; return; }
  host.innerHTML = `<h2>Recent</h2>` + recents.map((r, i) => `
    <div class="recent-item" data-i="${i}" title="${r.path}">
      <span class="ri-name"></span><span class="ri-path"></span>
    </div>`).join("");
  host.querySelectorAll(".recent-item").forEach((el, i) => {
    const r = recents[i];
    el.querySelector(".ri-name").textContent = r.name;
    el.querySelector(".ri-path").textContent = r.path;
    const openIt = () =>
      invoke("open_document", { path: r.path }).catch((e) => toast(String(e), "error"));
    el.addEventListener("click", openIt);
    // Right-click: open, or drop the entry from the recents list.
    el.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      openContextMenu(e.clientX, e.clientY, [
        { label: "Open", fn: openIt },
        { label: "Remove from recents", fn: () => { removeRecent(r.path); renderRecents(root); } },
      ]);
    });
  });
}
