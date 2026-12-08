// Entry point. Rust injects `window.__DOC__` into document windows via an
// initialization script; the home window has none.
import "./styles.css";
import { initHome } from "./home.js";
import { initDoc } from "./doc.js";
import { rememberWindowSize } from "./shared.js";

rememberWindowSize(); // restore last window size (no-op in plain browser)

const root = document.getElementById("root");
const doc = window.__DOC__;

if (doc && (doc.path || doc.content !== undefined)) {
  initDoc(root, doc).catch((e) => console.error("initDoc failed:", e));
} else {
  initHome(root);
}
