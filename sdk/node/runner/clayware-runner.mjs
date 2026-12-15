#!/usr/bin/env node
// Clayware runner — lends your own computer's browser to your Clayware AI runs.
//
//   cd sdk/node/runner && npm install
//   CLAYWARE_RELAY=https://<project>.supabase.co/functions/v1/asset-relay \
//   CLAYWARE_SPACE=<Space id> node clayware-runner.mjs
//
// It announces itself to the Space through the asset relay (kind ai_agent,
// capability "browser"). Accept it in Clayware › Settings › Customize ›
// Connected assets; from then on, AI runs started by the person who accepted
// it may ask it to open, read and click pages. It asks the relay for work and
// answers; nothing on this computer is reachable from outside.
//
// The browser is Google Chrome with a profile of its own (~/.clayware/browser),
// visible on screen so you can watch what the AI does. It shares no cookies
// or logins with your everyday Chrome; sign in there only to sites you want
// the AI to see as you. Read-only by default: a page navigation that sends a
// form (anything but GET) is stopped. Start with --allow-writes to lift that.
// One exception, by design: a sign_in call carries a credential pair the
// server released for this page's origin alone; its submit on that origin
// is let through while the fill is armed, and the pair is held in memory
// only for the fill — never logged, never written anywhere.
//
// Options (environment or flags):
//   CLAYWARE_RELAY / --relay       the relay URL                       required
//   CLAYWARE_SPACE / --space       the Space id                        first run only
//   CLAYWARE_NAME  / --name        the runner's name (default: "<host>'s browser")
//   --headless                  no visible window
//   --no-live-view              turn off the live browser screen. By default
//                               the screen streams, unstored, to the person who
//                               accepted this runner, who may take exclusive
//                               control. Login pages are never sent.
//   --allow-writes              let pages submit forms
//   --browser chromium          use Playwright's bundled Chromium instead of Google Chrome
//   --isolated --shell          this runner is a disposable VM (e.g. a Vercel Sandbox):
//                               it also runs shell commands and reads/writes files.
//                               Never pass these on a computer someone works on.
//   --no-browser                machine-only: offer shell/files, never the browser.
//                               A server-provisioned workspace runs this way — it
//                               must never receive a person's browser calls (a
//                               sign-in among them), so the capability is not
//                               announced and the handlers are not even loaded.
//   CLAYWARE_TOKEN                 an asset token the server minted for this runner
//                               (a provisioned workspace's own identity). When
//                               set, it is used as-is: no first-run announce.
//   CLAYWARE_HOME                  where token and profile live (default ~/.clayware)

import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir, hostname, platform } from 'node:os';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };

const RELAY = (opt('relay') ?? process.env.CLAYWARE_RELAY ?? '').replace(/\/+$/, '');
const SPACE = opt('space') ?? process.env.CLAYWARE_SPACE ?? '';
const NAME = opt('name') ?? process.env.CLAYWARE_NAME ?? `${hostname().split('.')[0]}'s browser`;
// A machine registered before the rename keeps its token in ~/.alcon.
const HOME = process.env.CLAYWARE_HOME ?? (!existsSync(join(homedir(), '.clayware')) && existsSync(join(homedir(), '.alcon')) ? join(homedir(), '.alcon') : join(homedir(), '.clayware'));
const STATE = join(HOME, 'runner.json');
const PROFILE = join(HOME, 'browser');
const HEADLESS = flag('headless');
const BROWSER = opt('browser') ?? 'chrome';
const ISOLATED = flag('isolated');
const SHELL = ISOLATED && flag('shell');
const NO_BROWSER = flag('no-browser') || process.env.CLAYWARE_NO_BROWSER === '1';
const ENV_TOKEN = (process.env.CLAYWARE_TOKEN ?? '').trim();
/** Where shell commands run and relative file paths point. */
const WORKDIR = process.env.CLAYWARE_WORKDIR ?? join(HOME, 'work');
const ALLOW_WRITES = flag('allow-writes');
const LIVE_VIEW = !flag('no-live-view') && !NO_BROWSER;
const VERSION = '0.3.0';

