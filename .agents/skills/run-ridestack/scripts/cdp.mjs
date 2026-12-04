#!/usr/bin/env node
// Drives the Ridestack dev window over the Chrome DevTools Protocol (Node 22+, no dependency).
//
//   node .agents/skills/run-ridestack/scripts/cdp.mjs [--port <cdp port>] [--timeout 10000] <command> [args] [<command> [args]…]
//
// The port defaults to the window ridestack.mjs up started in this checkout (.ridestack-run/state.json), else 9222.
// Works the same from Bash, PowerShell or cmd: put code with quotes or $ in a file and use eval @file.js.
//
// Commands run in order over one connection:
//   ready                     wait (up to 90 s) for the window to be served and React to render
//   targets                   list the CDP targets (the DevTools window is one of them)
//   ui [sel]                  the visible window as text: open dialogs and menus first, then each control
//                             with its role, name (what text= takes), value and states; [sel] scopes it
//   eval <code | @file.js>    evaluate in the page (promises awaited), print the result
//   click <sel>               real mouse click at the element's centre (also dblclick, rclick, hover)
//   type <text>               insert text in the focused element (React inputs, CodeMirror)
//   fill <sel> <value>        click the field, select all, type the value ("" empties it)
//   key <combo>               press a key: Enter, Escape, Tab, ArrowDown, Control+a, Shift+Tab…
//   wait <sel>                wait until the element is visible; gone <sel>: until it isn't
//   text <sel>                print the element's visible text ("body" for the whole page)
//   shot <file.png>           capture the window (one on screen is brought to the front first)
//   crop <sel> <file.png>     capture one element: a smaller image, quicker to look at
//   sleep <ms>                pause
//   console <errors | all>    what the page logged since it loaded (errors and warnings, or all)
//   reload                    reload the page (main then closes every tab's connection)
//
// A selector <sel> is CSS, or text=Label (visible text, aria-label or title, exact),
// text*=part (contains, any case); parts joined by " >> " search inside the previous match:
//   '[role=dialog] >> text=Connect'. A text match resolves to its clickable ancestor
// (button, tab, menu item, link…), else it is clicked where it is. Lookups wait up to --timeout ms.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ARITY = {
  ready: 0, targets: 0, reload: 0, ui: 0,
  eval: 1, click: 1, dblclick: 1, rclick: 1, hover: 1, type: 1, key: 1,
  wait: 1, gone: 1, text: 1, shot: 1, sleep: 1, console: 1,
  fill: 2, crop: 2,
};
/** Commands whose next argument is theirs when it isn't a command. */
const OPTIONAL = new Set(['ui']);

const argv = process.argv.slice(2);
const running = runningWindow();
let port = Number(process.env.RIDESTACK_CDP_PORT ?? running?.port ?? 9222);
let timeout = 10_000;
const steps = [];
for (let i = 0; i < argv.length; ) {
  const a = argv[i];
  if (a === '--port') { port = Number(argv[i + 1]); i += 2; continue; }
  if (a === '--timeout') { timeout = Number(argv[i + 1]); i += 2; continue; }
  if (!(a in ARITY)) fail(`Unknown command "${a}". Commands: ${Object.keys(ARITY).join(', ')}.`);
  let n = ARITY[a];
  const next = argv[i + 1 + n];
  if (OPTIONAL.has(a) && next !== undefined && !(next in ARITY) && !next.startsWith('--')) n += 1;
  const args = argv.slice(i + 1, i + 1 + n);
  if (args.length < ARITY[a]) fail(`${a} needs ${ARITY[a]} argument(s).`);
  steps.push([a, args]);
  i += 1 + n;
}
if (steps.length === 0) fail('No command. Read the header of this file for the list.');

/**
 * The window ridestack.mjs started in this checkout, if it runs: its CDP port (it changes on restart),
 * whether it is on screen, and whether its animations run.
 */
