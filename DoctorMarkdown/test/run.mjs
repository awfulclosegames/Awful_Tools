// Playwright driver for the WYSIWYG/raw formatting harness.
// Boots system Chrome against the vite dev server (test/vite.config.mjs) and
// exercises the real doc.js wiring with genuine clicks and keystrokes.
import { chromium } from "playwright-core";

const BASE = process.env.HARNESS_URL || "http://localhost:5199/test/harness.html";
const CHROME =
  process.env.CHROME_PATH || "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe";

const browser = await chromium.launch({
  executablePath: CHROME,
  headless: true,
  args: ["--no-first-run", "--no-default-browser-check"],
});

let passed = 0;
let failed = 0;
const fail = (name, detail) => {
  failed++;
  console.log(`FAIL  ${name}\n      ${detail}`);
};
const pass = (name) => {
  passed++;
  console.log(`PASS  ${name}`);
};

async function newPage(query = "") {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + query, { waitUntil: "networkidle" });
  await page.waitForSelector("#preview");
  return { ctx, page, errors };
}

const state = (page) =>
  page.evaluate(() => {
    const preview = document.querySelector("#preview");
    const raw = document.querySelector("#raw");
    const sel = window.getSelection();
    let selInfo = "none";
    if (sel.rangeCount) {
      const r = sel.getRangeAt(0);
      const host = r.startContainer.parentElement?.tagName ?? r.startContainer.nodeName;
      selInfo = `${r.collapsed ? "collapsed" : `selected("${r.toString()}")`} in <${host}>`;
    }
    const saveState = document.querySelector(".save-state");
    return {
      html: preview.innerHTML,
      raw: raw.value,
      active: document.activeElement?.id || document.activeElement?.tagName,
      selInfo,
      dirty: !!(saveState && saveState.classList.contains("dirty")),
    };
  });

const dump = (s) => `html=${s.html}\n      raw=${JSON.stringify(s.raw)}\n      active=${s.active} sel=${s.selInfo}`;

// Click into the preview paragraph containing `text` and collapse the caret at
// the end of that line — the "nothing highlighted" state.
async function caretAtEndOfLine(page, text) {
  const p = page.locator("#preview").locator("p", { hasText: text }).first();
  await p.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("End");
}

