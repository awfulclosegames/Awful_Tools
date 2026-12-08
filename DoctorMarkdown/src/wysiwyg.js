// WYSIWYG formatting operations for the rendered (contenteditable) pane.
// Each function edits the preview DOM at the current caret/selection, then the
// caller re-syncs the markdown source from the DOM via htmlToMarkdown — so the
// elements produced here must be ones turndown knows how to serialize back
// (<strong>, <em>, <del>, <code>, <pre><code>, <blockquote>, <ul>/<ol><li>,
// <input type="checkbox">, <hr>, <table>, <a>, <img>).

const BLOCK_TAGS = new Set([
  "P", "DIV", "H1", "H2", "H3", "H4", "H5", "H6",
  "UL", "OL", "LI", "PRE", "BLOCKQUOTE", "TABLE", "HR",
]);

// The current selection range if it lives inside `root`, else null.
function getRange(root) {
  const sel = window.getSelection();
  if (!sel.rangeCount) return null;
  const r = sel.getRangeAt(0);
  return root.contains(r.startContainer) || root.contains(r.endContainer) ? r : null;
}

function setSelection(range) {
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
}

// Select everything inside `node`.
function selectContents(node) {
  const r = document.createRange();
  r.selectNodeContents(node);
  setSelection(r);
}

// A collapsed caret at the start of `li`'s content, just past any leading task
// checkbox. Used when the saved caret can't be restored after building a list:
// typing here lands in the item text instead of overwriting the checkbox (which
// a plain selectContents() would include).
function caretStartOfItem(li) {
  let i = 0;
  while (
    i < li.childNodes.length &&
    li.childNodes[i].nodeType === Node.ELEMENT_NODE &&
    li.childNodes[i].matches("input[type=checkbox]")
  )
    i++;
  const r = document.createRange();
  const first = li.childNodes[i];
  if (first && first.nodeType === Node.TEXT_NODE) r.setStart(first, 0);
  else r.setStart(li, i);
  r.collapse(true);
  setSelection(r);
}

// Save a collapsed caret so it can be restored after DOM restructuring. Our
// ops only move/retag elements and never split text nodes, so the same
// (node, offset) is still valid afterwards — the cursor stays put while the
// markup changes around it.
function saveCaret(range) {
  return range.collapsed ? { node: range.startContainer, offset: range.startOffset } : null;
}

function restoreCaret(saved, fallbackSelect) {
  if (saved && saved.node.isConnected) {
    const r = document.createRange();
    r.setStart(saved.node, saved.offset);
    r.collapse(true);
    setSelection(r);
    return;
  }
  fallbackSelect?.();
}

// Innermost block-level ancestor of a node (the node itself if it is one).
function blockOf(node, root) {
  let n = node.nodeType === Node.ELEMENT_NODE ? node : node.parentElement;
  while (n && n !== root && !BLOCK_TAGS.has(n.tagName)) n = n.parentElement;
  return n || root;
}

// Climb from a block up to the one that is a direct child of `root`.
function topLevelBlock(node, root) {
  let n = node;
  while (n && n !== root && n.parentElement !== root) n = n.parentElement;
  return n === root ? null : n;
}

// Sibling blocks from the one containing the range start to the one containing
// the end (inclusive). Best effort: if they sit at different nesting levels,
// just return the first.
function blocksInRange(range, root) {
  const a = blockOf(range.startContainer, root);
  const b = blockOf(range.endContainer, root);
  if (a === root || a !== b && a.parentElement !== b.parentElement) return [a];
  const out = [];
  for (let n = a; n; n = n.nextElementSibling) {
    out.push(n);
    if (n === b) break;
  }
  return out;
}

// Replace `el` with a new element of the same children.
function retype(el, tagName) {
  const next = document.createElement(tagName);
  while (el.firstChild) next.appendChild(el.firstChild);
  el.replaceWith(next);
  return next;
}

// ---- Inline formatting ----------------------------------------------------

