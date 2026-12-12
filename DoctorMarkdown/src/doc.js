// Document window: raw + rendered panes, live sync, formatting toolbar, save/close.
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open as dlgOpen, save as dlgSave } from "@tauri-apps/plugin-dialog";
import { ICONS, makeButton } from "./icons.js";
import { renderMarkdown, htmlToMarkdown } from "./markdown.js";
import * as F from "./format.js";
import * as W from "./wysiwyg.js";
import {
  MD_FILTERS, TOC_MIN_PX, TOC_MAX_PX, addRecent, applyTheme, enableFileDrop, initialTheme,
  initialTocVisible, initialTocWidth, initialViewMode,
  openContextMenu, saveTocVisible, saveTocWidth, saveViewMode, toast,
} from "./shared.js";

const win = getCurrentWindow();

// Build a formatting toolbar button. `rest` is either the click handler (a function)
// or an options object { cls, mono, fn }.
// Keep the editor's focus + selection when a toolbar button is pressed.
// Without this, the mousedown blurs the contenteditable before the click
// handler runs, so we can't tell which pane (or where) the caret was.
function keepCaret(btn) {
  btn.addEventListener("mousedown", (e) => e.preventDefault());
}

function makeFmtButton(label, content, rest) {
  const isFn = typeof rest === "function";
  const opts = isFn ? {} : (rest || {});
  const btn = makeButton(label, content, opts);
  const handler = isFn ? rest : (opts.fn || (() => {}));
  keepCaret(btn);
  btn.addEventListener("click", () => handler());
  return btn;
}