function runningWindow() {
  try {
    const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
    const state = JSON.parse(readFileSync(resolve(root, '.ridestack-run/state.json'), 'utf8'));
    if (!state.running) return undefined;
    let port = state.cdpPort;
    try {
      // Chromium writes the port it listens on in its data folder.
      port = Number(readFileSync(resolve(state.appData, 'DevToolsActivePort'), 'utf8').split(/\r?\n/)[0]) || port;
    } catch { /* not written yet */ }
    // Runs started before these options had a visible window with its animations.
    return { port, onScreen: (state.options?.window ?? 'visible') === 'visible', motion: state.options?.motion ?? true };
  } catch {
    return undefined;
  }
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function listTargets() {
  const res = await fetch(`http://127.0.0.1:${port}/json/list`);
  return res.json();
}

/** The app's page: the window served by Vite, not the DevTools window. */
const isApp = (t) => t.type === 'page' && /^(http:\/\/localhost|http:\/\/127\.0\.0\.1|file:)/.test(t.url);

let ws = null;
let nextId = 0;
const pending = new Map();
const listeners = new Set();

async function connect(waitMs = 0) {
  if (ws) return;
  const deadline = Date.now() + waitMs;
  let target = null;
  for (;;) {
    try {
      target = (await listTargets()).find(isApp);
    } catch {
      target = null;
    }
    if (target || Date.now() >= deadline) break;
    await sleep(500);
  }
  if (!target) fail(`No Ridestack window on port ${port}. Is the app running with --remote-debugging-port=${port}?`);
  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((ok, ko) => {
    ws.onopen = ok;
    ws.onerror = () => ko(new Error(`Could not open ${target.webSocketDebuggerUrl}`));
  });
  ws.onmessage = (m) => {
    const msg = JSON.parse(m.data);
    if (msg.id && pending.has(msg.id)) {
      pending.get(msg.id)(msg);
      pending.delete(msg.id);
    } else if (msg.method) {
      for (const listener of listeners) listener(msg);
    }
  };
}

function send(method, params = {}) {
  return new Promise((ok, ko) => {
    const id = ++nextId;
    pending.set(id, (msg) => (msg.error ? ko(new Error(`${method}: ${msg.error.message}`)) : ok(msg.result)));
    ws.send(JSON.stringify({ id, method, params }));
  });
}

async function evaluate(expression) {
  const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error(d.exception?.description ?? d.text ?? JSON.stringify(d));
  }
  return r.result.value;
}

// In the page: what a selector names (elements), and whether an element is shown.
const LOOKUP = String.raw`
  const visible = (e) => {
    if (!(e instanceof Element) || e.getClientRects().length === 0) return false;
    const s = getComputedStyle(e);
    // Fluent draws checkboxes, radios and switches over a transparent input, which takes the clicks.
    return s.visibility !== 'hidden' && s.display !== 'none' && (Number(s.opacity) !== 0 || e.tagName === 'INPUT');
  };
  const norm = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
  // Spaces don't count: "Messages 35" is the tab whose text reads "Messages35".
  const squash = (s) => (s ?? '').replace(/\s+/g, '');
  // A text inside one of these resolves to it; any other text is clicked where it is.
  const CLICKABLE = 'button, a, label, summary, [role=button], [role=tab], [role=menuitem], [role=menuitemcheckbox], [role=menuitemradio], [role=option], [role=treeitem], [role=checkbox], [role=radio], [role=switch], [role=link]';
  const byText = (root, wanted, contains) => {
    const want = squash(contains ? wanted.toLowerCase() : wanted);
    const ok = (v) => {
      const n = squash(v);
      return n !== '' && (contains ? n.toLowerCase().includes(want) : n === want);
    };
    const hits = [];
    for (const e of root.querySelectorAll('*')) {
      if (!visible(e)) continue;
      const own = ok(e.getAttribute('aria-label')) || ok(e.getAttribute('title')) || ok(e.getAttribute('placeholder'));
      // textContent as written ("Soon"), innerText as shown (CSS may upper-case it).
      if (own || ok(e.textContent) || ok(e.innerText)) hits.push(e);
    }
    // The deepest match (no other match inside it), then its clickable ancestor.
    const deepest = hits.filter((e) => !hits.some((o) => o !== e && e.contains(o)));
    return deepest.map((e) => e.closest(CLICKABLE) ?? e);
  };
  const lookup = (selector) => {
    let roots = [document];
    for (const part of selector.split(' >> ').map((p) => p.trim())) {
      const found = [];
      for (const root of roots) {
        if (part.startsWith('text*=')) found.push(...byText(root, part.slice(6), true));
        else if (part.startsWith('text=')) found.push(...byText(root, part.slice(5), false));
        else found.push(...[...root.querySelectorAll(part)].filter(visible));
      }
      roots = [...new Set(found)];
      if (roots.length === 0) break;
    }
    return roots.filter((e) => e !== document);
  };`;