// Split `el` at point (node, offset): content from the point on moves into a
// fresh sibling clone of el, which is returned; `el` keeps the earlier
// content. `node` must be el or inside it — when node === el, offset is a
// child index.
function splitAt(el, node, offset) {
  if (el === node) {
    const after = document.createElement(el.tagName);
    while (el.childNodes.length > offset) after.appendChild(el.childNodes[offset]);
    el.after(after);
    return after;
  }
  if (node.nodeType === Node.TEXT_NODE) {
    const afterText = node.splitText(offset);
    return splitAt(el, node.parentElement, [...node.parentElement.childNodes].indexOf(afterText));
  }
  let i = 0;
  for (; i < el.childNodes.length; i++) {
    const c = el.childNodes[i];
    if (c === node || (c.nodeType === Node.ELEMENT_NODE && c.contains(node))) break;
  }
  if (i >= el.childNodes.length) return null;
  const afterChild = splitAt(el.childNodes[i], node, offset);
  const afterEl = document.createElement(el.tagName);
  while (el.childNodes.length > i + 1) afterEl.appendChild(el.childNodes[i + 1]);
  afterEl.appendChild(afterChild);
  el.after(afterEl);
  return afterEl;
}

// Collapsed caret inside markup matching `match`: split every matching
// ancestor at the caret so it lands in a gap with no matching ancestor. The
// existing text keeps its formatting; whatever is typed next doesn't have it.
function exitInline(root, match) {
  const range = getRange(root);
  if (!range || !range.collapsed) return false;
  let n = range.startContainer.nodeType === Node.TEXT_NODE ? range.startContainer.parentElement : range.startContainer;
  const chain = [];
  for (; n && n !== root; n = n.parentElement) if (n.matches(match)) chain.push(n);
  if (!chain.length) return false;

  // Live boundary point, updated as we split from the innermost element out.
  const br = document.createRange();
  br.setStart(range.startContainer, range.startOffset);
  br.collapse(true);
  for (const el of chain) {
    const afterEl = splitAt(el, br.startContainer, br.startOffset);
    if (!afterEl) break;
    br.setStartBefore(afterEl);
    br.collapse(true);
  }
  setSelection(br);
  // Chromium inserts typed characters into the PRECEDING element when the
  // caret sits between two adjacent same-styled inlines, so record the gap:
  // doc.js routes insertText events through typeAtExitGap while the caret
  // stays exactly here. Any other edit moves the selection and invalidates it.
  if (br.startContainer.nodeType === Node.ELEMENT_NODE) {
    exitGap = { parent: br.startContainer, index: br.startOffset };
  }
  return true;
}

let exitGap = null; // { parent, index } — caret before childNodes[index] of parent

// Is the caret still sitting in the gap left by exitInline?
export function atExitGap(root) {
  if (!exitGap || !exitGap.parent.isConnected) return false;
  const r = getRange(root);
  return !!(r && r.collapsed && r.startContainer === exitGap.parent && r.startOffset === exitGap.index);
}

// Insert `text` as a plain (unformatted) text node at the recorded gap and
// leave the caret just after it, so subsequent typing stays unformatted.
export function typeAtExitGap(text) {
  if (!exitGap || !exitGap.parent.isConnected) return false;
  const ref = exitGap.parent.childNodes[exitGap.index] || null;
  const t = exitGap.parent.insertBefore(document.createTextNode(text), ref);
  const r = document.createRange();
  r.setStartAfter(t);
  r.collapse(true);
  setSelection(r);
  exitGap = null;
  return true;
}

