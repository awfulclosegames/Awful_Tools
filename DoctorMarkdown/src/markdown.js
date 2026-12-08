// Markdown pipeline: marked (md -> html) + DOMPurify (sanitize) + turndown (html -> md).
import { Marked } from "marked";
import DOMPurify from "dompurify";
import TurndownService from "turndown";
import { tables as tablesGFM } from "turndown-plugin-gfm";

const marked = new Marked({ gfm: true, breaks: false });

export function renderMarkdown(mdText) {
  const html = marked.parse(mdText || "");
  return DOMPurify.sanitize(html, { ADD_ATTR: ["align"] });
}

const turndown = new TurndownService({
  codeBlockStyle: "fenced",
  headingStyle: "atx",
  bulletListMarker: "-",
});

// GFM table serialization — without these rules turndown collapses <table>
// into plain cell text, and any preview->source round-trip would destroy the
// table (headers become loose text lines).
turndown.use(tablesGFM);

// contenteditable wraps lines in <div> — turn those back into blank-line blocks.
turndown.addRule("blockDiv", {
  filter: (node) => node.nodeName === "DIV" && !node.closest("pre"),
  replacement: (content) => `\n\n${content.trim()}\n\n`,
});

// Task-list checkboxes rendered by marked (GFM). No surrounding spaces so the
// round-trip stays a valid GFM task item ("- [ ] text").
turndown.addRule("taskInput", {
  filter: (node) => node.nodeName === "INPUT" && node.type === "checkbox",
  replacement: (_content, node) => `${node.checked ? "[x]" : "[ ]"} `,
});

// Drop empty inline elements left behind when all of their text is deleted
// (e.g. <strong></strong>) — otherwise they would serialize as a stray
// "****" in the source.
turndown.addRule("emptyInline", {
  filter: (node) => ["STRONG", "EM", "S", "DEL", "CODE"].includes(node.nodeName) && !node.closest("pre") && !node.childNodes.length,
  replacement: () => "",
});

// Strip <br> at block ends to avoid stray trailing newlines.
turndown.addRule("cleanBr", {
  filter: "br",
  replacement: () => "\n",
});

export function htmlToMarkdown(htmlOrElement) {
  // Pass the live DOM element (not innerHTML string) when available so that
  // turndown reads actual DOM properties like node.checked — the "checked"
  // attribute is never serialized into innerHTML, so a string round-trip
  // would always see checkboxes as unchecked.
  let md = turndown.turndown(htmlOrElement || "");
  // Collapse 3+ newlines to a blank line, trim ends.
  md = md.replace(/\n{3,}/g, "\n\n").trim();
  return md + (md ? "\n" : "");
}