const log = (...m) => console.error(`[clayware-runner ${new Date().toLocaleTimeString()}]`, ...m);
if (!RELAY) { log('CLAYWARE_RELAY (or --relay) is required'); process.exit(1); }
if (NO_BROWSER && !SHELL) { log('--no-browser only makes sense with --isolated --shell'); process.exit(1); }

const manifest = {
  runner: 'clayware-runner', version: VERSION, capabilities: SHELL ? (NO_BROWSER ? ['shell', 'files'] : ['browser', 'shell', 'files']) : ['browser'],
  host: hostname(), platform: platform(), read_only: !ALLOW_WRITES, headless: HEADLESS, isolated: ISOLATED, live_view: LIVE_VIEW,
};

function loadState() {
  try { return JSON.parse(readFileSync(STATE, 'utf8')); } catch { return null; }
}
function saveState(s) {
  mkdirSync(HOME, { recursive: true });
  writeFileSync(STATE, JSON.stringify(s, null, 2), { mode: 0o600 });
}

async function relay(path, body, token) {
  const res = await fetch(`${RELAY}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(json?.error?.message ?? `HTTP ${res.status}`); e.status = res.status; throw e; }
  return json;
}

async function announce() {
  const state = loadState();
  // A token the server minted for this runner (a provisioned
  // workspace): the asset already exists and is already accepted, so
  // the hello-with-token path is the whole announce. It is persisted
  // like any first-run token, so a restart reuses it.
  if (!state?.token && ENV_TOKEN) {
    const r = await relay('/hello', { token: ENV_TOKEN, name: NAME, kind: 'ai_agent', manifest });
    saveState({ token: ENV_TOKEN, asset_id: r.asset_id, space: r.space });
    log(`Connected as "${NAME}" (${r.status}).`);
    return ENV_TOKEN;
  }
  if (state?.token) {
    const r = await relay('/hello', { token: state.token, name: NAME, kind: 'ai_agent', manifest });
    log(`Connected as "${NAME}" (${r.status}).`);
    if (r.status !== 'active') log('Waiting to be accepted in Clayware › Settings › Customize › Connected assets.');
    return state.token;
  }
  if (!SPACE) { log('First run: CLAYWARE_SPACE (or --space) is required.'); process.exit(1); }
  const r = await relay('/hello', { space: SPACE, name: NAME, kind: 'ai_agent', manifest });
  saveState({ token: r.token, asset_id: r.asset_id, space: SPACE });
  log(`Announced "${NAME}" to the Space. Accept it in Clayware › Settings › Customize › Connected assets.`);
  return r.token;
}

// ── The browser ──────────────────────────────────────────────────────────────

let context;
let page;

async function browser() {
  if (page && !page.isClosed()) return page;
  if (!context) {
    mkdirSync(PROFILE, { recursive: true });
    context = await chromium.launchPersistentContext(PROFILE, {
      ...(BROWSER === 'chrome' ? { channel: 'chrome' } : {}), headless: HEADLESS, viewport: { width: 1280, height: 900 }, locale: 'ja-JP',
    });
    if (!ALLOW_WRITES) {
      // Read-only: a navigation that would send a form is stopped. Pages
      // still load and run their own scripts (searches that fetch data work).
      await context.route('**/*', (route) => {
        const req = route.request();
        if (req.isNavigationRequest() && req.method() !== 'GET' && req.method() !== 'HEAD') {
          // The one write a read-only runner lets through: a sign-in
          // submit on the credential's own origin, while a sign-in fill
          // is armed (see sign_in below). Origin-exact and time-boxed;
          // everything else is stopped as before.
          if (signInAllowance && Date.now() <= signInAllowance.until && originOfUrl(req.url()) === signInAllowance.origin) {
            return route.continue();
          }
          // Only the page's own submissions are worth a line; trackers in
          // hidden frames are stopped quietly.
          if (req.frame() === req.frame().page()?.mainFrame()) log(`Stopped a ${req.method()} to ${req.url()} (read-only)`);
          return route.abort('blockedbyclient');
        }
        return route.continue();
      });
    }
    context.on('close', () => { context = undefined; page = undefined; });
  }
  page = context.pages()[0] ?? await context.newPage();
  return page;
}

async function settle(p) {
  await p.waitForLoadState('domcontentloaded', { timeout: 15000 }).catch(() => {});
  await p.waitForLoadState('networkidle', { timeout: 4000 }).catch(() => {});
}

/** The canonical origin of a URL (scheme://host[:port], default port
 *  dropped, host lowercased — the URL parser's own rules, which are the
 *  server's normalize rules too). Null for anything not http(s). */
const originOfUrl = (u) => {
  try {
    const x = new URL(u);
    return x.protocol === 'http:' || x.protocol === 'https:' ? x.origin : null;
  } catch { return null; }
};

/** The asset token, once announced — wall reports ride it. */
let assetToken = null;

/** A sign-in fill in progress: { origin, until } while armed. The
 *  read-only route gate lets a submit through only for this origin,
 *  only until this moment. */
let signInAllowance = null;

const wallReportedAt = new Map();

/** Tell the Space a login wall stands on this origin (an asset event —
 *  the server raises the capture ask from the runner's reports).
 *  Best-effort and throttled: a wall is one fact per origin, not one
 *  per page read. */
function reportWall(origin) {
  if (!assetToken || !origin) return;
  const last = wallReportedAt.get(origin) ?? 0;
  if (Date.now() - last < 10 * 60_000) return;
  wallReportedAt.set(origin, Date.now());
  relay('/events', { events: [{ kind: 'login_wall', summary: `ログイン画面を検出: ${origin}`, payload: { origin } }] }, assetToken)
    .catch(() => {});
}

/** The page as the agent reads it: where it is, its text, its links. */
async function snapshot(p, note) {
  const data = await p.evaluate(() => {
    const clean = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
    const text = (document.body?.innerText ?? '').replace(/[ \t]+/g, ' ').replace(/\n{3,}/g, '\n\n').trim();
    const seen = new Set();
    const links = [];
    for (const a of document.querySelectorAll('a[href]')) {
      const label = clean(a.innerText || a.getAttribute('aria-label') || a.title);
      const href = a.href;
      if (!label || !href.startsWith('http') || seen.has(href)) continue;
      const r = a.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      seen.add(href);
      links.push({ text: label.slice(0, 80), href });
      if (links.length >= 150) break;
    }
    // A login wall: a password field a person could actually type
    // into. Reported as the page's own origin — a server-side fact
    // about where this browser stands, never anything the model said.
    let loginWall = null;
    if (location.protocol === 'http:' || location.protocol === 'https:') {
      for (const pw of document.querySelectorAll('input[type="password"]')) {
        const r = pw.getBoundingClientRect();
        const s = getComputedStyle(pw);
        if (r.width > 0 && r.height > 0 && s.display !== 'none' && s.visibility !== 'hidden' && !pw.disabled) { loginWall = location.origin; break; }
      }
    }
    return { title: document.title, text: text.slice(0, 20000), links, loginWall };
  });
  const { loginWall, ...rest } = data;
  if (loginWall) reportWall(loginWall);
  return { url: p.url(), ...rest, ...(loginWall ? { login_wall: loginWall } : {}), ...(note ? { note } : {}) };
}

async function clickText(p, text) {
  const candidates = [
    p.getByRole('link', { name: text }), p.getByRole('button', { name: text }), p.getByRole('tab', { name: text }),
    p.getByText(text, { exact: true }), p.getByText(text),
  ];
  for (const c of candidates) {
    const el = c.first();
    if (await el.count() > 0 && await el.isVisible().catch(() => false)) {
      await el.click({ timeout: 8000 });
      return true;
    }
  }
  return false;
}

async function fieldFor(p, field) {
  const candidates = [p.getByLabel(field), p.getByPlaceholder(field), p.getByRole('textbox', { name: field }), p.getByRole('searchbox', { name: field }), p.getByRole('combobox', { name: field })];
  for (const c of candidates) {
    const el = c.first();
    if (await el.count() > 0 && await el.isVisible().catch(() => false)) return el;
  }
  return null;
}

/** The first match of a locator a person could actually use. */
async function firstVisible(locator) {
  const n = await locator.count().catch(() => 0);
  for (let i = 0; i < n; i++) {
    const el = locator.nth(i);
    if (await el.isVisible().catch(() => false)) return el;
  }
  return null;
}

/** The page's password field: the current-password one when the page
 *  says which it is, else the (single, visible) password input. */
async function passwordField(p) {
  for (const sel of ['input[type="password"][autocomplete="current-password"]', 'input[type="password"]']) {
    const el = await firstVisible(p.locator(sel));
    if (el) return el;
  }
  return null;
}

/** The field a sign-in name goes in: the page's own username/email
 *  signals first, then the text input sharing the password's form. */
async function usernameField(p, passEl) {
  for (const sel of ['input[autocomplete="username"]', 'input[autocomplete="email"]', 'input[type="email"]']) {
    const el = await firstVisible(p.locator(sel));
    if (el) return el;
  }
  if (passEl) {
    const inForm = await firstVisible(p.locator('form').filter({ has: passEl }).locator('input[type="text"], input:not([type])'));
    if (inForm) return inForm;
  }
  return firstVisible(p.locator('input[type="text"]'));
}

/** Submit the login form: its own submit control when it has one,
 *  else Enter in the password field, which is how the form expects it. */
async function submitLogin(p, passEl) {
  const btn = await firstVisible(p.locator('form:has(input[type="password"]) :is(button[type="submit"], input[type="submit"])'));
  if (btn) { await btn.click({ timeout: 6000 }); return; }
  await passEl.press('Enter');
}

// ── The machine (only on an isolated runner) ─────────────────────────────────

const SHELL_TIMEOUT_MS = 40_000;
const MAX_OUT = 20_000;

/** Runs a bash command in the work directory; long work belongs in the background. */
function runShell(command, timeoutS) {
  return new Promise((done) => {
    const limit = Math.min(Math.max(Number(timeoutS) || 30, 1) * 1000, SHELL_TIMEOUT_MS);
    const child = spawn('bash', ['-lc', String(command)], { cwd: WORKDIR, env: process.env });
    let out = '', err = '';
    child.stdout.on('data', (d) => { if (out.length < MAX_OUT) out += d; });
    child.stderr.on('data', (d) => { if (err.length < MAX_OUT) err += d; });
    const timer = setTimeout(() => { child.kill('SIGKILL'); err += `\n(stopped after ${limit / 1000}s; run long work in the background with nohup … & and check on it)`; }, limit);
    child.on('close', (code) => { clearTimeout(timer); done({ exit_code: code, stdout: out.slice(0, MAX_OUT), stderr: err.slice(0, MAX_OUT), cwd: WORKDIR }); });
  });
}

const fileAt = (p) => resolve(WORKDIR, String(p ?? ''));

const MACHINE = {
  async shell({ command, timeout_s }) {
    await mkdir(WORKDIR, { recursive: true });
    return runShell(command, timeout_s);
  },
  async write_file({ path, content }) {
    const target = fileAt(path);
    await mkdir(dirname(target), { recursive: true });
    await writeFile(target, String(content ?? ''));
    return { path: target, bytes: Buffer.byteLength(String(content ?? '')) };
  },
  async read_file({ path }) {
    const target = fileAt(path);
    const text = await readFile(target, 'utf8');
    return { path: target, content: text.slice(0, 60_000), truncated: text.length > 60_000 };
  },
};

/** One screenshot small enough for the relay's result limit. */
async function computerShot(p) {
  let frame = await p.screenshot({ type: 'jpeg', quality: 42 });
  if (frame.length > 165_000) frame = await p.screenshot({ type: 'jpeg', quality: 24 });
  const size = p.viewportSize() ?? { width: 1280, height: 900 };
  return {
    url: p.url(), title: await p.title().catch(() => ''),
    width: size.width, height: size.height,
    text: `画面 ${size.width}×${size.height}。座標はこの画面のピクセルで指定する。`,
    links: [], screenshot_jpeg: frame.toString('base64'),
  };
}

/** Split the cursor: visible virtual cursors type into independent
 *  fields at the same time. One page has one real focus, so this is
 *  interleaved DOM input with real input/change events, not several
 *  operating-system mice. Order-dependent work stays sequential. */
async function parallelType(p, items) {
  return p.evaluate(async (rows) => {
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const layer = document.createElement('div');
    layer.dataset.clayCursors = '1';
    layer.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483647';
    document.body.append(layer);
    const jobs = rows.map((row, i) => {
      const hit = document.elementFromPoint(row.x, row.y);
      const el = hit?.closest('input,textarea,[contenteditable="true"]')
        ?? hit?.querySelector?.('input,textarea,[contenteditable="true"]');
      const cursor = document.createElement('div');
      cursor.textContent = String(i + 1);
      cursor.style.cssText = `position:absolute;left:${row.x}px;top:${row.y}px;width:20px;height:20px;margin:-2px 0 0 -2px;background:#111;color:#fff;border:2px solid #fff;border-radius:50% 50% 50% 4px;font:700 11px sans-serif;display:grid;place-items:center;box-shadow:0 1px 5px #0008`;
      layer.append(cursor);
      return { ...row, el, done: 0, ok: !!el && el.type !== 'password' };
    });
    const set = (el, value) => {
      if (el.isContentEditable) el.textContent = value;
      else {
        const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value);
      }
      el.dispatchEvent(new InputEvent('input', { bubbles: true, inputType: 'insertText' }));
    };
    for (const j of jobs) if (j.ok) set(j.el, '');
    const longest = Math.max(0, ...jobs.map((j) => [...j.text].length));
    for (let n = 1; n <= longest; n++) {
      for (const j of jobs) if (j.ok) set(j.el, [...j.text].slice(0, n).join(''));
      await sleep(18);
    }
    for (const j of jobs) if (j.ok) j.el.dispatchEvent(new Event('change', { bubbles: true }));
    setTimeout(() => layer.remove(), 1200);
    return jobs.map((j, i) => ({ cursor: i + 1, ok: j.ok, x: j.x, y: j.y }));
  }, items);
}