// Non-collapsed selection inside markup matching `match`: strip that markup
// from the selected span. extractContents splits boundary elements for us;
// anything fully inside the fragment is unwrapped in place, and any boundary
// element the split leaves empty is removed.
function unwrapInline(root, match) {
  const range = getRange(root);
  if (!range || range.collapsed) return false;
  // Boundary elements that extractContents' split may leave behind — capture
  // them BEFORE extracting, once they're detached from the live tree's point
  // of view but still connected.
  const boundaryEl = (c) => {
    let n = c.nodeType === Node.TEXT_NODE ? c.parentElement : c;
    return n && n !== root ? n.closest(match) : null;
  };
  const remnants = [...new Set([boundaryEl(range.startContainer), boundaryEl(range.endContainer)])].filter(Boolean);
  const frag = range.extractContents();
  for (const el of [...frag.querySelectorAll(match)]) {
    while (el.firstChild) el.parentNode.insertBefore(el.firstChild, el);
    el.remove();
  }
  const first = frag.firstChild, last = frag.lastChild;
  range.insertNode(frag);
  // Drop boundary elements the split left with nothing in them.
  for (const el of remnants) {
    if (!el.isConnected || el.contains(first)) continue;
    const empty = [...el.childNodes].every((c) => c.nodeType === Node.TEXT_NODE && c.data === "");
    if (empty) el.remove();
  }
  const r = document.createRange();
  r.setStartBefore(first);
  r.setEndAfter(last);
  setSelection(r);
  return true;
}

// Wrap the selection in an inline element (<strong>, <em>, <del>, <code>) —
// or toggle it off when the caret/selection already sits inside one.
// Collapsed caret outside the markup: insert a placeholder element with its
// text selected, so whatever the user types next replaces it — formatted.
// (An empty element doesn't work: Chromium inserts typed text *outside* an
// empty inline at a block edge.) Selections spanning whole paragraphs get each
// paragraph's contents wrapped individually, keeping valid nesting.
export function wrapInline(root, tag, match = tag) {
  const range = getRange(root);
  if (!range) return false;

  // The element an endpoint sits in (its parent for text nodes), or null at
  // the root / outside it.
  const at = (c) => {
    let n = c.nodeType === Node.TEXT_NODE ? c.parentElement : c;
    return n && n !== root ? n : null;
  };
  const inside = (el) => !!(el && el.closest(match));
  const a = at(range.startContainer), b = at(range.endContainer);

  if (range.collapsed) {
    // Already formatted: exit the markup instead of nesting another layer.
    if (inside(a)) return exitInline(root, match);
    const el = document.createElement(tag);
    el.textContent = "text";
    range.insertNode(el);
    selectContents(el);
    return true;
  }

  // Selection touches the markup (either end inside): strip it from the
  // selected span. "Either" rather than "both" so a word selection that
  // bleeds into adjacent whitespace outside the element still toggles off
  // instead of nesting a fresh layer around it.
  if (inside(a) || inside(b)) return unwrapInline(root, match);

  const frag = range.extractContents();
  const newFrag = document.createDocumentFragment();
  let pending = null; // inline leftovers between blocks, wrapped together
  for (const child of [...frag.childNodes]) {
    if (child.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(child.tagName)) {
      if (pending) {
        const w = document.createElement(tag);
        w.appendChild(pending);
        newFrag.appendChild(w);
        pending = null;
      }
      const w = document.createElement(tag);
      while (child.firstChild) w.appendChild(child.firstChild);
      child.appendChild(w);
      newFrag.appendChild(child);
    } else {
      (pending ??= document.createDocumentFragment()).appendChild(child);
    }
  }
  if (pending && pending.childNodes.length) {
    const w = document.createElement(tag);
    w.appendChild(pending);
    newFrag.appendChild(w);
  }

  // Capture the ends before inserting: a DocumentFragment's children are
  // moved into the document and the fragment itself is left empty.
  const first = newFrag.firstChild;
  const last = newFrag.lastChild;
  range.insertNode(newFrag);
  const r = document.createRange();
  r.setStartBefore(first);
  r.setEndAfter(last);
  setSelection(r);
  return true;
}

// Strip inline markup (bold/italic/strike/code/link) from a non-collapsed
// selection, leaving plain text. Runs the usual unwrap pass once per kind;
// each pass re-reads the selection the previous one left behind, so they
// compose. <code> inside a code block is the pre's own structure, not inline
// markup — leave it alone there.
export function clearFormatting(root) {
  const range = getRange(root);
  if (!range || range.collapsed) return false;
  const inPre = !!(range.startContainer.parentElement?.closest("PRE"));
  for (const match of ["STRONG, B", "EM, I", "DEL, S", ...(inPre ? [] : ["CODE"]), "A"]) {
    unwrapInline(root, match);
  }
  return true;
}