// ---- Test 1a: collapsed caret mid-document, Bold, then type -----------------
{
  const { ctx, page, errors } = await newPage();
  await caretAtEndOfLine(page, "plain words");
  await page.click('button[title="Bold (Ctrl+B)"]');
  const beforeType = await state(page);
  await page.keyboard.type("hi");
  await page.waitForTimeout(450); // preview->source debounce is 200ms
  const s = await state(page);
  if (/<strong>hi<\/strong>/.test(s.html) && /\*\*hi\*\*/.test(s.raw)) pass("1a bold, collapsed caret (existing paragraph)");
  else fail("1a bold, collapsed caret (existing paragraph)", `${dump(s)}\n      after button: ${dump(beforeType)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 1b: empty document, Bold, then type -------------------------------
{
  const { ctx, page, errors } = await newPage("?empty=1");
  await page.click("#preview");
  await page.click('button[title="Bold (Ctrl+B)"]');
  const beforeType = await state(page);
  await page.keyboard.type("hi");
  await page.waitForTimeout(450);
  const s = await state(page);
  if (/<strong>hi<\/strong>/.test(s.html) && /\*\*hi\*\*/.test(s.raw)) pass("1b bold, collapsed caret (empty document)");
  else fail("1b bold, collapsed caret (empty document)", `${dump(s)}\n      after button: ${dump(beforeType)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 1c: collapsed caret mid-line, Italic, then type --------------------
{
  const { ctx, page, errors } = await newPage();
  // Caret between "text" and "and" — middle of the line, not a block edge.
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.includes("plain words")) {
        const i = walker.currentNode.textContent.indexOf("plain") - 1; // after "and "
        const r = document.createRange();
        r.setStart(walker.currentNode, i);
        r.collapse(true);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(r);
        ed.focus();
        return;
      }
    }
  });
  await page.click('button[title="Italic (Ctrl+I)"]');
  await page.keyboard.type("oh");
  await page.waitForTimeout(450);
  const s = await state(page);
  // turndown's default emDelimiter is "_", so accept either delimiter in source.
  if (/<em>oh<\/em>/.test(s.html) && /(?:\*oh\*|_oh_)/.test(s.raw)) pass("1c italic, collapsed caret (mid-line)");
  else fail("1c italic, collapsed caret (mid-line)", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 2a: raw pane, H1 on a line, then type ------------------------------
{
  const { ctx, page } = await newPage();
  const line = page.locator("#raw");
  await line.click();
  // Select the "Bullet here" line's text (like a user triple-clicking).
  await page.evaluate(() => {
    const raw = document.querySelector("#raw");
    const i = raw.value.indexOf("Bullet here");
    raw.setSelectionRange(i, i + "Bullet here".length);
    raw.focus();
  });
  await page.click('button[title="Heading level 1"]');
  await page.keyboard.type("X");
  await page.waitForTimeout(300);
  const s = await state(page);
  if (s.raw.includes("# X")) pass("2a raw H1 then type keeps prefix");
  else fail("2a raw H1 then type keeps prefix", dump(s));
  await ctx.close();
}

// ---- Test 2b: raw pane, bullet on a line, then type --------------------------
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => {
    const raw = document.querySelector("#raw");
    const i = raw.value.indexOf("Numbered here");
    raw.setSelectionRange(i, i + "Numbered here".length);
    raw.focus();
  });
  await page.click('button[title="Bullet list"]');
  await page.keyboard.type("X");
  await page.waitForTimeout(300);
  const s = await state(page);
  if (s.raw.includes("- X")) pass("2b raw bullet then type keeps prefix");
  else fail("2b raw bullet then type keeps prefix", dump(s));
  await ctx.close();
}

// ---- Test 2c: regression — raw pane, bold a word, then type ------------------
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => {
    const raw = document.querySelector("#raw");
    const i = raw.value.indexOf("plain words");
    raw.setSelectionRange(i + "plain ".length, i + "plain words".length); // select "words"
    raw.focus();
  });
  await page.click('button[title="Bold (Ctrl+B)"]');
  await page.keyboard.type("z");
  await page.waitForTimeout(300);
  const s = await state(page);
  if (s.raw.includes("**z**") && !s.raw.includes("****")) pass("2c regression: raw bold word then type");
  else fail("2c regression: raw bold word then type", dump(s));
  await ctx.close();
}

// ---- Test 2d: raw pane, numbered list on a line, then type --------------------
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => {
    const raw = document.querySelector("#raw");
    const i = raw.value.indexOf("Numbered here");
    raw.setSelectionRange(i, i + "Numbered here".length);
    raw.focus();
  });
  await page.click('button[title="Numbered list"]');
  await page.keyboard.type("X");
  await page.waitForTimeout(300);
  const s = await state(page);
  if (s.raw.includes("1. X")) pass("2d raw numbered then type keeps prefix");
  else fail("2d raw numbered then type keeps prefix", dump(s));
  await ctx.close();
}

// ---- Test 3: regression — render pane, bold a highlighted word ---------------
{
  const { ctx, page } = await newPage();
  // Double-click exactly on the word "words" in the rendered paragraph.
  const pt = await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent.includes("words")) {
        const i = walker.currentNode.textContent.indexOf("words");
        const r = document.createRange();
        r.setStart(walker.currentNode, i);
        r.setEnd(walker.currentNode, i + 5);
        const b = r.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
    }
    return null;
  });
  await page.mouse.dblclick(pt.x, pt.y);
  await page.click('button[title="Bold (Ctrl+B)"]');
  await page.waitForTimeout(450);
  const s = await state(page);
  if (/<strong>words<\/strong>/.test(s.html) && /\*\*words\*\*/.test(s.raw)) pass("3 regression: render bold highlighted word");
  else fail("3 regression: render bold highlighted word", dump(s));
  await ctx.close();
}

