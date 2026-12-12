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

async function newPage(query = "", waitSel = "#preview") {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errors = [];
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(BASE + query, { waitUntil: "networkidle" });
  await page.waitForSelector(waitSel);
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

// ---- 9. Context menu (reload / save as / copy / paste / select all) ----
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
    const want = ["Reload from disk", "Save As…", "Copy", "Paste", "Select all"];
    if (JSON.stringify(labels) !== JSON.stringify(want))
      fail("9a menu items", `got [${labels}]`);
    else pass("9a context menu opens on right-click with reload/save as/copy/paste/select all");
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

  // 9e: right-clicks in the rendered pane pass through to the native menu
  // (the only way to reach the spellchecker's suggestions), so the custom
  // menu must NOT open there.
  await page.click('button[title="Rendered view"]');
  await page.locator("#preview p").first().click({ button: "right" });
  await page.waitForTimeout(100);
  if (await menu.isVisible()) fail("9e native menu in rendered pane", "#ctxmenu opened over #preview");
  else pass("9e rendered-pane right-click leaves the native menu to the browser");

  // 9f: the toolbar reload button does the same job as the menu item.
  await page.click('button[title="Split view"]');
  await page.locator("#raw").click();
  await page.keyboard.type(" edited");
  await page.click('button[title="Reload from disk"]');
  await page.waitForTimeout(300);
  const re = await state(page);
  if (re.raw !== "reloaded from disk") fail("9f toolbar reload", `raw = ${JSON.stringify(re.raw)}`);
  else if (re.dirty) fail("9f toolbar reload dirty", "still dirty after reload");
  else pass("9f toolbar reload-from-disk button works");

  // 9g: without a file path the toolbar button is disabled.
  {
    const { ctx, page: plain } = await newPage();
    const b = plain.locator('button[title="Reload from disk"]');
    if (!(await b.isDisabled())) fail("9g reload disabled", "toolbar button enabled without a file path");
    else pass("9g reload-from-disk disabled for unsaved documents");
    await ctx.close();
  }

  // 9h: a cancelled Save As… writes nothing and leaves the document dirty.
  {
    const { ctx, page: plain } = await newPage();
    await plain.locator("#raw").click();
    await plain.keyboard.type(" edit");
    await plain.locator("#raw").click({ button: "right" });
    await plain.locator("#ctxmenu .ctx-item", { hasText: "Save As…" }).click();
    await plain.waitForTimeout(200); // dialog mock returns null (cancelled)
    const writes = await plain.evaluate(() => (window.__MOCK_INVOKES__ || []).filter((c) => c.cmd === "write_file"));
    const s = await state(plain);
    if (writes.length) fail("9h cancelled save-as", `write_file ran: ${JSON.stringify(writes)}`);
    else if (!s.dirty) fail("9h still dirty", "document not dirty after cancelled save-as");
    else pass("9h cancelled Save As… writes nothing and keeps the doc dirty");
    await ctx.close();
  }

  // 9i: Save As… writes to the picked path, updates the status bar and
  // enables reload-from-disk (the document now has a path).
  {
    const { ctx, page: plain, errors } = await newPage();
    await plain.evaluate(() => { window.__MOCK_SAVE_PATH__ = "C:\\fake\\as.md"; });
    await plain.locator("#raw").click();
    await plain.keyboard.type(" edit");
    await plain.locator("#raw").click({ button: "right" });
    await plain.locator("#ctxmenu .ctx-item", { hasText: "Save As…" }).click();
    await plain.waitForTimeout(300);
    const writes = await plain.evaluate(() => (window.__MOCK_INVOKES__ || []).filter((c) => c.cmd === "write_file"));
    const s = await state(plain);
    const sbPath = await plain.locator("#sbpath").innerText();
    const reDisabled = await plain.locator('button[title="Reload from disk"]').isDisabled();
    if (writes.length !== 1 || writes[0].args.path !== "C:\\fake\\as.md")
      fail("9i save-as path", `writes = ${JSON.stringify(writes)}`);
    else if (!/as\.md/.test(sbPath)) fail("9i status bar", `sbpath = ${JSON.stringify(sbPath)}`);
    else if (reDisabled) fail("9i reload enabled", "toolbar reload still disabled after save-as");
    else if (s.dirty) fail("9i saved", "still dirty after save-as");
    else pass("9i Save As… writes to the picked path, updates status bar, enables reload");
    if (errors.length) console.log(`      (9i console errors: ${errors.join(" | ")})`);
    await ctx.close();
  }

  // 9j: Ctrl+Shift+S is the keyboard Save As…
  {
    const { ctx, page: plain } = await newPage();
    await plain.evaluate(() => { window.__MOCK_SAVE_PATH__ = "C:\\fake\\kbd.md"; });
    await plain.locator("#raw").click();
    await plain.keyboard.type(" kbd");
    await plain.keyboard.press("Control+Shift+s");
    await plain.waitForTimeout(300);
    const writes = await plain.evaluate(() => (window.__MOCK_INVOKES__ || []).filter((c) => c.cmd === "write_file"));
    if (writes.length !== 1 || writes[0].args.path !== "C:\\fake\\kbd.md")
      fail("9j Ctrl+Shift+S", `writes = ${JSON.stringify(writes)}`);
    else pass("9j Ctrl+Shift+S triggers Save As…");
    await ctx.close();
  }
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

// ---- 11. Toolbar overflow: authoring area collapses into a Format dropdown ----
{
  const { ctx, page, errors } = await newPage();

  // 11a: narrow window — the bold→table area disappears behind the Format
  // button instead of being clipped off the left edge.
  await page.setViewportSize({ width: 560, height: 800 });
  await page.waitForTimeout(150);
  const fmtBtn = page.locator("#btnFormat");
  if (await page.isVisible("#fmtArea"))
    fail("11a narrow collapse", "#fmtArea still inline at 560px");
  else if (!(await fmtBtn.isVisible()))
    fail("11a narrow collapse", "#btnFormat not visible when collapsed");
  else pass("11a narrow window collapses the authoring area behind Format");

  // 11b: the dropdown lists every authoring button and closes after a pick.
  await fmtBtn.click();
  await page.waitForTimeout(50);
  const panelBtns = await page.locator("#fmtArea button").count();
  if (panelBtns !== 17) fail("11b dropdown contents", `expected 17 buttons, got ${panelBtns}`);
  else {
    // Bold from the dropdown still wraps typed text (caret kept via mousedown).
    // Clicking the preview closed the panel (click-away), so reopen it first.
    await caretAtEndOfLine(page, "plain words");
    await fmtBtn.click(); // reopen the panel
    await page.locator('#fmtArea button[title="Bold (Ctrl+B)"]').click();
    await page.keyboard.type("hi");
    await page.waitForTimeout(450);
    const s = await state(page);
    if (await page.isVisible("#fmtArea"))
      fail("11b panel closes on pick", "#fmtArea panel still open after clicking Bold");
    else if (!/<strong>hi<\/strong>/.test(s.html))
      fail("11b bold via dropdown", `${dump(s)}\n      errors: ${errors.join(" | ")}`);
    else pass("11b dropdown lists all 17 buttons; picking one runs it and closes");
  }

  // 11c: Escape closes the panel without acting.
  await fmtBtn.click();
  await page.keyboard.press("Escape");
  await page.waitForTimeout(50);
  if (await page.isVisible("#fmtArea")) fail("11c escape closes panel", "#fmtArea still open");
  else pass("11c Escape closes the Format dropdown");

  // 11d: widening the window restores the inline buttons.
  await page.setViewportSize({ width: 1400, height: 800 });
  await page.waitForTimeout(150);
  if (!(await page.isVisible("#fmtArea")))
    fail("11d restore inline", "#fmtArea still hidden at 1400px");
  else if (await fmtBtn.isVisible())
    fail("11d restore inline", "#btnFormat still visible at 1400px");
  else pass("11d widening the window restores the inline authoring area");

  await ctx.close();
}

// ---- 12. Home window: context menu on recent items ----
{
  const { ctx, page, errors } = await newPage("?home=1", ".recent-item");
  const menu = page.locator("#ctxmenu");

  // 12a: seeded recents render; right-click opens the Open/Remove menu.
  const items = page.locator(".recent-item");
  if ((await items.count()) !== 2) fail("12a seeded recents", `count = ${await items.count()}`);
  else {
    await items.first().click({ button: "right" });
    if (!(await menu.isVisible())) fail("12a menu visible", "#ctxmenu did not open on a recent item");
    else {
      const labels = await page.locator("#ctxmenu .ctx-item").allInnerTexts();
      const want = ["Open", "Remove from recents"];
      if (JSON.stringify(labels) !== JSON.stringify(want)) fail("12a menu items", `got [${labels}]`);
      else pass("12a right-click on a recent opens Open / Remove from recents");
    }
  }

  // 12b: Remove from recents drops the entry from the list and the store.
  await page.locator("#ctxmenu .ctx-item", { hasText: "Remove from recents" }).click();
  await page.waitForTimeout(100);
  const left = await page.locator(".recent-item .ri-name").allInnerTexts();
  const store = await page.evaluate(() => JSON.parse(localStorage.getItem("dm-recent") || "[]"));
  if (left.length !== 1 || left[0] !== "beta.md" || store.length !== 1)
    fail("12b remove", `items=${JSON.stringify(left)} store=${JSON.stringify(store)}`);
  else pass("12b Remove from recents drops the entry and re-renders the list");

  // 12c: Open invokes open_document with the entry's path.
  await page.locator(".recent-item").first().click({ button: "right" });
  await page.locator("#ctxmenu .ctx-item", { hasText: "Open" }).click();
  await page.waitForTimeout(200);
  const opens = await page.evaluate(() => (window.__MOCK_INVOKES__ || []).filter((c) => c.cmd === "open_document"));
  if (opens.length !== 1 || opens[0].args.path !== "C:\\fake\\beta.md")
    fail("12c open", `opens = ${JSON.stringify(opens)}\n      errors: ${errors.join(" | ")}`);
  else pass("12c Open invokes open_document with the recent's path");

  await ctx.close();
}

// ---- 13. Regression: clicking into the preview and away must not dirty ----
{
  const { ctx, page, errors } = await newPage("?roundtrip=1");
  const err = () => (errors.length ? `\n      errors: ${errors.join(" | ")}` : "");

  // 13a: focus the preview, click a neutral toolbar spot, change nothing.
  // The turndown round-trip normalizes "* bullet" -> "-   item" and
  // "---" -> "* * *", so an unconditional blur sync used to flip the doc
  // dirty (and rewrite the source pane) with zero edits.
  const s0 = await state(page);
  if (s0.dirty) fail("13a setup", `doc starts dirty${err()}`);
  else {
    await page.locator("#preview p", { hasText: "tail paragraph" }).first().click({ position: { x: 5, y: 5 } });
    await page.waitForTimeout(50);
    await page.locator(".tb-file").click();
    await page.waitForTimeout(400);
    const s1 = await state(page);
    if (s1.dirty) fail("13a false dirty", `clicking preview + toolbar dirtied the doc\n      raw=${JSON.stringify(s1.raw)}${err()}`);
    else if (s1.raw !== s0.raw)
      fail("13a source rewritten", `raw changed without edits\n      before=${JSON.stringify(s0.raw)}\n      after=${JSON.stringify(s1.raw)}${err()}`);
    else pass("13a clicking into the preview and away leaves the doc clean and untouched");
  }

  // 13b: a real edit still syncs on blur and dirties the doc.
  await caretAtEndOfLine(page, "tail paragraph");
  await page.keyboard.type("!");
  await page.locator(".tb-file").click(); // blur flushes the pending sync
  await page.waitForTimeout(400);
  const s2 = await state(page);
  if (!s2.dirty) fail("13b edit ignored", `typing then blurring stayed clean${err()}`);
  else if (!s2.raw.includes("tail paragraph!"))
    fail("13b edit not synced", `raw=${JSON.stringify(s2.raw)}${err()}`);
  else pass("13b typing in the preview still syncs on blur and marks the doc dirty");

  await ctx.close();
}

// ---- 14. Outline pane resize handle ----
{
  const { ctx, page, errors } = await newPage("?toc=1");
  const err = () => (errors.length ? `\n      errors: ${errors.join(" | ")}` : "");
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(100);

  const panesBox = await page.locator("#panes").boundingBox();
  const panesX = panesBox.x;
  const tocWidth = () =>
    page.locator("#toc").evaluate((el) => el.getBoundingClientRect().width);
  // Drag the outline handle so its left edge lands at the given x within #panes.
  const dragTo = async (x) => {
    const box = await page.locator("#tocDivider").boundingBox();
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(x, y, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(50);
  };
  const near = (a, b, tol = 3) => Math.abs(a - b) <= tol;

  // 14a: the handle only shows in Rendered view with the outline visible.
  const handleRendered = await page.isVisible("#tocDivider");
  await page.click('button[title="Split view"]');
  await page.waitForTimeout(50);
  const handleSplitHidden = !(await page.isVisible("#tocDivider"));
  await page.click('button[title="Raw view"]');
  await page.waitForTimeout(50);
  const handleRawHidden = !(await page.isVisible("#tocDivider"));
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(100);
  if (handleRendered && handleSplitHidden && handleRawHidden)
    pass("14a outline handle only visible in Rendered view with the outline shown");
  else
    fail("14a outline handle visibility",
      `rendered=${handleRendered} splitHidden=${handleSplitHidden} rawHidden=${handleRawHidden}${err()}`);

  // 14b: dragging widens and narrows the pane from its 220px default.
  const w0 = await tocWidth();
  await dragTo(panesX + w0 + 120);
  const w1 = await tocWidth();
  await dragTo(panesX + w0);
  const w2 = await tocWidth();
  if (!near(w0, 220) || !near(w1, w0 + 120) || !near(w2, w0))
    fail("14b outline resize by drag",
      `w0=${w0} w1=${w1} w2=${w2}${err()}`);
  else
    pass("14b dragging the outline handle resizes the pane");

  // 14c: the drag clamps to the min/max bounds.
  await dragTo(panesX - 200); // far left of the panes
  const wMin = await tocWidth();
  await dragTo(panesX + panesBox.width + 200); // far right
  const wMax = await tocWidth();
  const maxAllowed = Math.min(600, panesBox.width * 0.5);
  if (!near(wMin, 150) || !near(wMax, maxAllowed))
    fail("14c outline resize clamping",
      `wMin=${wMin} wMax=${wMax} maxAllowed=${maxAllowed}${err()}`);
  else
    pass("14c outline resize clamps to 150px min and max bounds");

  // 14d: the chosen width survives a window reload.
  await dragTo(panesX + 320);
  const wSaved = await tocWidth();
  if (!near(wSaved, 320)) fail("14d setup", `width before reload = ${wSaved}${err()}`);
  else {
    await page.reload();
    await page.waitForSelector("#tocDivider");
    await page.waitForTimeout(150);
    const wReload = await tocWidth();
    if (!near(wReload, 320))
      fail("14d width persistence", `width after reload = ${wReload}${err()}`);
    else
      pass("14d outline width persists across reloads");
  }

  await ctx.close();
}

// ---- 15. Click in empty rendered space appends at the end of the content ----
{
  const { ctx, page, errors } = await newPage("?empty=1");
  const err = () => (errors.length ? `\n      errors: ${errors.join(" | ")}` : "");

  // 15a: blank doc in Rendered view — the whole scroll area below the (tiny)
  // empty preview is dead space. Clicking it used to do nothing: no focus, no
  // caret, typing went nowhere. Now the caret lands at the end of the content
  // and typed input appends.
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(50);
  const box = await page.locator(".rendered-scroll").boundingBox();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 12);
  await page.waitForTimeout(50);
  const caretIn = await page.evaluate(() => {
    const pv = document.querySelector("#preview");
    const sel = window.getSelection();
    return document.activeElement === pv &&
      sel.rangeCount > 0 && pv.contains(sel.getRangeAt(0).startContainer);
  });
  const s0 = await state(page);
  if (!caretIn) fail("15a caret placement", `active=${s0.active} sel=${s0.selInfo}${err()}`);
  else if (s0.dirty) fail("15a click dirties doc", `doc dirty after an empty-space click${err()}`);
  else {
    await page.keyboard.type("hello");
    await page.waitForTimeout(350); // let the 200ms preview->source debounce fire
    const s1 = await state(page);
    if (!s1.raw.includes("hello"))
      fail("15a append", `typed text never reached the source\n      raw=${JSON.stringify(s1.raw)}${err()}`);
    else if (!s1.dirty)
      fail("15a append", `source updated but the doc is not dirty\n      raw=${JSON.stringify(s1.raw)}${err()}`);
    else pass("15a clicking empty rendered space in a blank doc places the caret and typing appends");
  }
  await ctx.close();
}

{
  const { ctx, page, errors } = await newPage();
  const err = () => (errors.length ? `\n      errors: ${errors.join(" | ")}` : "");

  // 15b: a doc with content ends well above the fold, so there is real dead
  // space below the last line. Clicking it must put the caret at the END of
  // the content (last block), not wherever the click landed — typing then
  // appends to the final paragraph. (The harness doc has no path, so it
  // starts dirty by design; the click must not CHANGE the doc state.)
  await page.click('button[title="Rendered view"]');
  await page.waitForTimeout(50);
  const sBefore = await state(page);
  const pt = await page.evaluate(() => {
    const sc = document.querySelector(".rendered-scroll");
    const md = document.querySelector("#preview");
    const scR = sc.getBoundingClientRect();
    const mdR = md.getBoundingClientRect();
    // 30px below the preview's bottom edge, clamped inside the scroll area.
    return { x: scR.x + scR.width / 2, y: Math.min(mdR.bottom + 30, scR.bottom - 8) };
  });
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(50);
  const s0 = await state(page);
  if (s0.raw !== sBefore.raw || s0.dirty !== sBefore.dirty)
    fail("15b click changed the doc",
      `empty-space click touched the doc\n      before raw=${JSON.stringify(sBefore.raw)} dirty=${sBefore.dirty}\n      after  raw=${JSON.stringify(s0.raw)} dirty=${s0.dirty} sel=${s0.selInfo}${err()}`);
  else {
    await page.keyboard.type(" appended");
    await page.waitForTimeout(350);
    const s1 = await state(page);
    if (!s1.raw.includes("Numbered here appended"))
      fail("15b append", `text did not append to the last block\n      raw=${JSON.stringify(s1.raw)}\n      sel=${s1.selInfo}${err()}`);
    else if (s1.raw === s0.raw)
      fail("15b append", `source unchanged after typing\n      raw=${JSON.stringify(s1.raw)}${err()}`);
    else pass("15b clicking below the last line appends typed input to the end of the content");
  }
  await ctx.close();
}

await browser.close();
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