// ---- Headings -------------------------------------------------------------

// Set (or toggle off) the heading level on the blocks in the selection.
export function setHeading(root, level) {
  const range = getRange(root);
  if (!range) return false;
  const tag = `H${level}`;
  const blocks = (range.collapsed ? [blockOf(range.startContainer, root)] : blocksInRange(range, root))
    .filter((b) => b && b !== root && (b.parentElement === root || b.parentElement.tagName === "BLOCKQUOTE"));
  if (!blocks.length) return false;

  const saved = saveCaret(range);
  const allSame = blocks.every((b) => b.tagName === tag);
  let anchor;
  blocks.forEach((b, i) => {
    let next = b;
    if (allSame) next = retype(b, "P");
    else if (b.tagName !== tag) next = retype(b, tag);
    if (i === 0) anchor = next;
  });
  restoreCaret(saved, () => selectContents(anchor));
  return true;
}

// ---- Block wrappers: blockquote / lists ------------------------------------

// Unwrap `wrapper` elements in place (children take their place).
function unwrap(wrapper) {
  const parent = wrapper.parentElement;
  while (wrapper.firstChild) parent.insertBefore(wrapper.firstChild, wrapper);
  wrapper.remove();
}

// The direct-child-of-root blocks intersecting the range.
function rootBlocksInRange(range, root) {
  const a = topLevelBlock(blockOf(range.startContainer, root), root);
  const b = topLevelBlock(blockOf(range.endContainer, root), root);
  if (!a || !b) return [];
  const out = [];
  for (let n = a; n; n = n.nextElementSibling) {
    out.push(n);
    if (n === b) break;
  }
  return out;
}

// Convert plain blocks into list items (a <p> becomes a <li> carrying its
// children, keeping the list "tight" so turndown emits no blank lines).
function toListItem(block) {
  const li = document.createElement("LI");
  if (block.tagName === "P" || block.tagName === "DIV") {
    while (block.firstChild) li.appendChild(block.firstChild);
    block.replaceWith(li);
  } else {
    li.appendChild(block);
  }
  return li;
}

// Turn a list back into plain paragraphs.
function listToParagraphs(list) {
  const items = [...list.children].map((li) => retype(li, "P"));
  unwrap(list);
  return items;
}

export function toggleBlockquote(root) {
  const range = getRange(root);
  if (!range) return false;

  // Already inside a blockquote? Unwrap the ones in the selection.
  const quotes = [...new Set(
    [blockOf(range.startContainer, root), blockOf(range.endContainer, root)]
      .map((b) => b?.closest("BLOCKQUOTE"))
      .filter(Boolean),
  )];
  if (quotes.length) {
    const saved = saveCaret(range);
    const firstChild = quotes[0].firstElementChild;
    for (const q of quotes) unwrap(q);
    restoreCaret(saved, () => firstChild && selectContents(firstChild));
    return true;
  }

  const blocks = range.collapsed
    ? [topLevelBlock(blockOf(range.startContainer, root), root)].filter(Boolean)
    : rootBlocksInRange(range, root);
  if (!blocks.length) return false;
  const saved = saveCaret(range);
  const q = document.createElement("BLOCKQUOTE");
  // Park the (empty) quote where the first block sits BEFORE moving blocks in
  // — once they're children of q, blocks[0].parentElement is q itself and the
  // insert would throw (and drop the content with it).
  blocks[0].parentElement.insertBefore(q, blocks[0]);
  for (const b of blocks) q.appendChild(b);
  restoreCaret(saved, () => selectContents(q));
  return true;
}