// Is the toolbar button with this title currently lit (active class)?
const btnActive = (page, title) =>
  page.evaluate((t) => document.querySelector(`button[title="${t}"]`)?.classList.contains("active") ?? false, title);

// ---- Test 4a: caret inside bold -> button lit; pressing exits the markup ---
{
  const { ctx, page, errors } = await newPage();
  // Collapse the caret between "b" and "old" in <strong>bold</strong>.
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent === "bold") {
        const r = document.createRange();
        r.setStart(walker.currentNode, 1);
        r.collapse(true);
        window.getSelection().removeAllRanges();
        window.getSelection().addRange(r);
        ed.focus();
        return;
      }
    }
  });
  const litBefore = await btnActive(page, "Bold (Ctrl+B)");
  await page.click('button[title="Bold (Ctrl+B)"]');
  const litAfter = await btnActive(page, "Bold (Ctrl+B)");
  await page.keyboard.type("x");
  await page.waitForTimeout(450);
  const s = await state(page);
  if (litBefore && !litAfter && /<strong>b<\/strong>x<strong>old<\/strong>/.test(s.html) && /\*\*b\*\*x\*\*old\*\*/.test(s.raw))
    pass("4a caret in bold: button lit, press exits markup, typed text plain");
  else fail("4a caret in bold: button lit, press exits markup", `litBefore=${litBefore} litAfter=${litAfter}\n      ${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 4b: selection inside bold + Bold press strips the markup ---------
{
  const { ctx, page } = await newPage();
  // Double-click exactly on the word "bold" (inside <strong>).
  const pt = await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const walker = document.createTreeWalker(ed, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) {
      if (walker.currentNode.textContent === "bold") {
        const r = document.createRange();
        r.selectNodeContents(walker.currentNode);
        const b = r.getBoundingClientRect();
        return { x: b.left + b.width / 2, y: b.top + b.height / 2 };
      }
    }
    return null;
  });
  await page.mouse.dblclick(pt.x, pt.y);
  await page.click('button[title="Bold (Ctrl+B)"]');
  await page.waitForTimeout(450);
  const s = await state(page);
  if (!/<strong>bold<\/strong>/.test(s.html) && /Some bold text and plain words\./.test(s.raw))
    pass("4b selection in bold: press strips markup");
  else fail("4b selection in bold: press strips markup", dump(s));
  await ctx.close();
}

// ---- Test 4c: caret in H1 -> button lit; pressing toggles the heading off --
{
  const { ctx, page } = await newPage();
  await page.locator("#preview h1").first().click({ position: { x: 5, y: 5 } });
  const litBefore = await btnActive(page, "Heading level 1");
  await page.click('button[title="Heading level 1"]');
  await page.waitForTimeout(300);
  const s = await state(page);
  if (litBefore && !s.raw.includes("# Title") && /Title/.test(s.raw))
    pass("4c caret in H1: button lit, press toggles off");
  else fail("4c caret in H1: button lit, press toggles off", `litBefore=${litBefore}\n      ${dump(s)}`);
  await ctx.close();
}

// ---- Test 4d: bullet button lights up inside a list; press toggles off -----
{
  const { ctx, page } = await newPage();
  await caretAtEndOfLine(page, "Bullet here");
  await page.click('button[title="Bullet list"]'); // paragraph -> list item
  await page.waitForTimeout(300);
  const litInList = await btnActive(page, "Bullet list");
  await page.click('button[title="Bullet list"]'); // list item -> paragraph
  await page.waitForTimeout(300);
  const s = await state(page);
  if (litInList && !s.raw.includes("- Bullet here") && /Bullet here/.test(s.raw))
    pass("4d bullet button lit in list; press toggles off");
  else fail("4d bullet button lit in list; press toggles off", `lit=${litInList}\n      ${dump(s)}`);
  await ctx.close();
}

// ---- Test 4e: code block button lit inside; press exits to plain text ------
{
  const { ctx, page, errors } = await newPage("?code=1");
  // Caret at the end of the single code line.
  await page.locator("#preview pre").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("End");
  const litBefore = await btnActive(page, "Code block");
  await page.click('button[title="Code block"]'); // code block -> plain paragraph
  await page.keyboard.type("x");
  await page.waitForTimeout(450);
  const s = await state(page);
  if (litBefore && !/<pre>/.test(s.html) && /some codex/.test(s.raw) && !s.raw.includes("```"))
    pass("4e code block button lit inside; press exits to plain text");
  else fail("4e code block button lit inside; press exits", `lit=${litBefore}\n      ${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 5a: render pane, Tab indents a list item under its previous -----
{
  const { ctx, page, errors } = await newPage("?list=1");
  // Collapse the caret at the end of the "two" item.
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "two");
    const t = li.firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Tab");
  await page.waitForTimeout(450);
  const s = await state(page);
  // turndown serializes bullets as "-   item" (marker + 3 spaces).
  if (/<li>one<ul><li>two<\/li><\/ul><\/li>/.test(s.html) && /-   one\n\s+-   two\n-   three/.test(s.raw))
    pass("5a render Tab indents list item under previous");
  else fail("5a render Tab indents list item under previous", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 5b: render pane, Shift+Tab outdents back to top level ------------
{
  const { ctx, page, errors } = await newPage("?list=1");
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "two");
    const t = li.firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Tab");
  await page.waitForTimeout(250);
  await page.keyboard.press("Shift+Tab");
  await page.waitForTimeout(450);
  const s = await state(page);
  if (!/<ul><ul>/.test(s.html) && s.raw.includes("-   one\n-   two\n-   three"))
    pass("5b render Shift+Tab outdents list item back");
  else fail("5b render Shift+Tab outdents list item back", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 5c: plain-text button strips inline markup (render pane) ---------
{
  const { ctx, page, errors } = await newPage();
  // Select the whole "Some **bold** text..." paragraph contents.
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const p = [...ed.querySelectorAll("p")].find((n) => n.textContent.includes("plain words"));
    const r = document.createRange();
    r.selectNodeContents(p);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.click('button[title="Plain text"]');
  await page.waitForTimeout(450);
  const s = await state(page);
  if (s.raw.includes("Some bold text and plain words.") && !s.raw.includes("**"))
    pass("5c plain-text button strips inline markup (render)");
  else fail("5c plain-text button strips inline markup (render)", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 5d: plain-text button strips markers in the raw pane -------------
{
  const { ctx, page } = await newPage();
  await page.evaluate(() => {
    const raw = document.querySelector("#raw");
    const i = raw.value.indexOf("**bold**");
    raw.setSelectionRange(i, i + "**bold**".length);
    raw.focus();
  });
  await page.click('button[title="Plain text"]');
  await page.waitForTimeout(300);
  const s = await state(page);
  if (s.raw.includes("Some bold text") && !s.raw.includes("**"))
    pass("5d plain-text button strips markers (raw)");
  else fail("5d plain-text button strips markers (raw)", dump(s));
  await ctx.close();
}

// ---- Test 5e: render pane, Tab inside a blockquote adds a level ------------
{
  const { ctx, page, errors } = await newPage();
  await caretAtEndOfLine(page, "plain words");
  await page.click('button[title="Blockquote"]'); // paragraph -> quote
  await page.waitForTimeout(300);
  await page.keyboard.press("Tab");               // quote -> nested quote
  await page.waitForTimeout(450);
  const s = await state(page);
  if (/^> > Some/m.test(s.raw)) pass("5e render Tab nests blockquote one level");
  else fail("5e render Tab nests blockquote one level", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6a: render pane, Enter in a task item keeps the list going ---------
{
  const { ctx, page, errors } = await newPage("?task=1");
  // Collapse the caret at the end of the "one" item.
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "one");
    const t = li.lastChild; // text node after the checkbox
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(450);
  const s = await state(page);
  const boxes = (s.html.match(/type="checkbox"/g) || []).length;
  const items = (s.html.match(/<li>/g) || []).length;
  const lines = s.raw.split("\n").filter((l) => l.includes("[ ]"));
  if (
    boxes === 3 &&
    items === 3 &&
    lines.length === 3 &&
    lines[0].includes("one") &&
    lines[1].replace(/\s+$/, "").endsWith("[ ]") &&
    lines[2].includes("two")
  )
    pass("6a render Enter continues a task list with fresh checkboxes");
  else fail("6a render Enter continues a task list", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6b: Enter on the last task item, then type into the new one --------
{
  const { ctx, page, errors } = await newPage("?task=1");
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "two");
    const t = li.lastChild;
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  await page.keyboard.type("three");
  await page.waitForTimeout(450);
  const s = await state(page);
  const boxes = (s.html.match(/type="checkbox"/g) || []).length;
  const lines = s.raw.split("\n").filter((l) => l.includes("[ ]"));
  if (
    boxes === 3 &&
    lines.length === 3 &&
    lines[0].includes("one") &&
    lines[1].includes("two") &&
    lines[2].includes("three")
  )
    pass("6b render typing after Enter lands in a checked-task item");
  else fail("6b render typing after Enter lands in a task item", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6c: Enter on an empty task item leaves the list --------------------
{
  const { ctx, page, errors } = await newPage("?task=1");
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "two");
    const t = li.lastChild;
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Enter"); // fresh empty task item
  await page.waitForTimeout(250);
  await page.keyboard.press("Enter"); // empty item -> leave the list
  await page.waitForTimeout(250);
  await page.keyboard.type("done");
  await page.waitForTimeout(450);
  const s = await state(page);
  const boxes = (s.html.match(/type="checkbox"/g) || []).length;
  const lines = s.raw.split("\n").filter((l) => l.includes("[ ]"));
  if (boxes === 2 && lines.length === 2 && s.raw.includes("\ndone\n"))
    pass("6c render Enter on an empty task item leaves the list");
  else fail("6c render Enter on an empty task item leaves the list", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6d: bullet lists still continue on Enter (regression) --------------
{
  const { ctx, page, errors } = await newPage("?list=1");
  await page.evaluate(() => {
    const ed = document.querySelector("#preview");
    const li = [...ed.querySelectorAll("li")].find((n) => n.textContent.trim() === "one");
    const t = li.firstChild;
    const r = document.createRange();
    r.setStart(t, t.data.length);
    r.collapse(true);
    window.getSelection().removeAllRanges();
    window.getSelection().addRange(r);
    ed.focus();
  });
  await page.keyboard.press("Enter");
  await page.waitForTimeout(250);
  await page.keyboard.type("x");
  await page.waitForTimeout(450);
  const s = await state(page);
  // turndown serializes bullets as "-   item" (marker + 3 spaces).
  if (s.raw.includes("-   one\n-   x\n-   two\n-   three"))
    pass("6d render Enter continues a bullet list");
  else fail("6d render Enter continues a bullet list", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6e: regression — Task list button, then type immediately -----------
{
  const { ctx, page, errors } = await newPage();
  await caretAtEndOfLine(page, "plain words");
  await page.click('button[title="Task list"]');
  await page.keyboard.type("milk");
  await page.waitForTimeout(450);
  const s = await state(page);
  const boxes = (s.html.match(/type="checkbox"/g) || []).length;
  // The caret's paragraph becomes the task item, so its text stays in the item
  // and "milk" lands right after it — the checkbox must survive the typing.
  if (boxes === 1 && /-\s+\[ \]\s+Some/.test(s.raw) && s.raw.includes("milk") && !s.raw.includes("- milk"))
    pass("6e regression: Task list button then type keeps the checkbox");
  else fail("6e regression: Task list button then type keeps the checkbox", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 6f: regression — Task list button on an empty line, then type ------
{
  const { ctx, page, errors } = await newPage("?empty=1");
  await page.click("#preview");
  await page.click('button[title="Task list"]');
  await page.keyboard.type("milk");
  await page.waitForTimeout(450);
  const s = await state(page);
  const boxes = (s.html.match(/type="checkbox"/g) || []).length;
  if (boxes === 1 && /-\s+\[ \]\s+milk/.test(s.raw) && !s.raw.includes("- milk"))
    pass("6f regression: Task list on empty line then type keeps the checkbox");
  else fail("6f regression: Task list on empty line then type keeps the checkbox", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 7a: outline pane only visible in Rendered view --------------------
{
  const { ctx, page, errors } = await newPage("?toc=1");
  // Fresh context: no saved mode -> default "split".
  const splitHidden = !(await page.isVisible("#toc"));
  await page.click('button[title="Raw view"]');
  await page.waitForTimeout(50);
  const rawHidden = !(await page.isVisible("#toc"));
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(50);
  const renderedShown = await page.isVisible("#toc");
  if (splitHidden && rawHidden && renderedShown)
    pass("7a outline pane only visible in Rendered view");
  else
    fail("7a outline pane only visible in Rendered view",
      `splitHidden=${splitHidden} rawHidden=${rawHidden} renderedShown=${renderedShown}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 7b: outline lists headings and jumps to their sections --------------
{
  const { ctx, page, errors } = await newPage("?toc=1");
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(100);
  const entries = await page.$$eval("#tocList button", (bs) => bs.map((b) => b.textContent.trim()));
  const indents = await page.$$eval("#tocList li", (lis) =>
    lis.map((li) => ({ cls: li.className, pad: parseFloat(getComputedStyle(li.querySelector("button")).paddingLeft) }))
  );
  // Jump to "Beta", deep in the document; wait for the smooth scroll to land
  // with the heading near the top of the scroll pane (scroll-margin ~10px).
  await page.locator("#tocList button", { hasText: "Beta" }).first().click();
  await page.waitForFunction(() => {
    const sc = document.querySelector(".rendered-scroll");
    const h = [...document.querySelectorAll("#preview h2")].find((n) => n.textContent.trim() === "Beta");
    if (!h) return false;
    const d = h.getBoundingClientRect().top - sc.getBoundingClientRect().top;
    return d >= 0 && d <= 16;
  });
  const betaTop = await page.evaluate(() => document.querySelector(".rendered-scroll").scrollTop);
  // Jump back to the top via the first entry.
  await page.locator("#tocList button", { hasText: "Title" }).first().click();
  await page.waitForFunction(() => document.querySelector(".rendered-scroll").scrollTop < 25);
  const backTop = await page.evaluate(() => document.querySelector(".rendered-scroll").scrollTop);
  const padOf = (cls) => indents.find((i) => i.cls === cls)?.pad ?? -1;
  if (
    JSON.stringify(entries) === JSON.stringify(["Title", "Alpha", "Deep", "Beta", "Zeta"]) &&
    betaTop > 400 &&
    backTop < 25 &&
    padOf("toc-h1") < padOf("toc-h2") &&
    padOf("toc-h2") < padOf("toc-h3")
  )
    pass("7b outline lists headings, indents levels, and jumps to sections");
  else
    fail("7b outline lists headings and jumps to sections",
      `entries=${JSON.stringify(entries)} betaTop=${betaTop} backTop=${backTop} indents=${JSON.stringify(indents)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 7c: renaming a heading in the preview updates the outline -----------
{
  const { ctx, page, errors } = await newPage("?toc=1");
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(100);
  await page.locator("#preview h2", { hasText: "Alpha" }).first().click();
  await page.keyboard.press("End");
  await page.keyboard.type("!");
  await page.waitForTimeout(450); // preview->source debounce is 200ms
  const entries = await page.$$eval("#tocList button", (bs) => bs.map((b) => b.textContent.trim()));
  if (entries.includes("Alpha!") && !entries.includes("Alpha"))
    pass("7c renaming a heading in the preview updates the outline");
  else
    fail("7c renaming a heading in the preview updates the outline",
      `entries=${JSON.stringify(entries)}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 8a: outline toggle hides/shows the sidebar in Rendered view -------
{
  const { ctx, page, errors } = await newPage("?toc=1");
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(50);
  const shownFirst = await page.isVisible("#toc");
  const activeFirst = await page.$eval('button[title="Toggle outline sidebar"]', (b) => b.classList.contains("active"));
  await page.click('button[title="Toggle outline sidebar"]');
  await page.waitForTimeout(50);
  const hiddenAfter = !(await page.isVisible("#toc"));
  const activeAfter = await page.$eval('button[title="Toggle outline sidebar"]', (b) => b.classList.contains("active"));
  await page.click('button[title="Toggle outline sidebar"]');
  await page.waitForTimeout(50);
  const shownAgain = await page.isVisible("#toc");
  if (shownFirst && activeFirst && hiddenAfter && !activeAfter && shownAgain)
    pass("8a outline toggle hides/shows the sidebar");
  else
    fail("8a outline toggle hides/shows the sidebar",
      `shownFirst=${shownFirst} activeFirst=${activeFirst} hiddenAfter=${hiddenAfter} activeAfter=${activeAfter} shownAgain=${shownAgain}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 8b: outline toggle state persists across windows -------------------
{
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + "?toc=1", { waitUntil: "networkidle" });
  await page.waitForSelector("#preview");
  await page.click('button[title="Rendered view"]');
  await page.click('button[title="Toggle outline sidebar"]'); // hide + persist
  await page.waitForTimeout(50);
  const hiddenInFirst = !(await page.isVisible("#toc"));

  // A second window in the same context shares localStorage: it should come up
  // in Rendered view (persisted mode) with the outline still collapsed.
  const page2 = await ctx.newPage();
  await page2.goto(BASE + "?toc=1", { waitUntil: "networkidle" });
  await page2.waitForSelector("#preview");
  await page2.waitForTimeout(50);
  const stillHidden = !(await page2.isVisible("#toc"));
  const activeInSecond = await page2.$eval('button[title="Toggle outline sidebar"]', (b) => b.classList.contains("active"));
  // Toggling it back on in the second window shows the pane again.
  await page2.click('button[title="Toggle outline sidebar"]');
  await page2.waitForTimeout(50);
  const shownInSecond = await page2.isVisible("#toc");
  if (hiddenInFirst && stillHidden && !activeInSecond && shownInSecond)
    pass("8b outline toggle state persists across windows");
  else
    fail("8b outline toggle state persists across windows",
      `hiddenInFirst=${hiddenInFirst} stillHidden=${stillHidden} activeInSecond=${activeInSecond} shownInSecond=${shownInSecond}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- Test 8c: toggle outside Rendered view jumps to Rendered + shows ---------
{
  const { ctx, page, errors } = await newPage("?toc=1");
  // Fresh context: split view, outline pane hidden. One click should switch to
  // Rendered view with the outline shown.
  await page.click('button[title="Toggle outline sidebar"]');
  await page.waitForTimeout(50);
  const inRendered = await page.evaluate(() => document.querySelector("#panes").classList.contains("mode-rendered"));
  const shown = await page.isVisible("#toc");
  if (inRendered && shown)
    pass("8c toggle outside Rendered view jumps to Rendered with outline shown");
  else
    fail("8c toggle outside Rendered view jumps to Rendered with outline shown",
      `inRendered=${inRendered} shown=${shown}\n      errors: ${errors.join(" | ")}`);
  await ctx.close();
}

// ---- 9. Context menu (reload / copy / paste / select all) ----
{
  // ?reload=1 gives the document a path and wires a fake disk (the tauri-core
  // mock serves read_file from window.__MOCK_DISK__), so reload-from-disk is
  // testable without a real Tauri backend.
  const { page } = await newPage("?reload=1");
  const menu = page.locator("#ctxmenu");
  const item = (label) => page.locator(`#ctxmenu .ctx-item`, { hasText: label });

  // 9a: right-click in the source pane opens the menu with all four items.
  await page.locator("#raw").click();
  await page.locator("#raw").click({ button: "right" });
  if (!(await menu.isVisible())) fail("9a context menu visible", "#ctxmenu did not open");
  else {
    const labels = await page.locator("#ctxmenu .ctx-item").allInnerTexts();
    const want = ["Reload from disk", "Copy", "Paste", "Select all"];
    if (JSON.stringify(labels) !== JSON.stringify(want))
      fail("9a menu items", `got [${labels}]`);
    else pass("9a context menu opens on right-click with reload/copy/paste/select all");
  }

  // Escape closes it.
  await page.keyboard.press("Escape");
  await page.waitForTimeout(100);
  if (await menu.isVisible()) fail("9b escape closes menu", "#ctxmenu still visible");
  else pass("9b Escape closes the context menu");

  // 9c: Reload from disk re-reads the fake file, replacing local edits.
  await page.locator("#raw").click();
  await page.keyboard.type(" more");
  if (!(await state(page)).dirty) fail("9c setup", "doc not dirty after typing");
  await page.locator("#raw").click({ button: "right" });
  await item("Reload from disk").click();
  await page.waitForTimeout(300);
  const after = await state(page);
  if (after.raw !== "reloaded from disk") fail("9c reload", `raw = ${JSON.stringify(after.raw)}`);
  else if (after.dirty) fail("9c dirty", "still dirty after reload");
  else pass("9c reload-from-disk replaces content and clears dirty");

  // 9d: with a file path set, no menu item is disabled.
  await page.locator("#raw").click({ button: "right" });
  const dis = await page.locator("#ctxmenu .ctx-item").evaluateAll((els) =>
    els.map((el) => el.classList.contains("disabled"))
  );
  await page.keyboard.press("Escape");
  if (dis.some(Boolean)) fail("9d items enabled", `disabled flags ${dis}`);
  else pass("9d items enabled when file path exists");
}

// ---- 10. Tables: Tab between cells, round-trips keep the table -------------
{
  const { ctx, page, errors } = await newPage("?table=1");
  await page.click('button[title="Rendered view"]');
  const trCount = () => page.locator("#preview table tr").count();

  // 10a: Tab from the "apple" cell jumps to the Qty cell; typing appends there
  // and the table survives the debounced preview->source sync.
  await page.locator("#preview table td", { hasText: "apple" }).first().click();
  await page.keyboard.press("Tab");
  await page.keyboard.type("!");
  await page.waitForTimeout(400); // preview->source debounce is 200ms
  let s = await state(page);
  if (!/3!/.test(s.raw)) fail("10a tab moves between cells", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
  else if ((await page.locator("#preview table").count()) !== 1)
    fail("10a table survives sync", `tables gone\n      raw=${JSON.stringify(s.raw)}`);
  else pass("10a Tab jumps to the next cell and typing keeps the table");

  // 10b: Shift+Tab goes back; Tab walks to the last cell; Tab there appends a
  // fresh row with the caret in it — focus never leaves the pane.
  await page.keyboard.press("Shift+Tab"); // back into the apple cell
  await page.keyboard.press("Tab"); // -> 3!
  await page.keyboard.press("Tab"); // -> pear
  await page.keyboard.press("Tab"); // -> 5
  await page.keyboard.press("Tab"); // -> new row appended
  s = await state(page);
  if (s.active !== "preview") fail("10b setup", `focus left the pane: ${s.active}`);
  else if ((await trCount()) !== 4) fail("10b new row", `tr count = ${await trCount()}`);
  else {
    await page.keyboard.type("zz");
    await page.waitForTimeout(400);
    s = await state(page);
    if (!/zz/.test(s.raw)) fail("10b type into new row", `${dump(s)}`);
    else pass("10b Shift+Tab back, Tab appends a row and typing lands in it");
  }

  // 10c: blurring the pane flushes the round-trip — the table must still be a
  // GFM table in the source and still render as one.
  await page.evaluate(() => document.getElementById("preview").blur());
  await page.waitForTimeout(300);
  s = await state(page);
  if ((await page.locator("#preview table").count()) !== 1)
    fail("10c table renders after blur", `tables gone\n      raw=${JSON.stringify(s.raw)}`);
  else if (!/\|\s*---/.test(s.raw) || !s.raw.includes("apple") || !s.raw.includes("zz"))
    fail("10c table survives blur sync", `raw=${JSON.stringify(s.raw)}`);
  else pass("10c table survives the blur round-trip (GFM source, rendered HTML)");

  await ctx.close();
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
