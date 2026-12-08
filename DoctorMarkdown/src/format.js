// Formatting palette operations. All operate on the raw-text textarea's selection,
// then report back so the caller can re-sync the rendered pane.

function setSelection(el, start, end) {
  el.focus();
  el.setSelectionRange(start, end);
}

// Wrap the current selection (or a placeholder) in inline markers.
export function wrapInline(raw, before, after = before, placeholder = "text") {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const sel = raw.value.slice(s, e) || placeholder;
  raw.setRangeText(before + sel + after, s, e);
  setSelection(raw, s + before.length, s + before.length + sel.length);
}

// Toggle a prefix on every line in the selection. If all lines already have it, remove it.
export function toggleLinePrefix(raw, prefix) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const v = raw.value;
  const lineStart = v.lastIndexOf("\n", s - 1) + 1;
  let lineEnd = v.indexOf("\n", e);
  if (lineEnd === -1) lineEnd = v.length;
  const lines = v.slice(lineStart, lineEnd).split("\n");
  const allHave = lines.every((l) => l.startsWith(prefix));
  const next = lines.map((l) => (allHave ? l.slice(prefix.length) : prefix + l)).join("\n");
  raw.setRangeText(next, lineStart, lineEnd);
  // When adding the prefix, select from just after it so typed text replaces
  // the line's content, not the markup.
  setSelection(raw, lineStart + (allHave ? 0 : prefix.length), lineStart + next.length);
}

// Set a heading level on the selected lines (replaces any existing #...#). Toggle off if same.
export function setHeading(raw, level) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const v = raw.value;
  const lineStart = v.lastIndexOf("\n", s - 1) + 1;
  let lineEnd = v.indexOf("\n", e);
  if (lineEnd === -1) lineEnd = v.length;
  const target = "#".repeat(level) + " ";
  const lines = v.slice(lineStart, lineEnd).split("\n");
  const allSame = lines.every((l) => l.startsWith(target));
  const next = lines.map((l) => {
    const stripped = l.replace(/^#{1,6}\s+/, "");
    return allSame ? stripped : target + stripped;
  }).join("\n");
  raw.setRangeText(next, lineStart, lineEnd);
  // When applying the heading, select from just after "#... " so typed text
  // replaces the line's content, not the markup.
  setSelection(raw, lineStart + (allSame ? 0 : target.length), lineStart + next.length);
}

// Strip inline markdown markup from the selection: links/images keep their
// text, emphasis/code markers are removed. Block-level prefixes (#, -, >) are
// left alone — the dedicated toggles handle those.
export function clearInline(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  let sel = raw.value.slice(s, e);
  sel = sel
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // [text](url), ![alt](url) -> text
    .replace(/(`+)([^`]+)\1/g, "$2") // `code`
    .replace(/(\*\*|__|~~)([^*_~\n]+?)\1/g, "$2"); // **bold**, __bold__, ~~strike~~
  sel = sel
    .replace(/\*([^*\n]+)\*/g, "$1") // *italic*
    .replace(/(^|[^\w])_([^_\n]+)_(?=[^\w]|$)/g, "$1$2"); // _italic_ (spare snake_case)
  raw.setRangeText(sel, s, e);
  setSelection(raw, s, s + sel.length);
}

// Insert a link: [selection](url) — URL part left selected for immediate typing.
export function insertLink(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const sel = raw.value.slice(s, e) || "link text";
  raw.setRangeText(`[${sel}](https://)`, s, e);
  const urlStart = s + sel.length + 3;
  setSelection(raw, urlStart, urlStart + 8); // select "https://"
}

// Insert an image: ![alt](url).
export function insertImage(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const sel = raw.value.slice(s, e) || "alt text";
  raw.setRangeText(`![${sel}](https://)`, s, e);
  const urlStart = s + sel.length + 4;
  setSelection(raw, urlStart, urlStart + 8);
}

// Wrap the selection in a fenced code block.
export function insertCodeBlock(raw, lang = "") {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const sel = raw.value.slice(s, e) || "code";
  const block = `\n\`\`\`${lang}\n${sel}\n\`\`\`\n`;
  raw.setRangeText(block, s, e);
  setSelection(raw, s + 4 + lang.length + 1, s + 4 + lang.length + 1 + sel.length);
}

// Insert a horizontal rule on its own line.
export function insertHr(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  raw.setRangeText("\n\n---\n\n", s, e);
  setSelection(raw, s + 7, s + 7);
}

// Insert a small table template.
export function insertTable(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const tpl = [
    "",
    "| Column 1 | Column 2 | Column 3 |",
    "| -------- | -------- | -------- |",
    "| Cell     | Cell     | Cell     |",
    "",
  ].join("\n");
  raw.setRangeText(tpl, s, e);
  setSelection(raw, s + 2, s + 2 + "Column 1".length);
}

// Numbered list: prefix lines with 1. 2. 3. … (toggle off if already sequential).
export function toggleNumbered(raw) {
  const s = raw.selectionStart;
  const e = raw.selectionEnd;
  const v = raw.value;
  const lineStart = v.lastIndexOf("\n", s - 1) + 1;
  let lineEnd = v.indexOf("\n", e);
  if (lineEnd === -1) lineEnd = v.length;
  const lines = v.slice(lineStart, lineEnd).split("\n");
  const allNum = lines.every((l, i) => l.startsWith(`${i + 1}. `));
  const next = lines.map((l, i) => (allNum ? l.replace(/^\d+\.\s+/, "") : `${i + 1}. ${l.replace(/^\d+\.\s+/, "")}`)).join("\n");
  raw.setRangeText(next, lineStart, lineEnd);
  // When numbering, select from just after the first "1. " so typed text
  // replaces the line's content, not the markup.
  setSelection(raw, lineStart + (allNum ? 0 : "1. ".length), lineStart + next.length);
}