// Shared bullet/numbered/task logic: `listTag` is UL or OL, `decorate(li)`
// optionally prepends content (task checkboxes).
function toggleList(root, listTag, decorate) {
  const range = getRange(root);
  if (!range) return false;

  // Already inside a list? Toggle off if it matches the requested kind,
  // otherwise convert it (bullet <-> numbered, add/remove task checkboxes).
  const start = blockOf(range.startContainer, root);
  const list = start?.closest("UL,OL");
  if (list) {
    const isTask = [...list.children].some((li) => li.querySelector("input[type=checkbox]"));
    if (list.tagName === listTag && !!decorate === isTask) {
      const saved = saveCaret(range);
      const items = listToParagraphs(list);
      restoreCaret(saved, () => selectContents(items[0]));
      return true;
    }
    const saved = saveCaret(range);
    retype(list, listTag);
    for (const li of list.children) {
      if (decorate) decorate(li);
      else li.querySelector("input[type=checkbox]")?.remove();
    }
    restoreCaret(saved, () => {
      const li = list.firstElementChild;
      if (li) caretStartOfItem(li);
      else selectContents(list);
    });
    return true;
  }

  const blocks = range.collapsed
    ? [topLevelBlock(start, root)].filter(Boolean)
    : rootBlocksInRange(range, root);
  if (!blocks.length) {
    // No block at the caret: an empty pane (or a gap directly between blocks).
    // Start a fresh list with one empty item right where the caret sits and
    // park it past any leading checkbox, so typing lands inside the item —
    // restoring the saved caret would put it before the new list instead.
    if (!range.collapsed) return false;
    const fresh = document.createElement(listTag);
    const li = document.createElement("LI");
    decorate?.(li);
    fresh.appendChild(li);
    root.insertBefore(fresh, root.childNodes[range.startOffset] || null);
    caretStartOfItem(li);
    return true;
  }
  const saved = saveCaret(range);
  const listEl = document.createElement(listTag);
  // Park the (empty) list where the first block sits BEFORE toListItem runs —
  // for P/DIV blocks it replaceWith()s the block, detaching it, so afterwards
  // blocks[0].parentElement is null and the insert throws.
  blocks[0].parentElement.insertBefore(listEl, blocks[0]);
  for (const b of blocks) {
    const li = toListItem(b);
    decorate?.(li);
    listEl.appendChild(li);
  }
  restoreCaret(saved, () => {
    const li = listEl.firstElementChild;
    if (li) caretStartOfItem(li);
    else selectContents(listEl);
  });
  return true;
}

export function bulletList(root) {
  return toggleList(root, "UL");
}

export function numberedList(root) {
  return toggleList(root, "OL");
}

export function taskList(root) {
  return toggleList(root, "UL", (li) => {
    const input = document.createElement("INPUT");
    input.type = "checkbox";
    input.disabled = true;
    li.prepend(input);
  });
}

// ---- Enter inside a list item --------------------------------------------------

// Enter keeps the list going: the item splits at the caret and a fresh item of
// the same kind follows — task items get a new unchecked box, like the toolbar
// button adds. An empty item instead leaves the list (the way an empty bullet
// item does natively), dropping the caret into a plain paragraph. Returns true
// when the key was consumed.
export function enterInListItem(root) {
  const range = getRange(root);
  if (!range || !range.collapsed) return false;
  const li = blockOf(range.startContainer, root)?.closest("LI");
  if (!li) return false;
  const list = li.parentElement;
  if (!list || !/^(UL|OL|MENU)$/.test(list.tagName)) return false;

  const taskBox = li.querySelector(":scope > input[type=checkbox]");
  const empty = li.textContent.trim() === "";
  const hasPeers = [...list.children].some((s) => s !== li);

  // A lone empty item: leave it to the browser (it exits the list natively).
  if (empty && !hasPeers) return false;

  if (empty) {
    // Split the list around the empty item: earlier items stay, a plain
    // paragraph takes the caret, later items move to a fresh list of the same
    // kind.
    const before = [];
    const after = [];
    for (const sib of list.children) {
      if (sib === li) continue;
      if (li.compareDocumentPosition(sib) & Node.DOCUMENT_POSITION_PRECEDING) before.push(sib);
      else after.push(sib);
    }
    li.remove();
    const para = document.createElement("P");
    para.innerHTML = "<br>";
    if (before.length) list.after(para);
    else list.replaceWith(para);
    if (after.length) {
      const tail = document.createElement(list.tagName);
      for (const s of after) tail.appendChild(s);
      para.after(tail);
    }
    const r = document.createRange();
    r.setStart(para, 0);
    r.collapse(true);
    setSelection(r);
    return true;
  }

  // Split the item at the caret; splitAt drops the trailing half into a fresh
  // sibling <li>, so the list simply keeps going.
  let node = range.startContainer;
  let offset = range.startOffset;
  // A caret parked before a task item's leading checkbox means "start of
  // content" — treat it as sitting after the box.
  if (taskBox && node === li && offset === 0) offset = 1;
  const next = splitAt(li, node, offset);
  if (!next || next.tagName !== "LI") return false;
  if (taskBox) {
    const input = document.createElement("INPUT");
    input.type = "checkbox";
    input.disabled = true;
    next.prepend(input);
  }
  // Caret at the start of the new item's content, past the checkbox.
  caretStartOfItem(next);
  return true;
}