const BROWSER_TOOLS = {
  async open({ url }) {
    if (typeof url !== 'string' || !/^https?:\/\//.test(url)) throw new Error('url must start with http(s)://');
    const p = await browser();
    await p.goto(url, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await settle(p);
    return snapshot(p);
  },
  async read() {
    return snapshot(await browser());
  },
  async click({ text }) {
    const p = await browser();
    if (!(await clickText(p, String(text ?? '')))) return snapshot(p, `「${text}」が見つかりませんでした`);
    await settle(p);
    return snapshot(p);
  },
  async type({ field, text, submit }) {
    const p = await browser();
    const el = await fieldFor(p, String(field ?? ''));
    if (!el) return snapshot(p, `入力欄「${field}」が見つかりませんでした`);
    // Whether the field is a password field, detected from the DOM:
    // the server masks the step's text on this report, so a value
    // typed into one never lands in the run's record.
    const password_field = await el.evaluate((e) => e.type === 'password' || e.autocomplete === 'current-password' || e.autocomplete === 'new-password')
      .catch(() => false);
    await el.fill(String(text ?? ''));
    if (submit) { await el.press('Enter'); await settle(p); }
    return { ...(await snapshot(p)), password_field };
  },
  /**
   * Sign in with a pair the server released for this page's origin.
   * The input is { origin, pair }: the origin the server resolved
   * from this browser's own report, and the pair, which exists in
   * this process only for this fill. Every refusal is a result, not
   * a throw, and no result, log or error ever carries the pair.
   */
  async sign_in({ origin, pair }) {
    const p = await browser();
    if (!pair || typeof pair.username !== 'string' || !pair.username || typeof pair.password !== 'string' || !pair.password) {
      return { ...(await snapshot(p)), signed_in: false, reason: 'no_pair' };
    }
    // The fill-time leg of the origin check: the page must still be
    // where the server resolved it. A moved page gets nothing typed.
    if (originOfUrl(p.url()) !== origin) {
      return { ...(await snapshot(p)), signed_in: false, reason: 'page_moved' };
    }
    const pass = await passwordField(p);
    const user = pass ? await usernameField(p, pass) : null;
    if (!pass || !user) {
      return { ...(await snapshot(p)), signed_in: false, reason: 'no_form' };
    }
    signInAllowance = { origin, until: Date.now() + 60_000 };
    try {
      await user.fill(pair.username);
      await pass.fill(pair.password);
      await submitLogin(p, pass);
    } catch {
      // The error is swallowed on purpose: what went wrong is read
      // off the page below, and no machinery message on this path
      // may travel with what was typed.
      return { ...(await snapshot(p)), signed_in: false, reason: 'error' };
    } finally {
      signInAllowance = null;
    }
    await settle(p);
    const still = await passwordField(p);
    return { ...(await snapshot(p)), signed_in: !still, ...(still ? { reason: 'still_walled' } : {}) };
  },
  async computer(input) {
    const p = await browser();
    if (await passwordField(p).catch(() => null)) {
      throw new Error('ログイン画面はComputer Useの写真にしません。pc_sign_inを使ってください');
    }
    const x = Math.max(0, Math.min(3840, Number(input.x) || 0));
    const y = Math.max(0, Math.min(2160, Number(input.y) || 0));
    let note = '';
    if (input.action === 'click') await p.mouse.click(x, y);
    else if (input.action === 'double_click') await p.mouse.dblclick(x, y);
    else if (input.action === 'type') await p.keyboard.type(String(input.text ?? '').slice(0, 4000));
    else if (input.action === 'key') await p.keyboard.press(String(input.key ?? 'Enter').slice(0, 60));
    else if (input.action === 'scroll') {
      if (input.x != null) await p.mouse.move(x, y);
      await p.mouse.wheel(0, Math.max(-5000, Math.min(5000, Number(input.delta_y) || 600)));
    } else if (input.action === 'drag') {
      await p.mouse.move(x, y); await p.mouse.down();
      await p.mouse.move(Number(input.to_x) || 0, Number(input.to_y) || 0, { steps: 12 });
      await p.mouse.up();
    } else if (input.action === 'wait') {
      await p.waitForTimeout(Math.min(10, Math.max(0, Number(input.seconds) || 1)) * 1000);
    } else if (input.action === 'parallel_type') {
      const items = (Array.isArray(input.items) ? input.items : []).slice(0, 12).map((i) => ({
        x: Math.max(0, Math.min(3840, Number(i.x) || 0)),
        y: Math.max(0, Math.min(2160, Number(i.y) || 0)),
        text: String(i.text ?? '').slice(0, 2000),
      }));
      if (!items.length) throw new Error('parallel_type needs items');
      const done = await parallelType(p, items);
      note = `並列入力: ${done.filter((d) => d.ok).length}/${done.length}項目 ${JSON.stringify(done)}`;
    } else if (input.action !== 'screenshot') throw new Error('unknown computer action');
    if (input.action !== 'screenshot') await settle(p);
    if (await passwordField(p).catch(() => null)) {
      return { url: p.url(), title: await p.title().catch(() => ''), text: 'ログイン画面に着きました。写真は返しません。pc_sign_inを使ってください。', links: [] };
    }
    return { ...(await computerShot(p)), ...(note ? { note } : {}) };
  },
  async back() {
    const p = await browser();
    await p.goBack({ waitUntil: 'domcontentloaded', timeout: 15000 }).catch(() => {});
    await settle(p);
    return snapshot(p);
  },
};

// A machine-only runner (--no-browser) does not even carry the
// browser handlers: a call for one answers "unknown tool", and no
// Chrome is ever launched on a provisioned workspace.
const TOOLS = {
  ...(SHELL ? MACHINE : {}),
  ...(NO_BROWSER ? {} : BROWSER_TOOLS),
};

// ── Live view and takeover ───────────────────────────────────────────────

let liveCallId = null;
let capturing = false;
// A frame travels as one Realtime broadcast (256 KB at most), so it is kept
// under this many base64 characters; the relay drops a larger one.
const LIVE_FRAME_MAX_CHARS = 240_000;
// Load, not looks, sets the frame rate: every frame is one Edge invocation
// plus one Realtime broadcast, and the database behind them is small.
// 4fps still moves, at half the cost of 8. A failed frame (a 546 resource
// limit, a 504) pauses frames with exponential backoff instead of
// hammering a struggling server at frame rate; the work keeps going.
const LIVE_FRAME_EVERY_MS = 250;
let liveBackoffMs = 0;
let livePausedUntil = 0;
function noteLiveFailure() {
  liveBackoffMs = liveBackoffMs ? Math.min(liveBackoffMs * 2, 30000) : 2000;
  livePausedUntil = Date.now() + liveBackoffMs;
}
function noteLiveSuccess() { liveBackoffMs = 0; livePausedUntil = 0; }

async function sendLiveFrame(callId = liveCallId) {
  if (!LIVE_VIEW || !assetToken || !page || page.isClosed() || capturing || Date.now() < livePausedUntil) return;
  capturing = true;
  try {
    // A login page never leaves this computer, even with dots for a password.
    if (await passwordField(page).catch(() => null)) return;
    let frame = '';
    for (const quality of [55, 35, 20]) {
      frame = (await page.screenshot({ type: 'jpeg', quality })).toString('base64');
      if (frame.length <= LIVE_FRAME_MAX_CHARS) break;
    }
    if (frame.length > LIVE_FRAME_MAX_CHARS) return;
    const size = page.viewportSize() ?? { width: 1280, height: 900 };
    await relay('/live/frame', {
      call_id: callId, frame_jpeg: frame,
      url: page.url(), title: await page.title().catch(() => ''),
      width: size.width, height: size.height,
    }, assetToken);
    noteLiveSuccess();
  } catch { noteLiveFailure(); /* the work itself never fails because its picture did */ }
  finally { capturing = false; }
}

async function liveInput(input) {
  const p = await browser();
  const x = Math.max(0, Math.min(3840, Number(input.x) || 0));
  const y = Math.max(0, Math.min(2160, Number(input.y) || 0));
  if (input.kind === 'click') await p.mouse.click(x, y);
  else if (input.kind === 'type') await p.keyboard.type(String(input.text ?? '').slice(0, 2000));
  else if (input.kind === 'key') await p.keyboard.press(String(input.key ?? 'Enter').slice(0, 40));
  else if (input.kind === 'scroll') await p.mouse.wheel(0, Math.max(-5000, Math.min(5000, Number(input.deltaY) || 0)));
  else if (input.kind === 'navigate') {
    if (!/^https?:\/\//.test(String(input.url ?? ''))) throw new Error('url must start with http(s)://');
    await p.goto(String(input.url), { waitUntil: 'domcontentloaded', timeout: 30000 });
  } else throw new Error('unknown live input');
  await settle(p);
  return { url: p.url() };
}

let cdp = null;
let lastFrameAt = 0;
let sendingFrame = false;
let lastLiveState = '';
let lastLiveError = '';
// Lowered when a frame comes out too large; the next start uses it.
let screencastQuality = 50;

async function stopScreencast() {
  if (!cdp) return;
  const session = cdp;
  cdp = null;
  await session.send('Page.stopScreencast').catch(() => {});
  await session.detach().catch(() => {});
  log('Live video stopped.');
}

/** Moving video, only while the owner is watching: Chrome screencast,
 *  throttled to 4fps, latest frame only. A login page stops it. Says
 *  whether the owner is watching, or that asking failed. */
async function syncScreencast() {
  if (!LIVE_VIEW || !assetToken || !page || page.isClosed()) { await stopScreencast(); return 'idle'; }
  try {
    if (await passwordField(page).catch(() => null)) { await stopScreencast(); return 'idle'; }
    const state = await relay('/live/state', {}, assetToken);
    const liveState = `watching=${!!state.watching} controlled=${!!state.controlled}`;
    if (liveState !== lastLiveState) { lastLiveState = liveState; log(`Live state: ${liveState}.`); }
    if (!state.watching && !state.controlled) { await stopScreencast(); return 'idle'; }
    if (cdp) return 'watching';
    cdp = await context.newCDPSession(page);
    cdp.on('Page.screencastFrame', async ({ data, sessionId, metadata }) => {
      await cdp?.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
      if (data.length > LIVE_FRAME_MAX_CHARS) {
        screencastQuality = Math.max(20, screencastQuality - 10);
        void stopScreencast();
        return;
      }
      const now = Date.now();
      if (sendingFrame || now - lastFrameAt < LIVE_FRAME_EVERY_MS || now < livePausedUntil) return;
      lastFrameAt = now;
      sendingFrame = true;
      try {
        await relay('/live/frame', {
          call_id: liveCallId, frame_jpeg: data,
          url: page.url(), title: await page.title().catch(() => ''),
          width: Math.round(metadata?.deviceWidth ?? 1280),
          height: Math.round(metadata?.deviceHeight ?? 900),
        }, assetToken);
        noteLiveSuccess();
      } catch { noteLiveFailure(); /* a failed frame pauses the stream; it is never retried at frame rate */ }
      finally { sendingFrame = false; }
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg', quality: screencastQuality, maxWidth: 1280, maxHeight: 900, everyNthFrame: 1,
    });
    log('Live video started.');
    return 'watching';
  } catch (e) {
    const message = String(e?.message ?? e);
    if (message !== lastLiveError) { lastLiveError = message; log(`Live video unavailable: ${message}`); }
    await stopScreencast();
    return 'failed';
  }
}

// How long the live view waits before it asks the relay again: two seconds
// while the owner watches, five otherwise, and twice as long after
// each failure in a row (up to a minute), so a relay or database in trouble
// is not asked once a second on top of it.
const LIVE_WATCHING_MS = 2000;
const LIVE_IDLE_MS = 5000;
const LIVE_BACKOFF_MAX_MS = 60000;

function nextLiveCheck(outcome, failures) {
  if (outcome === 'failed') return Math.min(LIVE_IDLE_MS * 2 ** (failures - 1), LIVE_BACKOFF_MAX_MS);
  return outcome === 'watching' ? LIVE_WATCHING_MS : LIVE_IDLE_MS;
}

/** One question to the relay at a time: the next is asked only once the
 *  last has been answered. */
async function liveLoop() {
  let failures = 0;
  for (;;) {
    const outcome = await syncScreencast();
    failures = outcome === 'failed' ? failures + 1 : 0;
    await new Promise((r) => setTimeout(r, nextLiveCheck(outcome, failures)));
  }
}


// ── The loop ─────────────────────────────────────────────────────────────────

async function main() {
  let token = await announce();
  assetToken = token;
  log(`Read-only: ${!ALLOW_WRITES}. Live view: ${LIVE_VIEW}. Waiting for work…`);
  if (LIVE_VIEW) void liveLoop();
  let backoff = 1000;
  while (true) {
    try {
      const { call } = await relay('/calls/next', {}, token);
      backoff = 1000;
      if (!call) continue;
      const tool = call.tool === 'live_input' ? liveInput : TOOLS[call.tool];
      // A sign-in call's input carries the pair: it is never logged.
      log(call.tool === 'sign_in' ? 'sign_in' : `${call.tool} ${JSON.stringify(call.input).slice(0, 120)}`);
      try {
        if (!tool) throw new Error(`unknown tool: ${call.tool}`);
        const result = await tool(call.input ?? {});
        if (call.tool !== 'sign_in' && BROWSER_TOOLS[call.tool]) liveCallId = call.id;
        if (call.tool !== 'sign_in') await sendLiveFrame(call.tool === 'live_input' ? liveCallId : call.id);
        await relay(call.tool === 'live_input' ? `/live/${call.id}/result` : `/calls/${call.id}/result`, { ok: true, result }, token);
      } catch (e) {
        log(`  failed: ${e.message}`);
        await relay(call.tool === 'live_input' ? `/live/${call.id}/result` : `/calls/${call.id}/result`, { ok: false, error: e.message }, token).catch(() => {});
      }
    } catch (e) {
      if (e.status === 403) { log('This runner was revoked in Clayware. Stopping.'); process.exit(1); }
      if (e.status === 401) { log('The token is not known any more; announcing again.'); saveState({}); token = await announce(); assetToken = token; continue; }
      log(`Relay unreachable (${e.message}); retrying.`);
      await new Promise((r) => setTimeout(r, backoff));
      backoff = Math.min(backoff * 2, 30000);
    }
  }
}

process.on('SIGINT', async () => { await context?.close().catch(() => {}); process.exit(0); });
main();