export async function initDoc(root, doc) {
  let filePath = doc.path || null;
  let fileName = doc.name || (filePath ? filePath.split(/[\\/]/).pop() : "Untitled.md");
  let savedContent = "";
  let currentContent = doc.content ?? "";
  let dirty = false;
  let forceClose = false;
  // True once the preview DOM has been edited since the last render/sync.
  // Clicking into the preview and away without editing must not dirty the
  // document: the markdown->HTML->markdown round-trip isn't byte-identical
  // (bullets, rules, emphasis markers get normalized), so serializing an
  // untouched DOM on blur would flip dirty with zero edits. Every path that
  // edits the DOM fires "input" (typing, paste, spellcheck suggestions,
  // undo) or syncs immediately (WYSIWYG ops, Enter/Tab handlers, checkbox
  // toggles); this flag tracks exactly those.
  let previewEdited = false;

  // ---- Load from disk if we have a path ----
  if (filePath) {
    try {
      const text = await invoke("read_file", { path: filePath });
      currentContent = text;
      savedContent = text;
      addRecent({ name: fileName, path: filePath });
    } catch (e) {
      toast(`Could not open ${fileName}: ${e}`, "error");
    }
  }

  // ---- Build UI ----
  root.innerHTML = `
    <div class="toolbar" id="toolbar"></div>
    <div class="panes mode-split" id="panes">
      <nav class="pane toc" id="toc" aria-label="Document outline">
        <div class="pane-label">Outline</div>
        <div class="toc-scroll"><ul class="toc-list" id="tocList"></ul></div>
      </nav>
      <div class="divider toc-divider" id="tocDivider"></div>
      <section class="pane raw">
        <div class="pane-label">Source</div>
        <textarea id="raw" spellcheck="false" wrap="soft"></textarea>
      </section>
      <div class="divider" id="divider"></div>
      <section class="pane rendered">
        <div class="pane-label">Preview</div>
        <div class="rendered-scroll"><div class="md" id="preview" contenteditable="true" spellcheck="true"></div></div>
      </section>
    </div>
    <div class="statusbar" id="statusbar"></div>`;

  const raw = root.querySelector("#raw");
  const preview = root.querySelector("#preview");
  const panes = root.querySelector("#panes");
  const toolbar = root.querySelector("#toolbar");
  const statusbar = root.querySelector("#statusbar");

  raw.value = currentContent;

  // ---- Theme button (shared between windows via localStorage) ----
  let theme = initialTheme();
  applyTheme(theme);
  const btnTheme = makeButton("Toggle light/dark theme", ICONS.sun);
  const syncThemeBtn = () => { btnTheme.innerHTML = theme === "dark" ? ICONS.sun : ICONS.moon; };
  syncThemeBtn();
  btnTheme.addEventListener("click", () => {
    theme = theme === "dark" ? "light" : "dark";
    applyTheme(theme);
    syncThemeBtn();
  });

  // ---- Toolbar: file label, format palette, view modes, actions ----
  const fileLabel = document.createElement("div");
  fileLabel.className = "tb-file";
  fileLabel.innerHTML = `<span class="dot"></span><span id="fname"></span>`;
  const fnameEl = fileLabel.querySelector("#fname");

  const sep = () => { const s = document.createElement("div"); s.className = "tb-sep"; return s; };

  // Formatting actions. Each has a raw-source op (caret in the Source pane) and
  // a WYSIWYG op applied to the rendered pane's DOM at the caret; `runFmt` picks
  // based on which pane owns the selection.
  const FMT_OPS = {
    bold:      { label: "Bold (Ctrl+B)", content: ICONS.bold, raw: () => F.wrapInline(raw, "**"), w: (r) => W.wrapInline(r, "STRONG", "STRONG, B") },
    italic:    { label: "Italic (Ctrl+I)", content: ICONS.italic, raw: () => F.wrapInline(raw, "*"), w: (r) => W.wrapInline(r, "EM", "EM, I") },
    strike:    { label: "Strikethrough", content: "S", cls: "strike", raw: () => F.wrapInline(raw, "~~"), w: (r) => W.wrapInline(r, "DEL", "DEL, S") },
    code:      { label: "Inline code", content: "</>", mono: true, raw: () => F.wrapInline(raw, "`"), w: (r) => W.wrapInline(r, "CODE") },
    plain:     { label: "Plain text", content: ICONS.type, raw: () => F.clearInline(raw), w: (r) => W.clearFormatting(r) },
    codeblock: { label: "Code block", content: "```", mono: true, raw: () => F.insertCodeBlock(raw), w: (r) => W.insertCodeBlock(r) },
    link:      { label: "Link (Ctrl+K)", content: ICONS.link, raw: () => F.insertLink(raw), w: (r) => W.insertLink(r) },
    image:     { label: "Image", content: ICONS.image, raw: () => F.insertImage(raw), w: (r) => W.insertImage(r) },
    quote:     { label: "Blockquote", content: ">_", mono: true, raw: () => F.toggleLinePrefix(raw, "> "), w: (r) => W.toggleBlockquote(r) },
    bullet:    { label: "Bullet list", content: ICONS.list, raw: () => F.toggleLinePrefix(raw, "- "), w: (r) => W.bulletList(r) },
    numbered:  { label: "Numbered list", content: "1.", mono: true, raw: () => F.toggleNumbered(raw), w: (r) => W.numberedList(r) },
    task:      { label: "Task list", content: ICONS.task, raw: () => F.toggleLinePrefix(raw, "- [ ] "), w: (r) => W.taskList(r) },
    hr:        { label: "Horizontal rule", content: "—", raw: () => F.insertHr(raw), w: (r) => W.insertHr(r) },
    table:     { label: "Table", content: ICONS.table, raw: () => F.insertTable(raw), w: (r) => W.insertTable(r) },
  };

  const previewFocused = () => {
    if (document.activeElement === preview) return true;
    const sel = window.getSelection();
    return !!(sel.rangeCount && preview.contains(sel.getRangeAt(0).startContainer));
  };

  // Run a formatting action in whichever pane owns the caret. In the rendered
  // pane the WYSIWYG op edits the DOM in place (no re-render — that would drop
  // the caret), then the source is re-synced from the DOM.
  // Native spellcheck runs on the rendered pane; keep it off code so snippets
  // aren't flagged. Re-applied wherever the preview DOM is (re)built, since
  // both re-renders and WYSIWYG ops create fresh <pre>/<code> elements.
  const noSpell = () => preview.querySelectorAll("pre, code").forEach((el) => el.setAttribute("spellcheck", "false"));

  function runFmt(op) {
    if (previewFocused()) {
      if (op.w(preview)) { syncPreview(); noSpell(); }
    } else {
      op.raw();
    }
    refreshFmtState();
  }

  // Buttons that mirror the caret's formatting context in the rendered pane:
  // they light up while the caret/selection sits inside matching markup.
  const fmtState = {};
  const fmtBtn = (op, stateKey) => {
    const b = makeFmtButton(op.label, op.content, {
      cls: [op.cls, stateKey && "fmt"].filter(Boolean).join(" "),
      mono: op.mono,
      fn: () => runFmt(op),
    });
    if (stateKey) fmtState[stateKey] = b;
    return b;
  };
  const fmtButtons = [
    ...["bold", "italic", "strike", "code", "codeblock"].map((k) => fmtBtn(FMT_OPS[k], k)),
    fmtBtn(FMT_OPS.plain, null),
  ];

  const headingButtons = [1, 2, 3].map((lvl) => {
    const b = makeButton(`Heading level ${lvl}`, `H${lvl}`, { cls: "fmt" });
    fmtState[`h${lvl}`] = b;
    keepCaret(b);
    b.addEventListener("click", () => runFmt({ raw: () => F.setHeading(raw, lvl), w: (r) => W.setHeading(r, lvl) }));
    return b;
  });

  const STATEFUL_BLOCKS = new Set(["quote", "bullet", "numbered", "task"]);
  const blockButtons = ["link", "image", "quote", "bullet", "numbered", "task", "hr", "table"].map(
    (k) => fmtBtn(FMT_OPS[k], STATEFUL_BLOCKS.has(k) ? k : null),
  );

  // Light up the buttons whose markup the caret sits in (render pane only —
  // the source pane has no live DOM to inspect).
  function refreshFmtState() {
    const st = previewFocused() ? W.formatState(preview) : null;
    for (const [k, b] of Object.entries(fmtState)) b.classList.toggle("active", !!(st && st[k]));
  }
  document.addEventListener("selectionchange", refreshFmtState);
  // Chromium can batch a click-driven selection change so it lands after other
  // handlers have run (or gets coalesced away) — the buttons would stay dark
  // until the next selection event. Refresh on the click itself, when the
  // caret is already placed, so the highlight is immediate.
  // Handle clicks in the rendered pane: toggle task-list checkboxes (which have
  // pointer-events: none so clicks land here) and keep formatting states current.
  preview.addEventListener("click", (e) => {
    const li = e.target.closest("li");
    if (li && li.querySelector("input[type=\"checkbox\"]")) {
      const cb = li.querySelector("input[type=\"checkbox\"]");
      cb.checked = !cb.checked;
      // Also set the attribute so preview.innerHTML round-trip reflects the state.
      if (cb.checked) cb.setAttribute("checked", "");
      else cb.removeAttribute("checked");
      // Directly sync: convert preview DOM to markdown and update raw pane.
      currentContent = htmlToMarkdown(preview);
      previewEdited = false;
      raw.value = currentContent;
      onDirtyChange();
      updateStatus();
      return;
    }
    refreshFmtState();
  });

  // View mode buttons: Raw | Split | Rendered. The mode persists across restarts.
  let viewMode = "split";
  const viewBtns = {};

  // Outline sidebar toggle: the pane only exists in Rendered view; here the
  // toggle hides/shows it. Its state persists across restarts like the view
  // mode. Clicking it outside Rendered view jumps to Rendered with the outline
  // shown, so the button always does something visible.
  let tocVisible = initialTocVisible();
  const btnToc = makeButton("Toggle outline sidebar", ICONS.outline);
  const syncToc = () => {
    panes.classList.toggle("toc-hidden", !tocVisible);
    btnToc.classList.toggle("active", tocVisible && viewMode === "rendered");
  };
  btnToc.addEventListener("click", () => {
    if (viewMode !== "rendered") {
      tocVisible = true;
      saveTocVisible(true);
      setViewMode("rendered"); // setViewMode -> syncToc applies the new state
    } else {
      tocVisible = !tocVisible;
      saveTocVisible(tocVisible);
      syncToc();
    }
  });

  const setViewMode = (mode) => {
    viewMode = mode;
    panes.className = `panes mode-${mode}`;
    for (const [m, b] of Object.entries(viewBtns)) b.classList.toggle("active", m === mode);
    syncToc();
    saveViewMode(mode);
    buildToc(); // refresh on mode switches (the pane is hidden outside Rendered)
  };
  for (const [mode, label] of [["raw", "Raw"], ["split", "Split"], ["rendered", "Rendered"]]) {
    const b = makeButton(`${label} view`, label, { cls: "view" });
    b.addEventListener("click", () => setViewMode(mode));
    viewBtns[mode] = b;
  }

  // ---- Outline pane: clickable table of contents over the rendered document.
  // Shown only in Rendered view, collapsible via the toolbar toggle
  // (styles.css); rebuilt whenever the preview DOM changes so heading edits
  // show up here immediately. Clicking an entry jumps the preview scroll to
  // that heading.
  const tocList = root.querySelector("#tocList");
  function buildToc() {
    tocList.textContent = "";
    const hs = preview.querySelectorAll("h1,h2,h3,h4,h5,h6");
    for (const el of hs) {
      const text = el.textContent.trim() || "(empty heading)";
      const li = document.createElement("li");
      li.className = `toc-h${el.tagName.charAt(1)}`;
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = text;
      b.addEventListener("click", () =>
        el.scrollIntoView({ behavior: "smooth", block: "start" })
      );
      li.appendChild(b);
      tocList.appendChild(li);
    }
    if (!hs.length) {
      const li = document.createElement("li");
      li.className = "toc-empty";
      li.textContent = "No headings";
      tocList.appendChild(li);
    }
  }

  const btnOpen = makeButton("Open file…", ICONS.folder);
  btnOpen.addEventListener("click", async () => {
    try {
      const p = await dlgOpen({ filters: MD_FILTERS, multiple: false });
      if (p) await invoke("open_document", { path: p });
    } catch (e) { toast(String(e), "error"); }
  });
  const btnNew = makeButton("New document", ICONS.plus);
  btnNew.addEventListener("click", () =>
    invoke("open_unsaved_document", { name: "Untitled.md", content: "" }).catch((e) => toast(String(e), "error"))
  );
  // Reload from disk — also reachable from the source pane's context menu.
  // Disabled for unsaved documents (no path yet), matching the menu item.
  const btnReload = makeButton("Reload from disk", ICONS.refresh);
  btnReload.disabled = !filePath;
  btnReload.addEventListener("click", () => reloadFromDisk());
  const btnSave = makeButton("Save (Ctrl+S)", ICONS.save, { cls: "primary" });
  btnSave.addEventListener("click", () => saveDoc());

  const spacer = document.createElement("div");
  spacer.className = "tb-spacer";

  // The authoring buttons (bold → table) live in one flex area so they can be
  // collapsed into a "Format" dropdown when the window is too narrow to fit
  // them inline (syncToolbarOverflow below). Buttons keep their handlers and
  // fmtState references when the area changes position.
  const fmtArea = document.createElement("div");
  fmtArea.id = "fmtArea";
  fmtArea.className = "tb-fmt-area";
  fmtArea.append(...fmtButtons, sep(), ...headingButtons, sep(), ...blockButtons);

  const btnFormat = makeButton("Show formatting tools", "Format ▾");
  btnFormat.id = "btnFormat";
  keepCaret(btnFormat); // don't steal the caret from the editor when toggling

  toolbar.append(
    fileLabel, sep(), fmtArea, btnFormat, sep(),
    viewBtns.raw, viewBtns.split, viewBtns.rendered, btnToc,
    spacer, btnOpen, btnNew, btnReload, btnSave, btnTheme
  );
  setViewMode(initialViewMode());

  // ---- Toolbar overflow: collapse the authoring area when it doesn't fit ----
  // Measured against the toolbar's live width; the spacer counts at its
  // min-width since it's what shrinks first. fmtNatural remembers the inline
  // width of the authoring area so the "expand again" check still works while
  // it is display:none.
  let fmtNatural = 0;
  function syncToolbarOverflow() {
    const collapsed = toolbar.classList.contains("collapsed");
    if (!collapsed) fmtNatural = fmtArea.offsetWidth || fmtNatural;
    const cs = getComputedStyle(toolbar);
    const gap = parseFloat(cs.columnGap) || 6;
    const pad = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
    let w = pad;
    let items = 0;
    for (const el of toolbar.children) {
      if (el === btnFormat) continue; // hidden while expanded
      if (el === fmtArea) { w += fmtNatural; items++; continue; }
      w += el.classList.contains("tb-spacer") ? 8 : el.offsetWidth;
      items++;
    }
    w += gap * Math.max(0, items - 1);
    const avail = toolbar.clientWidth;
    // One threshold for both directions: collapse when the inline layout
    // overflows, expand when it fits again. No flapping — the collapsed
    // layout is strictly narrower than the expanded one.
    if (!collapsed && w > avail) { toolbar.classList.add("collapsed"); closeFmtPanel(); }
    else if (collapsed && w <= avail) toolbar.classList.remove("collapsed");
  }

  // The dropdown itself is the same element, repositioned as a fixed panel
  // (styles.css). Opened under the toolbar, closed like the context menu.
  const fmtCloseOnKey = (e) => { if (e.key === "Escape") closeFmtPanel(); };
  const fmtCloseOnAway = (e) => {
    if (!fmtArea.contains(e.target) && !btnFormat.contains(e.target)) closeFmtPanel();
  };
  const fmtCloseOnResize = () => closeFmtPanel();

  function openFmtPanel() {
    if (toolbar.classList.contains("fmt-open")) return;
    toolbar.classList.add("fmt-open");
    fmtArea.style.top = `${toolbar.getBoundingClientRect().bottom + 4}px`;
    fmtArea.style.left = "12px";
    window.addEventListener("keydown", fmtCloseOnKey, true);
    document.addEventListener("pointerdown", fmtCloseOnAway, true);
    window.addEventListener("resize", fmtCloseOnResize);
  }

  function closeFmtPanel() {
    if (!toolbar.classList.contains("fmt-open")) return;
    toolbar.classList.remove("fmt-open");
    window.removeEventListener("keydown", fmtCloseOnKey, true);
    document.removeEventListener("pointerdown", fmtCloseOnAway, true);
    window.removeEventListener("resize", fmtCloseOnResize);
  }

  btnFormat.addEventListener("click", () => {
    if (toolbar.classList.contains("fmt-open")) closeFmtPanel();
    else openFmtPanel();
  });
  // Picking a button acts like a menu item: run it, then close the panel.
  fmtArea.addEventListener("click", (e) => {
    if (e.target.closest("button")) closeFmtPanel();
  });

  new ResizeObserver(syncToolbarOverflow).observe(toolbar);
  syncToolbarOverflow();

  // ---- Live sync: raw -> preview (debounced), preview -> raw (turndown) ----
  let renderTimer = null;
  const scheduleRender = () => {
    clearTimeout(renderTimer);
    renderTimer = setTimeout(renderPreview, 120);
  };
  function renderPreview() {
    if (preview.contains(document.activeElement)) return; // don't clobber the caret
    const cont = preview.parentElement;
    const pct = cont.scrollHeight > cont.clientHeight
      ? cont.scrollTop / (cont.scrollHeight - cont.clientHeight)
      : 0;
    preview.innerHTML = renderMarkdown(currentContent);
    noSpell();
    previewEdited = false; // the DOM is canonical for currentContent again
    cont.scrollTop = pct * (cont.scrollHeight - cont.clientHeight);
    buildToc();
  }

  let downTimer = null;
  raw.addEventListener("input", () => {
    currentContent = raw.value;
    onDirtyChange();
    updateStatus();
    scheduleRender();
  });
  preview.addEventListener("input", () => {
    previewEdited = true; // set synchronously: a blur may arrive before the debounce fires
    clearTimeout(downTimer);
    downTimer = setTimeout(() => {
      currentContent = htmlToMarkdown(preview);
      previewEdited = false;
      if (document.activeElement !== raw) raw.value = currentContent;
      onDirtyChange();
      updateStatus();
      buildToc(); // heading edits in the preview show up in the outline
    }, 200);
  });
  // Chromium inserts typed characters into the PRECEDING element when the caret
  // sits in a gap between two adjacent same-styled inlines — exactly where
  // W.exitInline leaves it after a toggle-off press. Route such inserts through
  // the gap so typed text stays unformatted. (Manual DOM edits don't fire
  // "input", so dispatch one to keep the source pane in sync.)
  preview.addEventListener("beforeinput", (e) => {
    if (e.inputType === "insertText" && e.data && W.atExitGap(preview)) {
      e.preventDefault();
      W.typeAtExitGap(e.data);
      preview.dispatchEvent(new InputEvent("input", { inputType: "insertText", data: e.data }));
    }
  });
  // Flush preview DOM -> markdown source without re-rendering the preview
  // (re-rendering would drop the caret). Used after WYSIWYG toolbar edits.
  function syncPreview() {
    clearTimeout(downTimer);
    currentContent = htmlToMarkdown(preview);
    previewEdited = false;
    if (document.activeElement !== raw) raw.value = currentContent;
    onDirtyChange();
    updateStatus();
    buildToc();
  }
  // Flush any pending preview->source conversion, then re-render (normalizes
  // HTML). The sync only runs when the DOM was actually edited: serializing an
  // untouched DOM would apply turndown's normalizations (* bullet -> "-   item",
  // --- -> "* * *") and dirty the document with zero edits.
  preview.addEventListener("blur", () => {
    if (previewEdited) syncPreview();
    renderPreview();
  });

  // ---- Status bar ----
  function updateStatus() {
    const upto = raw.value.slice(0, raw.selectionStart ?? raw.value.length);
    const lines = upto.split("\n");
    const ln = lines.length;
    const col = lines[lines.length - 1].length + 1;
    const words = currentContent.trim() ? currentContent.trim().split(/\s+/).length : 0;
    statusbar.innerHTML = `
      <span class="sb-path" id="sbpath"></span>
      <span class="grow"></span>
      <span>${ln}:${col}</span>
      <span>${words} words</span>
      <span>${currentContent.length} chars</span>
      <span class="save-state ${dirty ? "dirty" : "ok"}">${dirty ? "Unsaved" : "Saved"}</span>`;
    statusbar.querySelector("#sbpath").textContent = filePath || `${fileName} (unsaved)`;
  }

  function setTitle() {
    const t = `${dirty ? "● " : ""}${fileName}`;
    document.title = t;
    win.setTitle(t).catch(() => {});
  }

  function onDirtyChange() {
    dirty = currentContent !== savedContent;
    fileLabel.classList.toggle("dirty", dirty);
    updateStatus();
    setTitle();
  }

  // ---- Save ----
  async function saveDoc(asNew = false) {
    if (!filePath || asNew) {
      const p = await dlgSave({
        defaultPath: fileName,
        filters: MD_FILTERS,
      });
      if (!p) return;
      filePath = p;
      fileName = p.split(/[\\/]/).pop();
      btnReload.disabled = false; // the document now has a path; reload is reachable
    }
    try {
      await invoke("write_file", { path: filePath, content: currentContent });
      savedContent = currentContent;
      addRecent({ name: fileName, path: filePath });
      onDirtyChange();
      toast(`Saved ${fileName}`);
    } catch (e) {
      toast(`Save failed: ${e}`, "error");
    }
  }

  // ---- Context menu (right-click in the source pane): reload / save as / copy / paste ----
  // The menu mechanics live in shared.js (openContextMenu); the rendered pane
  // passes right-clicks to the native menu so the spellchecker's suggestions
  // stay reachable.
  // Replace the buffer with whatever is on disk right now, discarding local
  // changes. The menu item is disabled for unsaved documents (no path yet).
  async function reloadFromDisk() {
    if (!filePath) return;
    try {
      const text = await invoke("read_file", { path: filePath });
      currentContent = text;
      savedContent = text;
      raw.focus(); // renderPreview skips while the preview owns the caret
      raw.value = text;
      renderPreview();
      onDirtyChange();
      raw.setSelectionRange(0, 0);
      raw.scrollTop = 0;
      toast(`Reloaded ${fileName}`);
    } catch (e) {
      toast(`Could not reload ${fileName}: ${e}`, "error");
    }
  }

  async function ctxPaste() {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      toast("Clipboard is not available", "error");
      return;
    }
    if (!text) return;
    raw.focus();
    raw.setRangeText(text, raw.selectionStart, raw.selectionEnd, "end");
    currentContent = raw.value;
    onDirtyChange();
    updateStatus();
    scheduleRender();
  }

  function ctxSelectAll() {
    raw.focus();
    raw.select();
  }

  function openCtxMenu(x, y) {
    openContextMenu(x, y, [
      { label: "Reload from disk", fn: reloadFromDisk, disabled: !filePath },
      { label: "Save As…", fn: () => saveDoc(true) },
      { label: "Copy", fn: () => document.execCommand("copy") },
      { label: "Paste", fn: ctxPaste },
      { label: "Select all", fn: ctxSelectAll },
    ]);
  }

  root.addEventListener("contextmenu", (e) => {
    // Right-clicks in the rendered pane go to the native menu: it's the only
    // way to reach the spellchecker's correction suggestions (there is no JS
    // API for them), and it still offers undo/cut/copy/paste/select all.
    // Reload from disk lives in the toolbar for that pane. The custom menu
    // serves the source pane, which has spellcheck off anyway.
    if (preview.contains(e.target)) return;
    e.preventDefault();
    openCtxMenu(e.clientX, e.clientY);
  });

  // ---- Keyboard shortcuts ----
  raw.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && e.key.toLowerCase() === "b") { e.preventDefault(); F.wrapInline(raw, "**"); }
    else if (mod && !e.shiftKey && e.key.toLowerCase() === "i") { e.preventDefault(); F.wrapInline(raw, "*"); }
    else if (mod && e.key.toLowerCase() === "k") { e.preventDefault(); F.insertLink(raw); }
    else if (e.key === "Tab") {
      e.preventDefault();
      raw.setRangeText("  ", raw.selectionStart, raw.selectionEnd, "end");
      currentContent = raw.value; onDirtyChange(); updateStatus(); scheduleRender();
    }
  });
  // Same shortcuts while editing the rendered pane — applied WYSIWYG at the caret.
  preview.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (e.key === "Enter" && !mod && !e.shiftKey) {
      // Enter in a list item keeps the list going with a fresh item — task
      // items carry a checkbox; an empty item leaves the list. Consumed here so
      // Chromium's default splitting can't drop the checkbox.
      if (W.enterInListItem(preview)) {
        e.preventDefault();
        syncPreview();
        refreshFmtState();
      }
      return;
    }
    if (e.key === "Tab" && !mod) {
      // In a table, Tab jumps between cells (Shift+Tab back, Tab on the last
      // cell appends a row). Always consumed: an unconsumed Tab moves focus
      // out of the pane, and the blur sync would mangle a half-edited table.
      if (W.tabInTable(preview, e.shiftKey)) {
        e.preventDefault();
        return;
      }
      // Indent/outdent list items and blockquotes at the caret. The ops return
      // true whenever the caret sits in one of those structures, so the key is
      // consumed there even when nothing moves (first item / zero indent).
      const ok = (e.shiftKey ? W.outdentList(preview) : W.indentList(preview)) ||
                 (e.shiftKey ? W.outdentQuote(preview) : W.indentQuote(preview));
      if (ok) { e.preventDefault(); syncPreview(); refreshFmtState(); }
      return;
    }
    if (!mod || e.shiftKey) return;
    const k = e.key.toLowerCase();
    if (k === "b") { e.preventDefault(); runFmt(FMT_OPS.bold); }
    else if (k === "i") { e.preventDefault(); runFmt(FMT_OPS.italic); }
    else if (k === "k") { e.preventDefault(); runFmt(FMT_OPS.link); }
  });
  window.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      saveDoc(e.shiftKey); // Ctrl+Shift+S is Save As…
    }
  });

  // ---- Unsaved-changes guard on close ----
  // Tauri v2 passes a CloseRequestedEvent instance directly to the handler;
  // call preventDefault() on it (before returning) to keep the window open.
  await win.onCloseRequested((event) => {
    if (!dirty || forceClose) return;
    event.preventDefault();
    showCloseModal();
  });

  function showCloseModal() {
    const backdrop = document.createElement("div");
    backdrop.className = "modal-backdrop";
    backdrop.innerHTML = `
      <div class="modal">
        <h3>Unsaved changes</h3>
        <p><strong>${fileName}</strong> has changes that haven't been saved. Save before closing?</p>
        <div class="modal-actions">
          <button class="btn" data-act="cancel">Cancel</button>
          <button class="btn" data-act="discard">Don't Save</button>
          <button class="btn primary" data-act="save">Save</button>
        </div>
      </div>`;
    document.body.appendChild(backdrop);
    const act = (a) => {
      backdrop.remove();
      if (a === "cancel") return;
      if (a === "discard") { forceClose = true; win.close().catch(() => {}); }
      else saveDoc(false).then(() => { forceClose = true; win.close().catch(() => {}); });
    };
    backdrop.querySelectorAll("button").forEach((b) => b.addEventListener("click", () => act(b.dataset.act)));
  }

  // Safety net for non-Tauri close paths.
  window.addEventListener("beforeunload", (e) => {
    if (dirty && !forceClose) { e.preventDefault(); e.returnValue = ""; }
  });

  // ---- Drag & drop opens files in new windows ----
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

  // ---- Draggable divider between panes ----
  const divider = root.querySelector("#divider");
  const rawPane = root.querySelector(".pane.raw");
  const renderedPane = root.querySelector(".pane.rendered");
  divider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    divider.classList.add("dragging");
    divider.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const rect = panes.getBoundingClientRect();
      let pct = ((ev.clientX - rect.left) / rect.width) * 100;
      pct = Math.min(85, Math.max(15, pct));
      rawPane.style.flex = `${pct} 1 0`;
      renderedPane.style.flex = `${100 - pct} 1 0`;
    };
    const up = () => {
      divider.classList.remove("dragging");
      divider.removeEventListener("pointermove", move);
      divider.removeEventListener("pointerup", up);
    };
    divider.addEventListener("pointermove", move);
    divider.addEventListener("pointerup", up);
  });

  // ---- Resizable outline pane (drag its right-edge handle) ----
  const tocPane = root.querySelector("#toc");
  const tocDivider = root.querySelector("#tocDivider");
  let tocWidth = initialTocWidth();
  tocPane.style.flex = `0 0 ${tocWidth}px`;
  tocDivider.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    tocDivider.classList.add("dragging");
    tocDivider.setPointerCapture(e.pointerId);
    const move = (ev) => {
      const rect = panes.getBoundingClientRect();
      tocWidth = Math.min(
        Math.min(TOC_MAX_PX, rect.width * 0.5),
        Math.max(TOC_MIN_PX, ev.clientX - rect.left)
      );
      tocPane.style.flex = `0 0 ${tocWidth}px`;
    };
    const up = () => {
      tocDivider.classList.remove("dragging");
      tocDivider.removeEventListener("pointermove", move);
      tocDivider.removeEventListener("pointerup", up);
      saveTocWidth(tocWidth);
    };
    tocDivider.addEventListener("pointermove", move);
    tocDivider.addEventListener("pointerup", up);
  });

  // ---- Synced scrolling between panes (split mode) ----
  const renderedScroll = root.querySelector(".rendered-scroll");
  let scrollSyncSource = "none"; // which pane is driving the scroll this frame
  // Keep both panes locked to the same scroll percentage. Uses requestAnimationFrame
  // to avoid the synchronous scroll-event feedback loop that causes flickering.
  const syncScrollPositions = () => {
    if (viewMode !== "split") return;
    const rawPct = raw.scrollHeight > raw.clientHeight
      ? raw.scrollTop / (raw.scrollHeight - raw.clientHeight) : 0;
    const rendPct = renderedScroll.scrollHeight > renderedScroll.clientHeight
      ? renderedScroll.scrollTop / (renderedScroll.scrollHeight - renderedScroll.clientHeight) : 0;
    // If they differ, lock both to whichever changed (the "leading" pane).
    if (Math.abs(rawPct - rendPct) > 0.001) {
      const target = scrollSyncSource === "rendered" ? rendPct : rawPct;
      raw.scrollTop = target * (raw.scrollHeight - raw.clientHeight);
      renderedScroll.scrollTop = target * (renderedScroll.scrollHeight - renderedScroll.clientHeight);
    }
    scrollSyncSource = "none";
  };
  const rafSync = () => {
    requestAnimationFrame(syncScrollPositions);
  };
  raw.addEventListener("scroll", () => { scrollSyncSource = "raw"; rafSync(); }, { passive: true });
  renderedScroll.addEventListener("scroll", () => { scrollSyncSource = "rendered"; rafSync(); }, { passive: true });

  // ---- Click in empty rendered space: caret goes to the end of the content ----
  // #preview is only as tall as its content, so clicks below the last line (or
  // in the side gutters of a wide pane) land on .rendered-scroll, not on the
  // contenteditable. Nothing would hold the caret there and typed input went
  // nowhere. Treat such a click as "append at the end": focus the preview and
  // collapse the selection to the end of its content. Clicks that land inside
  // #preview (text, checkboxes) keep the browser's native caret behavior;
  // right-clicks (the spellcheck menu) are left alone.
  renderedScroll.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || preview.contains(e.target)) return;
    e.preventDefault(); // keep the mousedown default from stealing focus/caret
    preview.focus();
    const r = document.createRange();
    r.selectNodeContents(preview);
    r.collapse(false);
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
  });

  // ---- Initial paint ----
  renderPreview();
  onDirtyChange();
  // Always start a freshly opened document scrolled to the top. Reset both panes
  // after focusing so caret-into-view or scroll-restoration can't nudge us down.
  raw.focus();
  raw.setSelectionRange(0, 0);
  const scrollToTop = () => {
    raw.scrollTop = 0; raw.scrollLeft = 0;
    renderedScroll.scrollTop = 0; renderedScroll.scrollLeft = 0;
  };
  scrollToTop();
  requestAnimationFrame(scrollToTop);
}