// ---- Indentation: Tab / Shift+Tab -------------------------------------------

// Select a run of blocks (fallback when a collapsed caret can't be restored).
function selectSpan(blocks) {
  if (!blocks.length) return;
  const r = document.createRange();
  r.setStartBefore(blocks[0]);
  r.setEndAfter(blocks[blocks.length - 1]);
  setSelection(r);
}

// The list items intersecting the range that share one parent list; when the
// ends sit in different lists, just the first item's.
function lisInRange(range, root) {
  const la = blockOf(range.startContainer, root)?.closest("LI");
  const lb = blockOf(range.endContainer, root)?.closest("LI");
  if (!la || !lb || la.parentElement !== lb.parentElement) return la ? [la] : [];
  const out = [];
  for (let n = la; n; n = n.nextElementSibling) {
    out.push(n);
    if (n === lb) break;
  }
  return out;
}

// Tab: nest each item under its previous sibling, creating a sub-list of the
// parent's kind as needed. The first item has nothing to nest under and stays.
export function indentList(root) {
  const range = getRange(root);
  if (!range) return false;
  const lis = lisInRange(range, root);
  if (!lis.length) return false;
  const saved = saveCaret(range);
  const moved = [];
  for (const li of lis) {
    const prev = li.previousElementSibling;
    if (!prev || prev.tagName !== "LI") continue;
    let sub = [...prev.children].reverse().find((c) => c.tagName === "UL" || c.tagName === "OL");
    if (!sub) {
      sub = document.createElement(li.parentElement.tagName);
      prev.appendChild(sub);
    }
    sub.appendChild(li);
    moved.push(li);
  }
  restoreCaret(saved, () => selectSpan(moved));
  return true;
}

// Shift+Tab: pull each item out one level — to just after the item that holds
// its list. Top-level items are already at zero indent and stay put.
export function outdentList(root) {
  const range = getRange(root);
  if (!range) return false;
  const lis = lisInRange(range, root);
  if (!lis.length) return false;
  const saved = saveCaret(range);
  const moved = [];
  for (const li of lis) {
    const parent = li.parentElement;
    const outerLi = parent.closest("LI");
    if (!outerLi) continue;
    outerLi.after(li);
    moved.push(li);
    // Drop the sub-list if this was its last item.
    if (!parent.childElementCount) parent.remove();
  }
  restoreCaret(saved, () => selectSpan(moved));
  return true;
}

// The top-level blockquote holding the caret/selection, or null. Both range
// ends must sit in the same one (best effort, like the list ops above).
function quoteAtCaret(root) {
  const range = getRange(root);
  if (!range) return null;
  const qa = blockOf(range.startContainer, root)?.closest("BLOCKQUOTE");
  const qb = blockOf(range.endContainer, root)?.closest("BLOCKQUOTE");
  if (!qa || !qb) return null;
  const ta = topLevelBlock(qa, root), tb = topLevelBlock(qb, root);
  return ta === tb ? ta : null;
}

// Tab: wrap the quote in a new outer one (one more ">" level).
export function indentQuote(root) {
  const q = quoteAtCaret(root);
  if (!q) return false;
  const saved = saveCaret(getRange(root));
  const outer = document.createElement("BLOCKQUOTE");
  q.before(outer);
  outer.appendChild(q);
  restoreCaret(saved, () => selectContents(q));
  return true;
}