// Runs in the page: finds the element a selector names, or says what is visible instead.
const FIND = String.raw`(selector, scroll) => {
  ${LOOKUP}
  const el = lookup(selector)[0];
  if (!el) {
    const names = [...document.querySelectorAll('button, [role=tab], [role=menuitem], [role=treeitem], a, input')]
      .filter(visible)
      .map((e) => norm(e.getAttribute('aria-label') || e.innerText || e.getAttribute('placeholder') || e.type))
      .filter(Boolean);
    return { found: false, visible: [...new Set(names)].slice(0, 40) };
  }
  if (scroll) el.scrollIntoView({ block: 'center', inline: 'center' });
  const r = el.getBoundingClientRect();
  const tag = el.tagName.toLowerCase() + (el.getAttribute('role') ? '[role=' + el.getAttribute('role') + ']' : '');
  return {
    found: true, x: r.x + r.width / 2, y: r.y + r.height / 2,
    // The box in page coordinates, for crop.
    box: { x: r.x + scrollX, y: r.y + scrollY, width: r.width, height: r.height },
    desc: tag + ' "' + norm(el.innerText || el.getAttribute('aria-label') || '').slice(0, 60) + '"', text: el.innerText ?? '',
  };
}`;

// Runs in the page: the visible window (or the part a selector names) as an indented outline.
// Controls show their role, name, value and states; their own text is their name. Open dialogs,
// menus, tooltips and toasts (portals, after #root) come first.
const OUTLINE = String.raw`(scope, max) => {
  ${LOOKUP}
  const roots = scope ? lookup(scope) : [document.body];
  if (roots.length === 0) return null;
  const INPUT = { checkbox: 'checkbox', radio: 'radio', button: 'button', submit: 'button', reset: 'button', range: 'slider', search: 'searchbox', number: 'spinbutton' };
  const roleOf = (e) => {
    const explicit = e.getAttribute('role');
    if (explicit) return explicit.split(' ')[0];
    // The rows of Ridestack's virtual lists (react-window): messages, the sidebar's entities.
    if (e.hasAttribute('data-react-window-index')) return 'row';
    const t = e.tagName.toLowerCase();
    if (t === 'button') return 'button';
    if (t === 'a' && e.hasAttribute('href')) return 'link';
    if (t === 'input') return e.type === 'hidden' ? null : (INPUT[e.type] ?? 'textbox');
    if (t === 'textarea') return 'textbox';
    if (t === 'select') return 'combobox';
    if (/^h[1-6]$/.test(t)) return 'heading';
    if (t === 'dialog') return 'dialog';
    if (t === 'img') return e.getAttribute('alt') ? 'img' : null;
    if (t === 'tr') return 'row';
    if (t === 'table') return 'table';
    if (e.isContentEditable && !e.parentElement?.isContentEditable) return 'textbox';
    return null;
  };
  // One line each; inside, only what can itself be used (a row's checkbox, a tree item's children).
  const ITEM = new Set(['button', 'link', 'tab', 'menuitem', 'menuitemcheckbox', 'menuitemradio', 'option', 'checkbox', 'radio', 'switch', 'textbox', 'searchbox', 'combobox', 'spinbutton', 'slider', 'treeitem', 'row']);
  const SHOWN = new Set([...ITEM, 'heading', 'img', 'progressbar', 'tooltip', 'alert', 'status', 'columnheader']);
  // A line, then their contents indented: always, or only when they have a name.
  const GROUP = new Set(['dialog', 'alertdialog', 'menu', 'menubar', 'listbox', 'tablist', 'tabpanel', 'tree', 'grid', 'treegrid', 'table', 'toolbar']);
  const NAMED_GROUP = new Set(['list', 'navigation', 'region', 'complementary', 'main', 'banner', 'contentinfo', 'search', 'form', 'group', 'radiogroup']);
  const NESTED = new Set(['group', 'tree', 'treeitem', 'row', 'list', 'listbox', 'menu']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'TEMPLATE', 'NOSCRIPT', 'svg']);
  const shown = (e) => visible(e) || getComputedStyle(e).display === 'contents';
  // A label is its control's name: not read again.
  const named = (e) => e.tagName === 'LABEL' && e.control != null && visible(e.control);
  const cut = (s, n = 80) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
  const labelOf = (e) => {
    const aria = norm(e.getAttribute('aria-label'));
    if (aria) return aria;
    const by = e.getAttribute('aria-labelledby');
    if (by) {
      const t = norm(by.split(/\s+/).map((id) => document.getElementById(id)?.innerText ?? '').join(' '));
      if (t) return t;
    }
    if (e.labels?.length) {
      const t = norm([...e.labels].map((l) => l.innerText).join(' '));
      if (t) return t;
    }
    return '';
  };
  const ownText = (e) => {
    let t = '';
    for (const c of e.childNodes) {
      if (c.nodeType === 3) t += c.textContent;
      else if (c.nodeType === 1 && !NESTED.has(roleOf(c)) && c.getAttribute('aria-hidden') !== 'true' && visible(c)) t += ' ' + c.innerText;
    }
    return norm(t);
  };
  // The text outside the controls an element holds.
  const textBesides = (e) => {
    let t = '';
    for (const c of e.childNodes) {
      if (c.nodeType === 3) t += c.textContent;
      else if (c.nodeType !== 1 || SKIP.has(c.tagName) || c.getAttribute('aria-hidden') === 'true' || !shown(c) || ITEM.has(roleOf(c)) || named(c)) continue;
      else t += ' ' + (holds.has(c) ? textBesides(c) : c.innerText);
    }
    return norm(t);
  };
  // A row reads as its title, or its cells: "6 | order.created | Today 08:09:38 | 0".
  const rowName = (e) => {
    let cell = e;
    for (;;) {
      if (norm(cell.getAttribute('title'))) return norm(cell.getAttribute('title'));
      const kids = [...cell.children].filter(visible);
      if (kids.length !== 1) return kids.map((c) => norm(c.innerText)).filter(Boolean).join(' | ');
      cell = kids[0];
    }
  };
  const FIELD = new Set(['textbox', 'searchbox', 'spinbutton', 'slider']);
  const nameOf = (e, role) => {
    let n = labelOf(e);
    if (!n && role === 'row') n = rowName(e);
    if (!n && !FIELD.has(role)) n = ownText(e);
    if (!n) n = norm(e.getAttribute('title') || e.getAttribute('placeholder') || e.getAttribute('alt'));
    return cut(n);
  };
  const valueOf = (e, role) => {
    if (!FIELD.has(role) && role !== 'combobox') return '';
    let v = 'value' in e && typeof e.value === 'string' ? e.value : (e.isContentEditable ? e.innerText : '');
    if (role === 'combobox' && !v && e.tagName !== 'INPUT') v = e.innerText;
    if (e.type === 'password' && v) v = '•••';
    v = norm(v);
    return v ? ' = "' + cut(v, 60) + '"' : '';
  };
  const statesOf = (e) => {
    const a = (n) => e.getAttribute(n);
    const s = [];
    if (e.disabled || a('aria-disabled') === 'true') s.push('disabled');
    if (a('aria-selected') === 'true') s.push('selected');
    if (a('aria-current') && a('aria-current') !== 'false') s.push('current');
    const checked = e.type === 'checkbox' || e.type === 'radio' ? e.checked : a('aria-checked');
    if (checked === true || checked === 'true') s.push('checked');
    else if (checked === 'mixed') s.push('mixed');
    if (a('aria-pressed') === 'true') s.push('pressed');
    if (a('aria-expanded') === 'true') s.push('expanded');
    else if (a('aria-expanded') === 'false') s.push('collapsed');
    if (a('aria-invalid') === 'true') s.push('invalid');
    if (e === document.activeElement) s.push('focused');
    return s.length ? ' [' + s.join(', ') + ']' : '';
  };
  const line = (e, role) => {
    const n = nameOf(e, role);
    return role + (n ? ' "' + n + '"' : '') + valueOf(e, role) + statesOf(e);
  };
  // Elements holding a control somewhere inside: the others are read as one text.
  const holds = new Set();
  for (const e of document.querySelectorAll('*')) {
    const r = roleOf(e);
    if (!(SHOWN.has(r) || GROUP.has(r) || NAMED_GROUP.has(r))) continue;
    for (let p = e.parentElement; p && !holds.has(p); p = p.parentElement) holds.add(p);
  }
  // The controls inside an item.
  const inside = (e, out) => {
    for (const c of e.children) {
      if (SKIP.has(c.tagName) || c.getAttribute('aria-hidden') === 'true' || !shown(c)) continue;
      if (ITEM.has(roleOf(c))) out.push(node(c));
      else if (holds.has(c)) inside(c, out);
    }
    return out;
  };
  const node = (e) => {
    const role = roleOf(e);
    // A row that is only controls (a section header, the Overview button) is those controls.
    if (role === 'row' && !e.getAttribute('role') && !textBesides(e)) return { flat: inside(e, []) };
    if (ITEM.has(role)) return { text: line(e, role), kind: role, children: inside(e, []) };
    if (SHOWN.has(role)) return { text: line(e, role), kind: role, children: [] };
    const text = (t) => ({ text: 'text "' + cut(t) + '"', kind: 'text', children: [] });
    const children = [];
    if (holds.has(e)) {
      for (const c of e.childNodes) {
        if (c.nodeType === 3) {
          const t = norm(c.textContent);
          if (t) children.push(text(t));
        } else if (c.nodeType === 1 && !SKIP.has(c.tagName) && c.getAttribute('aria-hidden') !== 'true' && shown(c) && !named(c)) {
          children.push(...expand(c));
        }
      }
    } else {
      const t = norm(e.innerText);
      if (t) children.push(text(t));
    }
    const name = labelOf(e);
    if (GROUP.has(role) || (NAMED_GROUP.has(role) && name)) return { text: role + (name ? ' "' + cut(name) + '"' : ''), kind: role, children };
    return { flat: children };
  };
  const expand = (e) => {
    const n = node(e);
    return n.flat ?? [n];
  };
  let top = roots.flatMap(expand);
  if (!scope) {
    // Portals (dialogs, menus, tooltips, toasts) are after #root: they come first.
    const app = document.getElementById('root');
    const others = [...document.body.children].filter((c) => c !== app && !SKIP.has(c.tagName) && shown(c));
    top = [...others.flatMap(expand), ...(app ? expand(app) : [])];
  }
  const out = [];
  let more = 0;
  const print = (nodes, depth) => {
    for (let i = 0; i < nodes.length; i++) {
      // A long run of the same kind (rows, text) is cut after 20.
      let run = 1;
      while (i + run < nodes.length && nodes[i + run].kind === nodes[i].kind) run++;
      if (run > 25 && (i === 0 || nodes[i - 1].kind !== nodes[i].kind)) {
        print(nodes.slice(i, i + 20), depth);
        if (out.length < max) out.push('  '.repeat(depth) + '- … ' + (run - 20) + ' more ' + nodes[i].kind);
        i += run - 1;
        continue;
      }
      if (out.length >= max) { more++; continue; }
      out.push('  '.repeat(depth) + '- ' + nodes[i].text);
      print(nodes[i].children, depth + 1);
    }
  };
  print(top, 0);
  if (more) out.push('… ' + more + ' more line(s): scope it, ui "<selector>"');
  return out.join('\n');
}`;

