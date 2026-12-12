# Changelog

All notable changes to DoctorMarkdown are documented in this file.

## [0.3.1] - 2026-12-12

### Fixed

- **New document windows open in the foreground**: when DoctorMarkdown was
  in the background (e.g. re-launching the app from a bare double-click, or
  opening a `.md` file while another app has focus), Windows' foreground lock
  rejected the activation and the new window landed behind whatever had
  focus. New document windows now explicitly take foreground and keyboard
  focus; the behaviour is unchanged when the app already has focus.

## [0.3.0] - 2026-12-09

### Added

- **Resizable outline sidebar**: drag the handle on the outline's right edge
  to give long, deeply indented headings more room (150 px min, up to half
  the window). The chosen width persists across restarts.

### Fixed

- **Clicking in the preview no longer dirties the document**: the blur
  handler used to serialize the untouched preview DOM back to markdown on
  every focus change, and the markdown→HTML→markdown round-trip normalizes
  text (`* bullet` → `-   item`, `---` → `* * *`, …), so clicking into the
  preview and away (e.g. onto the toolbar) flipped the file to *Unsaved*
  with zero edits. The source pane now stays untouched until something is
  actually edited.
- **Launching DoctorMarkdown again opens a new blank document**: double-clicking
  the program while it is already running used to do nothing; it now opens a
  fresh *Untitled.md* window, like the toolbar's *New document* button.
  Double-clicking a `.md` file still opens that file instead.

## [0.2.0] - 2026-12-09

### Added

- **List authoring**: pressing Enter inside a list item keeps the list going —
  task items get a fresh checkbox, and an empty item leaves the list into a
  plain paragraph.
- **Outline sidebar** (Rendered view): a clickable table of contents that
  tracks heading edits and jumps the preview to the heading on click. Toggle
  it from the toolbar; its visibility persists across restarts.
- **Context menu** in the source pane: *Reload from disk*, *Save As…*,
  *Copy*, *Paste*, *Select all*.
- **Save As…** via the context menu or Ctrl+Shift+S. Once a path is assigned,
  the toolbar's *Reload from disk* button becomes enabled.
- **Toolbar Reload-from-disk button** (disabled while the document has no file
  path) so reload stays reachable while working in the rendered pane.
- **Recent files menu** on the home window: right-click a recent entry to open
  it or remove it from the list.

### Fixed

- **Spellcheck suggestions are reachable again**: right-clicking in the
  rendered pane now passes through to the native context menu, which is where
  Chromium/WebView2 offers the spellchecker's corrections. The source pane
  keeps the custom menu.
- **Tables survive Tab**: Tab inside a table in the rendered pane moves between
  cells (and appends a fresh row on the last cell) instead of destroying the
  table; Shift+Tab walks back.
- **Authoring toolbar no longer clips at narrow widths**: the formatting
  buttons (Bold → Table) collapse behind a *Format ▾* button that opens them
  as a dropdown; widening the window restores the inline layout.