// Shift+Tab: unwrap one level — a single-level quote becomes a plain paragraph,
// matching what stripping the line's leading ">" would do in the source.
export function outdentQuote(root) {
  const q = quoteAtCaret(root);
  if (!q) return false;
  const saved = saveCaret(getRange(root));
  const firstChild = q.firstElementChild;
  unwrap(q);
  restoreCaret(saved, () => firstChild && selectContents(firstChild));
  return true;
}

// ---- Insertions ------------------------------------------------------------

// Insert a node as a new top-level block after the caret's block.
function insertAsBlock(root, range, node) {
  const anchor = topLevelBlock(blockOf(range.startContainer, root), root);
  if (anchor && anchor.parentElement === root) root.insertBefore(node, anchor.nextElementSibling);
  else root.appendChild(node);
}

export function insertCodeBlock(root) {
  const range = getRange(root);
  if (!range) return false;

  // Pressing again while inside a code block exits it: each code block in the
  // range becomes a plain paragraph (the same toggle-off as headings/lists),
  // keeping its text, so whatever is typed next is ordinary text. The caret's
  // own text node is moved (not rebuilt) so a collapsed caret stays put.
  const blocks = (range.collapsed ? [blockOf(range.startContainer, root)] : blocksInRange(range, root))
    .filter((b) => b && b !== root && (b.parentElement === root || b.parentElement.tagName === "BLOCKQUOTE"));
  const pres = blocks.filter((b) => b.tagName === "PRE");
  if (pres.length) {
    const saved = saveCaret(range);
    let anchor;
    for (const pre of pres) {
      const code = pre.querySelector("CODE") || pre;
      const p = document.createElement("P");
      while (code.firstChild) p.appendChild(code.firstChild);
      pre.replaceWith(p);
      anchor ??= p;
    }
    restoreCaret(saved, () => selectContents(anchor));
    return true;
  }

  const text = range.collapsed ? "code" : range.extractContents().textContent;
  const pre = document.createElement("PRE");
  const code = document.createElement("CODE");
  code.textContent = text;
  pre.appendChild(code);
  insertAsBlock(root, range, pre);
  selectContents(code);
  return true;
}

export function insertHr(root) {
  const range = getRange(root);
  if (!range) return false;
  insertAsBlock(root, range, document.createElement("HR"));
  return true;
}

// ---- Table cell navigation: Tab / Shift+Tab ---------------------------------

// A collapsed caret at the end of `node`'s content (typing appends).
function caretAtEndOf(node) {
  const r = document.createRange();
  r.selectNodeContents(node);
  r.collapse(false);
  setSelection(r);
}

// A new row matching `row`'s shape (same tag per column — TD or TH), appended
// to the same section (thead rows extend the head, tbody rows the body), with
// the caret in its first cell.
function appendRowAfter(row) {
  const newRow = document.createElement("TR");
  for (const c of row.children) newRow.appendChild(document.createElement(c.tagName));
  row.parentElement.appendChild(newRow);
  caretAtEndOf(newRow.firstElementChild);
}

// Tab jumps between table cells; Shift+Tab goes back; Tab on the very last
// cell appends a new row. Returns true whenever the caret sits in a table —
// callers must always consume Tab there: letting the browser move focus out
// of the pane would fire the blur sync on a half-edited table.
export function tabInTable(root, shift = false) {
  const sel = window.getSelection();
  if (!sel || !sel.rangeCount) return false;
  const r = sel.getRangeAt(0);
  if (!root.contains(r.startContainer)) return false;
  // Climb to the enclosing TD/TH (stop at the table root — no blockOf here,
  // since TABLE is itself a block tag and closest() only looks upward).
  let cell = r.startContainer.nodeType === Node.ELEMENT_NODE
    ? r.startContainer
    : r.startContainer.parentElement;
  while (cell && cell !== root && cell.tagName !== "TABLE" && !/^(TD|TH)$/.test(cell.tagName))
    cell = cell.parentElement;
  if (!cell || !/^(TD|TH)$/.test(cell.tagName)) return false;
  const cells = [...root.querySelectorAll("TD, TH")];
  const idx = cells.indexOf(cell);
  if (shift) {
    if (idx > 0) caretAtEndOf(cells[idx - 1]);
    return true;
  }
  if (idx < cells.length - 1) caretAtEndOf(cells[idx + 1]);
  else appendRowAfter(cell.closest("TR"));
  return true;
}