async function find(selector, { scroll = true, wait = timeout } = {}) {
  const deadline = Date.now() + wait;
  for (;;) {
    const r = await evaluate(`(${FIND})(${JSON.stringify(selector)}, ${scroll})`);
    if (r.found) return r;
    if (Date.now() >= deadline) {
      fail(`Not found: ${selector}\nVisible controls: ${r.visible.join(' | ') || '(none)'}`);
    }
    await sleep(150);
  }
}

async function mouse(x, y, { button = 'left', clicks = 1, move = true } = {}) {
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  if (!move) return;
  for (let c = 1; c <= clicks; c++) {
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button, clickCount: c });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button, clickCount: c });
  }
}

const MODIFIERS = { Alt: 1, Control: 2, Ctrl: 2, Meta: 4, Shift: 8 };
const KEYS = {
  Enter: [13, '\r'], Escape: [27], Tab: [9], Backspace: [8], Delete: [46], Space: [32, ' '],
  ArrowUp: [38], ArrowDown: [40], ArrowLeft: [37], ArrowRight: [39],
  Home: [36], End: [35], PageUp: [33], PageDown: [34], F2: [113], F5: [116],
};

async function key(combo) {
  const parts = combo.split('+');
  const name = parts.pop();
  let modifiers = 0;
  for (const m of parts) {
    if (!(m in MODIFIERS)) fail(`Unknown modifier "${m}" in ${combo}.`);
    modifiers |= MODIFIERS[m];
  }
  let vk;
  let text;
  let code = name;
  let keyName = name === 'Space' ? ' ' : name;
  if (KEYS[name]) [vk, text] = KEYS[name];
  else if (name.length === 1) {
    vk = name.toUpperCase().charCodeAt(0);
    code = /[0-9]/.test(name) ? `Digit${name}` : `Key${name.toUpperCase()}`;
    text = modifiers & ~MODIFIERS.Shift ? undefined : name;
  } else fail(`Unknown key "${name}".`);
  if (modifiers & ~MODIFIERS.Shift) text = undefined;
  const base = { key: keyName, code, modifiers, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
  await send('Input.dispatchKeyEvent', { ...base, type: text ? 'keyDown' : 'rawKeyDown', ...(text ? { text, unmodifiedText: text } : {}) });
  await send('Input.dispatchKeyEvent', { ...base, type: 'keyUp' });
}

// The window ridestack.mjs started, unless --port names another one (npm run dev:debug's, on screen).
const ours = running !== undefined && port === running.port;
const onScreen = !ours || running.onScreen;
const motion = !ours || running.motion;

const FRAMES = 'new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))';

/**
 * After an action: React has rendered and the frame is painted. Without animations two frames are
 * enough; with them, a transition gets its time.
 */
async function settle() {
  if (motion) return sleep(150);
  // A click that reloads the page never answers: half a second at most.
  await Promise.race([evaluate(FRAMES), sleep(500)]).catch(() => undefined);
  await sleep(30);
}

async function capture(file, clip) {
  // A window on screen and behind others gives a stale frame: brought to the front first. One off
  // screen is never covered, and bringing it forward would take the user's focus.
  if (onScreen) {
    await send('Page.bringToFront');
    await sleep(250);
  }
  const r = await send('Page.captureScreenshot', { format: 'png', ...(clip ? { clip: { ...clip, scale: 1 } } : {}) });
  const path = resolve(file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(r.data, 'base64'));
  return path;
}

async function run(cmd, args) {
  switch (cmd) {
    case 'targets': {
      for (const t of await listTargets()) console.log(`${t.type.padEnd(8)} ${isApp(t) ? '*' : ' '} ${t.url}`);
      return;
    }
    case 'ready': {
      await connect(90_000);
      const deadline = Date.now() + 90_000;
      while (!(await evaluate(`document.readyState === 'complete' && (document.getElementById('root')?.childElementCount ?? 0) > 0`))) {
        if (Date.now() >= deadline) fail('The window did not render in 90 s.');
        await sleep(300);
      }
      console.log(`ready: ${await evaluate('document.title')}`);
      return;
    }
  }
  await connect();
  switch (cmd) {
    case 'eval': {
      const code = args[0].startsWith('@') ? readFileSync(resolve(args[0].slice(1)), 'utf8') : args[0];
      const v = await evaluate(code);
      console.log(typeof v === 'string' ? v : JSON.stringify(v, null, 1));
      return;
    }
    case 'click':
    case 'dblclick':
    case 'rclick':
    case 'hover': {
      const el = await find(args[0]);
      const opts = { hover: { move: false }, dblclick: { clicks: 2 }, rclick: { button: 'right' }, click: {} }[cmd];
      await mouse(el.x, el.y, opts);
      console.log(`${cmd} ${el.desc} at ${Math.round(el.x)},${Math.round(el.y)}`);
      await settle();
      return;
    }
    case 'type':
      await send('Input.insertText', { text: args[0] });
      await settle();
      return;
    case 'fill': {
      const el = await find(args[0]);
      await mouse(el.x, el.y);
      await key('Control+a');
      if (args[1] === '') await key('Backspace');
      else await send('Input.insertText', { text: args[1] });
      console.log(`fill ${el.desc}`);
      await settle();
      return;
    }
    case 'key':
      await key(args[0]);
      await settle();
      return;
    case 'wait': {
      const el = await find(args[0], { scroll: false });
      console.log(`found ${el.desc}`);
      return;
    }
    case 'gone': {
      const deadline = Date.now() + timeout;
      while ((await evaluate(`(${FIND})(${JSON.stringify(args[0])}, false)`)).found) {
        if (Date.now() >= deadline) fail(`Still visible after ${timeout} ms: ${args[0]}`);
        await sleep(150);
      }
      console.log(`gone ${args[0]}`);
      return;
    }
    case 'text': {
      const text = args[0] === 'body' ? await evaluate('document.body.innerText') : (await find(args[0], { scroll: false })).text;
      console.log(text.replace(/\n{3,}/g, '\n\n').trim());
      return;
    }
    case 'shot':
      console.log(`shot ${await capture(args[0])}`);
      return;
    case 'crop': {
      const el = await find(args[0]);
      console.log(`crop ${el.desc}: ${await capture(args[1], el.box)}`);
      return;
    }
    case 'ui': {
      const deadline = Date.now() + timeout;
      let outline;
      while ((outline = await evaluate(`(${OUTLINE})(${JSON.stringify(args[0] ?? null)}, 400)`)) === null) {
        if (Date.now() >= deadline) fail(`Not found: ${args[0]}`);
        await sleep(150);
      }
      console.log(outline || '(nothing visible)');
      return;
    }
    case 'sleep':
      await sleep(Number(args[0]));
      return;
    case 'console': {
      // The Console domain replays what the page logged since it loaded (errors and warnings
      // matter most: React's, the app's own console.error).
      const seen = [];
      const listener = (msg) => {
        if (msg.method === 'Console.messageAdded') seen.push(msg.params.message);
      };
      listeners.add(listener);
      await send('Console.enable');
      await sleep(400);
      await send('Console.disable');
      listeners.delete(listener);
      const wanted = args[0] === 'all' ? seen : seen.filter((m) => m.level === 'error' || m.level === 'warning');
      for (const m of wanted.slice(-50)) console.log(`[${m.level}] ${m.text.split('\n')[0].slice(0, 300)}${m.url ? `  (${m.url.replace(/^.*\/src\//, 'src/')}:${m.line})` : ''}`);
      console.log(`${wanted.length} of ${seen.length} message(s)${args[0] === 'all' ? '' : ' (errors and warnings; "console all" for every one)'}`);
      return;
    }
    case 'reload':
      await send('Page.reload');
      await sleep(500);
      while (!(await evaluate(`document.readyState === 'complete' && (document.getElementById('root')?.childElementCount ?? 0) > 0`).catch(() => false))) await sleep(300);
      console.log('reloaded');
      return;
  }
}

try {
  for (const [cmd, args] of steps) await run(cmd, args);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
} finally {
  ws?.close();
}