export function insertTable(root) {
  const range = getRange(root);
  if (!range) return false;
  const tmp = document.createElement("div");
  tmp.innerHTML =
    "<table><thead><tr><th>Column 1</th><th>Column 2</th><th>Column 3</th></tr></thead>" +
    "<tbody><tr><td>Cell</td><td>Cell</td><td>Cell</td></tr></tbody></table>";
  const table = tmp.firstElementChild;
  insertAsBlock(root, range, table);
  selectContents(table.querySelector("th"));
  return true;
}

// Wrap the selection in a link (URL asked via prompt). Collapsed caret inserts
// a "link text" placeholder, selected so typing replaces it.
export function insertLink(root) {
  const range = getRange(root);
  if (!range) return false;
  const url = window.prompt("Link URL", "https://") ?? "https://";
  const a = document.createElement("A");
  a.href = url;
  fillAnchor(a, range);
  range.insertNode(a);
  selectContents(a);
  return true;
}

// Insert an image (URL asked via prompt); the selection becomes the alt text.
export function insertImage(root) {
  const range = getRange(root);
  if (!range) return false;
  const url = window.prompt("Image URL", "https://") ?? "https://";
  const img = document.createElement("IMG");
  img.src = url;
  img.alt = range.collapsed ? "image" : range.extractContents().textContent || "image";
  insertAsBlock(root, range, img);
  return true;
}

// Snapshot of which formatting contexts the current selection sits in — used
// to light up the matching toolbar buttons. Inline keys are true when BOTH
// range ends are inside a matching element (a collapsed caret counts as both
// ends); block keys describe the caret's top-level block / list item.
export function formatState(root) {
  const st = {
    bold: false, italic: false, strike: false, code: false, codeblock: false,
    h1: false, h2: false, h3: false,
    quote: false, bullet: false, numbered: false, task: false,
  };
  const r = getRange(root);
  if (!r) return st;

  const at = (c) => {
    let n = c.nodeType === Node.TEXT_NODE ? c.parentElement : c;
    return n && n !== root ? n : null;
  };
  const a = at(r.startContainer), b = at(r.endContainer);
  if (a && b && !a.closest("PRE") && !b.closest("PRE")) {
    st.bold = !!(a.closest("STRONG, B") && b.closest("STRONG, B"));
    st.italic = !!(a.closest("EM, I") && b.closest("EM, I"));
    st.strike = !!(a.closest("DEL, S") && b.closest("DEL, S"));
    st.code = !!(a.closest("CODE") && b.closest("CODE"));
  }

  const block = topLevelBlock(blockOf(r.startContainer, root), root);
  if (block) {
    st.h1 = block.tagName === "H1";
    st.h2 = block.tagName === "H2";
    st.h3 = block.tagName === "H3";
    st.codeblock = block.tagName === "PRE";
  }
  st.quote = !!(a && a.closest("BLOCKQUOTE"));

  const li = a?.closest("LI");
  if (li && li.parentElement) {
    if (li.parentElement.tagName === "OL") st.numbered = true;
    else if (li.parentElement.tagName === "UL") {
      if (li.querySelector("input[type=checkbox]")) st.task = true;
      else st.bullet = true;
    }
  }
  return st;
}

// Put the selection's contents (or a placeholder) into `a`.
function fillAnchor(a, range) {
  if (range.collapsed) {
    a.textContent = "link text";
    return;
  }
  const frag = range.extractContents();
  const hasBlocks = [...frag.childNodes].some(
    (n) => n.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has(n.tagName),
  );
  if (hasBlocks) a.textContent = frag.textContent;
  else a.appendChild(frag);
}
