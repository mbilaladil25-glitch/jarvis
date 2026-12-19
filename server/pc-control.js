import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { DATA_DIR, PC_CONTROL_ENABLED, PC_CONTROL_TOKEN } from './config.js';
import { readJson, sendJson } from './http.js';
import { RESEARCH_UA, tidy, decodeEntities, stripTags, htmlToText, readLimitedText, wikiSearch, newsSearch } from './research-utils.js';
import {
  CLOSE_WINDOW_PS, SHOW_WINDOW_PS, FOCUS_WINDOW_PS, WAIT_WINDOW_GONE_PS, WINDOW_META_PS,
  CLIPBOARD_GET_PS, CLIPBOARD_SET_PS, APPS_PS, APP_LAUNCH_PS, CLOSE_PS,
  RUN_COMMAND_PS, suspendPowerScript,
} from './pc-scripts.js';

// Local-only, token-protected PC control for the Windows host.
// Native mouse, keyboard, screen and window work uses the prebuilt
// @nut-tree-fork/nut-js library. Windows built-ins handle clipboard, apps,
// closing, shell, terminal and power. It is never available on hosted Linux/Render.

const IS_WINDOWS = process.platform === 'win32';
const IS_HOSTED = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL);
const NUT_PACKAGE = '@nut-tree-fork/nut-js';
const MIN_TOKEN_LENGTH = 16;
const MAX_TEXT = 4000;
const require = createRequire(import.meta.url);

export const PC_ACTIONS = Object.freeze([
  'status', 'window', 'apps', 'app', 'close', 'type', 'keys', 'mouse',
  'browser', 'url', 'research', 'clipboard', 'screenshot', 'run', 'terminal', 'power',
]);

const CRITICAL_PROCESSES = new Set([
  'csrss', 'wininit', 'winlogon', 'lsass', 'services', 'smss', 'dwm', 'system', 'idle',
  'svchost', 'fontdrvhost', 'lsaiso', 'registry', 'memory compression',
  'explorer', 'applicationframehost', 'shellexperiencehost', 'startmenuexperiencehost',
  'searchhost', 'textinputhost',
]);

const BROWSER_LABELS = Object.freeze({ brave: 'Brave', chrome: 'Chrome', edge: 'Edge', firefox: 'Firefox' });
const BROWSER_ALIASES = Object.freeze({
  brave: 'brave', chrome: 'chrome', 'google chrome': 'chrome',
  edge: 'edge', 'microsoft edge': 'edge', firefox: 'firefox', 'mozilla firefox': 'firefox',
});
const BROWSER_TITLE_PATTERNS = Object.freeze({
  brave: /\bbrave\b/i,
  chrome: /\b(?:google )?chrome\b|\bchromium\b/i,
  edge: /\bmicrosoft edge\b|\bedge\b/i,
  firefox: /\bfirefox\b/i,
});
const WINDOW_ACTIONS = new Set(['focus', 'activate', 'close', 'minimize', 'maximize', 'restore', 'move', 'resize']);
const MOUSE_ACTIONS = new Set(['position', 'get_position', 'get', 'move', 'click', 'left_click', 'right_click', 'middle_click', 'double_click', 'down', 'up', 'scroll', 'drag']);
const BROWSER_ACTIONS = new Set([
  'navigate', 'new_tab', 'close_tab', 'reopen_tab', 'reload', 'hard_reload', 'back', 'forward',
  'find', 'new_window', 'incognito', 'downloads', 'history', 'zoom_in', 'zoom_out', 'zoom_reset',
  'scroll_down', 'scroll_up', 'fullscreen',
]);
const BROWSER_HOTKEYS = Object.freeze({
  new_tab: 'ctrl+t', close_tab: 'ctrl+w', reopen_tab: 'ctrl+shift+t', reload: 'f5',
  hard_reload: 'ctrl+shift+r', back: 'alt+left', forward: 'alt+right', find: 'ctrl+f',
  new_window: 'ctrl+n', downloads: 'ctrl+j', history: 'ctrl+h', zoom_in: 'ctrl+equal',
  zoom_out: 'ctrl+minus', zoom_reset: 'ctrl+0', fullscreen: 'f11',
  scroll_down: 'pagedown', scroll_up: 'pageup',
});

let nutChecked = false;
let nutPresent = false;
let nutPromise = null;
let generatedToken = '';
let researchPage = null;

class PcError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'PcError';
    this.status = status;
  }
}

const bad = (message) => new PcError(message, 400);
const notFound = (message) => new PcError(message, 404);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const clip = (value, max = 300) => {
  const s = String(value ?? '');
  return s.length > max ? `${s.slice(0, Math.max(0, max - 3))}...` : s;
};
const psB64 = (value) => Buffer.from(String(value ?? ''), 'utf8').toString('base64');

function hasNut() {
  if (!IS_WINDOWS) return false;
  if (nutChecked) return nutPresent;
  nutChecked = true;
  try {
    require.resolve(NUT_PACKAGE);
    nutPresent = true;
  } catch {
    nutPresent = false;
  }
  return nutPresent;
}

export function pcControlInfo() {
  if (!IS_WINDOWS) {
    return { available: false, enabled: false, platform: process.platform, reason: 'PC control works only on a Windows computer.' };
  }
  if (!PC_CONTROL_ENABLED) {
    return { available: false, enabled: false, platform: 'win32', reason: 'PC control is switched off on this server.' };
  }
  if (IS_HOSTED) {
    return { available: false, enabled: false, platform: 'win32', reason: 'PC control is disabled on hosted servers.' };
  }
  if (PC_CONTROL_TOKEN && PC_CONTROL_TOKEN.length < MIN_TOKEN_LENGTH) {
    return { available: false, enabled: true, platform: 'win32', reason: 'The PC control token must be at least 16 characters.' };
  }
  if (!hasNut()) {
    return { available: false, enabled: true, platform: 'win32', reason: 'The prebuilt PC control library is not installed. Run npm install on the PC.' };
  }
  return { available: true, enabled: true, platform: 'win32', reason: '' };
}

export function pcControlAvailable() {
  return pcControlInfo().available;
}

function pcToken() {
  if (PC_CONTROL_TOKEN) return PC_CONTROL_TOKEN.length >= MIN_TOKEN_LENGTH ? PC_CONTROL_TOKEN : '';
  if (generatedToken) return generatedToken;
  const tokenFile = path.join(DATA_DIR, 'jarvis-pc-token.txt');
  try {
    const saved = fs.readFileSync(tokenFile, 'utf8').trim();
    if (/^[a-f0-9]{32,}$/i.test(saved)) {
      generatedToken = saved;
      return generatedToken;
    }
  } catch {}
  generatedToken = randomBytes(24).toString('hex');
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.writeFileSync(tokenFile, `${generatedToken}\n`, { mode: 0o600 });
  } catch {}
  return generatedToken;
}

function isProxyRequest(req) {
  const h = req?.headers || {};
  return Boolean(
    h['x-forwarded-for'] || h['x-forwarded-host'] || h['x-real-ip'] || h['forwarded']
    || h.via || h['cf-connecting-ip'] || h['true-client-ip'],
  );
}

function isLoopbackRemote(req) {
  const remote = String(req?.socket?.remoteAddress || '');
  return remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
}

function hostName(req) {
  const raw = String(req?.headers?.host || '').trim();
  if (!raw) return '';
  try {
    return new URL(`http://${raw}`).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function isLoopbackHost(req) {
  const host = hostName(req);
  return host === 'localhost' || host === '127.0.0.1' || host === '[::1]' || host === '::1';
}

function sameOrigin(req) {
  const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return true;
  try {
    const host = String(req?.headers?.host || '').trim().toLowerCase();
    return Boolean(host) && new URL(origin).host.toLowerCase() === host;
  } catch {
    return false;
  }
}

function isLocalRequest(req) {
  return isLoopbackRemote(req) && !isProxyRequest(req) && isLoopbackHost(req) && sameOrigin(req);
}

function tokensMatch(given, expected) {
  if (!given || !expected) return false;
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorized(req) {
  const h = req?.headers || {};
  const auth = typeof h.authorization === 'string' ? h.authorization : '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() || '';
  const arck = typeof h['x-arck-token'] === 'string' ? h['x-arck-token'].trim() : '';
  const jarvis = typeof h['x-jarvis-token'] === 'string' ? h['x-jarvis-token'].trim() : '';
  return tokensMatch(bearer || arck || jarvis, pcToken());
}

function methodNotAllowed(res, allow) {
  res.writeHead(405, { allow, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
}

async function getNut() {
  const info = pcControlInfo();
  if (!info.available) throw new PcError(info.reason || 'PC control is not available on this server.', 503);
  if (!nutPromise) {
    nutPromise = import(NUT_PACKAGE).then((nut) => {
      try {
        nut.keyboard.config.autoDelayMs = 1;
        nut.mouse.config.autoDelayMs = 1;
      } catch {}
      try { nut.providerRegistry.getKeyboard().setKeyboardDelay(1); } catch {}
      try { nut.providerRegistry.getMouse().setMouseDelay(1); } catch {}
      return nut;
    }).catch(() => {
      nutPromise = null;
      throw new PcError('Could not load the prebuilt PC control library. Run npm install on the PC.', 503);
    });
  }
  return nutPromise;
}

function requireInt(value, name, min = -100000, max = 100000) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw bad(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

function optionalInt(value, fallback, min, max, name) {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw bad(`${name} must be a whole number between ${min} and ${max}.`);
  }
  return value;
}

function validateCwd(value) {
  if (value === undefined || value === null || value === '') return undefined;
  if (typeof value !== 'string' || value.length > 1000 || value.includes('\0')) throw bad('cwd must be a valid folder path.');
  const resolved = path.resolve(value);
  let stat;
  try { stat = fs.statSync(resolved); } catch { throw bad(`Working folder not found: ${clip(value, 120)}`); }
  if (!stat.isDirectory()) throw bad(`Working folder is not a folder: ${clip(value, 120)}`);
  return resolved;
}

// ---------- nut.js window, keyboard, mouse, screen, clipboard ----------

async function screenSize(nut) {
  const [width, height] = await Promise.all([nut.screen.width(), nut.screen.height()]);
  return { width, height };
}

function isMaximizedRegion(region, screen) {
  return region.width >= screen.width - 16 && region.height >= screen.height - 48;
}

async function describeWindow(w, screen, meta = null, includeProcess = false) {
  let title = '';
  let region = null;
  try {
    title = String(await w.title || '').trim();
    if (!title) return null;
    region = await w.region;
  } catch {
    return null;
  }
  const hwnd = String(w.windowHandle);
  if (meta?.minimized) {
    return {
      title: clip(title, 300),
      process: includeProcess ? (meta.process || '') : '',
      hwnd,
      minimized: true,
      maximized: false,
      x: meta.x,
      y: meta.y,
      width: meta.width,
      height: meta.height,
    };
  }
  if (!region || region.width < 80 || region.height < 40) return null;
  return {
    title: clip(title, 300),
    process: includeProcess ? (meta?.process || '') : '',
    hwnd,
    minimized: false,
    maximized: isMaximizedRegion(region, screen) || Boolean(meta?.maximized),
    x: Math.round(region.left),
    y: Math.round(region.top),
    width: Math.round(region.width),
    height: Math.round(region.height),
  };
}

async function listWindows(nut, limit = 100, { withProcess = false } = {}) {
  const [wins, screen, meta] = await Promise.all([
    nut.getWindows(),
    screenSize(nut),
    getWindowMeta().catch(() => null),
  ]);
  const out = [];
  for (const w of wins) {
    if (out.length >= limit) break;
    const entry = meta ? meta.get(String(w.windowHandle)) : null;
    if (meta && !entry) continue;
    const info = await describeWindow(w, screen, entry, withProcess);
    if (info) out.push(info);
  }
  return out;
}

async function findWindow(nut, query) {
  const q = String(query ?? '').trim();
  if (!q) throw bad('Give a window title or hwnd.');
  const qLower = q.toLowerCase();
  const screen = await screenSize(nut);
  const wins = await nut.getWindows();
  const meta = await getWindowMeta().catch(() => null);
  for (const w of wins) {
    if (String(w.windowHandle) !== q) continue;
    if (!meta || meta.get(q)) return w;
    // A minimized or cloaked window can be missing from the metadata snapshot.
    // Trust an explicit hwnd when the window still exists and has a title.
    try {
      const title = String(await w.title || '').trim();
      if (title) return w;
    } catch {}
    break;
  }
  let partial = null;
  for (const w of wins) {
    const entry = meta ? meta.get(String(w.windowHandle)) : null;
    if (meta && !entry) continue;
    const info = await describeWindow(w, screen, entry);
    if (!info) continue;
    const title = info.title.toLowerCase();
    if (title === qLower) return w;
    if (!partial && title.includes(qLower)) partial = w;
  }
  if (partial) return partial;
  throw notFound(`Window not found: ${clip(q, 80)}`);
}

async function activeWindowMatches(nut, w) {
  try {
    const active = await nut.getActiveWindow();
    return String(active.windowHandle) === String(w.windowHandle);
  } catch {
    return false;
  }
}

async function focusWindow(nut, w, message = 'Could not bring the window to the foreground; no keys were sent.') {
  let ok = true;
  try { ok = await w.focus(); } catch { ok = false; }
  if (ok !== false) {
    for (let i = 0; i < 5; i += 1) {
      await sleep(70);
      if (await activeWindowMatches(nut, w)) return;
    }
  }
  // Windows blocks SetForegroundWindow from background processes. Use the native
  // helper, which restores the window, attaches input and raises it without key taps.
  try { await focusWindowHandle(w.windowHandle); } catch {}
  for (let i = 0; i < 12; i += 1) {
    await sleep(90);
    if (await activeWindowMatches(nut, w)) return;
  }
  throw new PcError(message, 409);
}

const WINDOW_TARGET_RETRIES = 1;

function windowTarget(body) {
  if (body.window !== undefined && body.window !== null && typeof body.window !== 'string') {
    throw bad('window must be a window title or hwnd.');
  }
  if (body.title !== undefined && body.title !== null && typeof body.title !== 'string') {
    throw bad('title must be a window title.');
  }
  const hwnd = body.hwnd !== undefined && body.hwnd !== null ? String(body.hwnd).trim() : '';
  if (hwnd && !/^\d+$/.test(hwnd)) throw bad('hwnd must be a window handle number.');
  const title = typeof body.title === 'string' ? body.title.trim() : '';
  const windowTitle = typeof body.window === 'string' ? body.window.trim() : '';
  const query = hwnd || title || windowTitle;
  if (!query) return null;
  if (query.length > 300) throw bad('Window title is too long.');
  return query;
}

async function windowTargetForInput(nut, query) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const w = await findWindow(nut, query);
      const screen = await screenSize(nut);
      const info = await describeWindow(w, screen);
      if (!info) throw notFound(`Window not found: ${clip(query, 80)}`);
      return { w, info };
    } catch (err) {
      if (!(err instanceof PcError) || err.status !== 404 || attempt >= WINDOW_TARGET_RETRIES) throw err;
      await sleep(300);
    }
  }
}

async function focusTargetWindow(nut, query, message) {
  if (!query) return null;
  const target = await windowTargetForInput(nut, query);
  await focusWindow(nut, target.w, message);
  const screen = await screenSize(nut);
  const info = (await describeWindow(target.w, screen)) || target.info;
  return { w: target.w, info };
}

function modifierKey(nut, name) {
  const K = nut.Key;
  const n = String(name || '').toLowerCase();
  if (n === 'ctrl' || n === 'control' || n === 'strg') return K.LeftControl;
  if (n === 'alt') return K.LeftAlt;
  if (n === 'shift') return K.LeftShift;
  if (n === 'win' || n === 'windows' || n === 'cmd' || n === 'meta' || n === 'super') return K.LeftWin;
  return undefined;
}

function resolveKeyName(nut, rawName) {
  const K = nut.Key;
  const n = String(rawName || '').toLowerCase();
  if (/^[a-z]$/.test(n)) {
    const value = K[n.toUpperCase()];
    if (value !== undefined) return value;
  }
  if (/^[0-9]$/.test(n)) {
    const value = K[`Num${n}`];
    if (value !== undefined) return value;
  }
  if (/^f(?:[1-9]|1[0-9]|2[0-4])$/.test(n)) {
    const value = K[n.toUpperCase()];
    if (value !== undefined) return value;
  }
  const map = {
    enter: K.Enter, return: K.Enter, esc: K.Escape, escape: K.Escape, tab: K.Tab,
    space: K.Space, spacebar: K.Space, backspace: K.Backspace, back: K.Backspace,
    delete: K.Delete, del: K.Delete, insert: K.Insert, ins: K.Insert, home: K.Home, end: K.End,
    pageup: K.PageUp, pgup: K.PageUp, pagedown: K.PageDown, pgdn: K.PageDown,
    up: K.Up, down: K.Down, left: K.Left, right: K.Right,
    arrowup: K.Up, arrowdown: K.Down, arrowleft: K.Left, arrowright: K.Right,
    printscreen: K.Print, prtsc: K.Print, print: K.Print,
    capslock: K.CapsLock, caps_lock: K.CapsLock, numlock: K.NumLock, num_lock: K.NumLock,
    scrolllock: K.ScrollLock, scroll_lock: K.ScrollLock,
    plus: K.Equal, equal: K.Equal, '=': K.Equal, minus: K.Minus, '-': K.Minus,
    comma: K.Comma, ',': K.Comma, period: K.Period, '.': K.Period,
    slash: K.Slash, '/': K.Slash, backslash: K.Backslash, '\\': K.Backslash,
    semicolon: K.Semicolon, ';': K.Semicolon, quote: K.Quote, "'": K.Quote,
    grave: K.Grave, '`': K.Grave, leftbracket: K.LeftBracket, '[': K.LeftBracket,
    rightbracket: K.RightBracket, ']': K.RightBracket, menu: K.Menu,
    volumemute: K.AudioMute, mute: K.AudioMute, audio_mute: K.AudioMute,
    volumedown: K.AudioVolDown, volume_down: K.AudioVolDown, audio_vol_down: K.AudioVolDown,
    volumeup: K.AudioVolUp, volume_up: K.AudioVolUp, audio_vol_up: K.AudioVolUp,
    playpause: K.AudioPlay, play: K.AudioPlay, pause: K.AudioPause, stop: K.AudioStop,
    nexttrack: K.AudioNext, prevtrack: K.AudioPrev, next: K.AudioNext, prev: K.AudioPrev,
  };
  if (Object.prototype.hasOwnProperty.call(map, n) && map[n] !== undefined) return map[n];
  if (/^numpad[0-9]$/.test(n)) {
    const value = K[`NumPad${n.slice(-1)}`];
    if (value !== undefined) return value;
  }
  if (n === 'numpad_decimal' || n === 'numpaddecimal') return K.Decimal;
  if (n === 'numpad_add' || n === 'numpadadd') return K.Add;
  if (n === 'numpad_subtract' || n === 'numpadsubtract') return K.Subtract;
  if (n === 'numpad_multiply' || n === 'numpadmultiply') return K.Multiply;
  if (n === 'numpad_divide' || n === 'numpaddivide') return K.Divide;
  return undefined;
}

function parseKeySequence(nut, raw) {
  const source = String(raw ?? '').trim();
  if (!source) throw bad('Give a key or key combination, for example ctrl+l.');
  if (source.length > 200) throw bad('Key combination is too long.');
  const parts = source.split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length || parts.length > 8) throw bad('Give between 1 and 8 key combinations.');
  const combos = [];
  for (const part of parts) {
    const names = part.split('+').map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (!names.length) throw bad(`Invalid key combination: ${clip(part, 40)}`);
    const mods = [];
    const keys = [];
    for (const name of names) {
      const mod = modifierKey(nut, name);
      if (mod !== undefined) {
        if (!mods.includes(mod)) mods.push(mod);
        continue;
      }
      const key = resolveKeyName(nut, name);
      if (key === undefined) throw bad(`Unknown key: ${clip(name, 30)}`);
      keys.push(key);
    }
    if (keys.length !== 1) {
      throw bad(keys.length > 1
        ? `One key per combination, please. Use commas between combinations: ${clip(part, 40)}`
        : `Add a key after the modifier: ${clip(part, 40)}`);
    }
    combos.push([...mods, keys[0]]);
  }
  return combos;
}

async function sendKeySequence(nut, raw) {
  const combos = parseKeySequence(nut, raw);
  for (const combo of combos) {
    await nut.keyboard.type(...combo);
    await sleep(45);
  }
  return combos;
}

async function typeText(nut, text, { submit = false } = {}) {
  const value = String(text ?? '');
  let pasted = false;
  // Clipboard paste stays fast, keeps every character and supports Unicode and
  // long text. Plain and rich text clipboards are restored as text afterward. If
  // the clipboard holds binary data (for example an image or files), JARVIS leaves
  // it alone and types the keys instead.
  if (value) {
    let info = null;
    try { info = await readClipboardInfo(); } catch {}
    if (info && !info.hasBinary) {
      try {
        await writeClipboardText(value);
        await sleep(60);
        await nut.keyboard.type(nut.Key.LeftControl, nut.Key.V);
        // The keyboard library sends key combinations with internal delays, so wait
        // long enough for the paste to finish before restoring the old clipboard text.
        await sleep(1000);
        pasted = true;
      } catch {
        pasted = false;
      } finally {
        try { await writeClipboardText(info.text); } catch {}
      }
    }
  }
  if (!pasted && value) {
    const lines = value.split(/\r\n|\r|\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i]) await nut.keyboard.type(lines[i]);
      if (i < lines.length - 1) {
        await nut.keyboard.type(nut.Key.Enter);
        await sleep(20);
      }
    }
  }
  if (submit) await nut.keyboard.type(nut.Key.Enter);
  await sleep(40);
}

async function waitWindowClosedHandle(hwnd, timeoutMs = 1800) {
  const data = await runPs(WAIT_WINDOW_GONE_PS, {
    timeoutMs: timeoutMs + 5000,
    env: { JARVIS_ARG_HWND: String(hwnd), JARVIS_ARG_WAIT_MS: String(timeoutMs) },
  });
  return data.closed !== false;
}

async function windowAction(nut, body) {
  const action = String(body.windowAction || '').trim().toLowerCase();
  if (!action) throw bad('windowAction is required.');
  if (action === 'list') {
    const windows = await listWindows(nut, 100, { withProcess: true });
    return { ok: true, windows };
  }
  if (!WINDOW_ACTIONS.has(action)) throw bad('windowAction must be list, focus, activate, minimize, maximize, restore, close, move or resize.');
  const query = typeof body.title === 'string' && body.title.trim()
    ? body.title.trim()
    : (body.hwnd !== undefined && body.hwnd !== null ? String(body.hwnd).trim() : '');
  if (!query) throw bad('Give a window title or hwnd.');
  if (query.length > 300) throw bad('Window title is too long.');
  const screen = await screenSize(nut);
  const w = await findWindow(nut, query);
  const before = await describeWindow(w, screen);
  const title = before?.title || clip(query, 100);
  const current = async () => (await describeWindow(w, screen)) || before;

  if (action === 'focus' || action === 'activate') {
    await focusWindow(nut, w);
    return { ok: true, detail: `Focused ${title}`, window: await current() };
  }
  if (action === 'close') {
    await closeWindowHandle(w.windowHandle);
    if (!(await waitWindowClosedHandle(w.windowHandle))) {
      throw new PcError('The window did not close. It may be waiting for a save or confirmation dialog.', 409);
    }
    return { ok: true, detail: `Closed window: ${title}`, window: before };
  }
  if (action === 'minimize') {
    await showWindowHandle(w.windowHandle, 6);
    await sleep(220);
    let fallback = before;
    if (!fallback) {
      const entry = (await getWindowMeta().catch(() => null))?.get(String(w.windowHandle));
      fallback = { title, hwnd: String(w.windowHandle), process: entry?.process || '', x: entry?.x ?? 0, y: entry?.y ?? 0, width: entry?.width ?? 0, height: entry?.height ?? 0 };
    }
    return { ok: true, detail: `Minimized ${title}`, window: { ...fallback, minimized: true, maximized: false } };
  }
  if (action === 'maximize') {
    await showWindowHandle(w.windowHandle, 3);
    await sleep(220);
    return { ok: true, detail: `Maximized ${title}`, window: await current() };
  }
  if (action === 'restore') {
    await showWindowHandle(w.windowHandle, 9);
    await sleep(180);
    await focusWindow(nut, w);
    return { ok: true, detail: `Restored ${title}`, window: await current() };
  }
  if (action === 'move') {
    const x = requireInt(body.x, 'x', -10000, 10000);
    const y = requireInt(body.y, 'y', -10000, 10000);
    const ok = await w.move({ x, y });
    if (ok === false) throw new PcError('Could not move the window.', 500);
    await sleep(90);
    return { ok: true, detail: `Moved ${title}`, window: await current() };
  }
  const width = requireInt(body.width, 'width', 100, 10000);
  const height = requireInt(body.height, 'height', 100, 10000);
  const ok = await w.resize({ width, height });
  if (ok === false) throw new PcError('Could not resize the window.', 500);
  await sleep(90);
  return { ok: true, detail: `Resized ${title}`, window: await current() };
}

// ---------- Browser ----------

function envDir(name, fallback) {
  return process.env[name] || fallback;
}

function browserExecutables() {
  const pf = envDir('ProgramFiles', 'C:\\Program Files');
  const pf86 = envDir('ProgramFiles(x86)', 'C:\\Program Files (x86)');
  const local = envDir('LOCALAPPDATA', path.join(os.homedir(), 'AppData', 'Local'));
  return {
    brave: [
      path.join(pf, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(pf86, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
      path.join(local, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'),
    ],
    chrome: [
      path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
      path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    ],
    edge: [
      path.join(pf86, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(pf, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
      path.join(local, 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
    ],
    firefox: [
      path.join(pf, 'Mozilla Firefox', 'firefox.exe'),
      path.join(pf86, 'Mozilla Firefox', 'firefox.exe'),
      path.join(local, 'Mozilla Firefox', 'firefox.exe'),
    ],
  };
}

function normalizeBrowserKey(raw, { allowDefault = false } = {}) {
  const key = String(raw ?? '').trim().toLowerCase();
  if (allowDefault && (!key || key === 'default')) return 'default';
  const found = BROWSER_ALIASES[key];
  if (found) return found;
  throw bad('browser must be default, brave, chrome, edge or firefox.');
}

function whereExe(name) {
  try {
    const res = spawnSync('where.exe', [name], { encoding: 'utf8', windowsHide: true, timeout: 2500 });
    if (res.status === 0) {
      return String(res.stdout || '').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '';
    }
  } catch {}
  return '';
}

function findBrowserExe(key) {
  for (const candidate of browserExecutables()[key] || []) {
    try { if (fs.existsSync(candidate)) return candidate; } catch {}
  }
  return whereExe(key === 'edge' ? 'msedge.exe' : `${key}.exe`);
}

function spawnDetached(exe, args, { cwd, windowsHide = true } = {}) {
  try {
    const child = spawn(exe, args, { cwd, detached: true, stdio: 'ignore', windowsHide });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function launchBrowser(key) {
  const exe = findBrowserExe(key);
  if (!exe) throw bad(`${BROWSER_LABELS[key]} is not installed.`);
  if (!spawnDetached(exe, [], { windowsHide: false })) throw new PcError(`Could not open ${BROWSER_LABELS[key]}.`, 500);
}

async function findBrowserWindow(nut, preferred) {
  const [wins, screen] = await Promise.all([nut.getWindows(), screenSize(nut)]);
  for (const w of wins) {
    const info = await describeWindow(w, screen);
    if (!info) continue;
    const key = Object.keys(BROWSER_TITLE_PATTERNS).find((candidate) => BROWSER_TITLE_PATTERNS[candidate].test(info.title));
    if (!key) continue;
    if (preferred && preferred !== 'default' && key !== preferred) continue;
    return { w, key, title: info.title };
  }
  return null;
}

async function ensureBrowserWindow(nut, preferred) {
  let hit = await findBrowserWindow(nut, preferred);
  if (hit) return hit;
  let launchKey = preferred && preferred !== 'default' ? preferred : '';
  if (!launchKey) {
    launchKey = ['brave', 'chrome', 'edge', 'firefox'].find((k) => findBrowserExe(k)) || '';
    if (!launchKey) throw new PcError('No supported browser is installed.', 500);
  }
  launchBrowser(launchKey);
  for (let i = 0; i < 24; i += 1) {
    await sleep(250);
    hit = await findBrowserWindow(nut, preferred);
    if (hit) return hit;
  }
  throw new PcError(`Could not find or open the ${BROWSER_LABELS[launchKey]} window.`, 500);
}

function cleanUrlText(raw) {
  return String(raw ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, 4000);
}

function httpUrl(text) {
  let url;
  try { url = new URL(text); } catch { throw bad('That URL is not valid.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw bad('Only http and https links are allowed.');
  if (url.username || url.password) throw bad('Links with a username or password are not allowed.');
  return url.toString();
}

function normalizeNavigateTarget(raw) {
  const text = cleanUrlText(raw);
  if (!text) throw bad('Give a URL or search text to navigate.');
  if (/^https?:\/\//i.test(text)) return httpUrl(text);
  if (/^[a-z][a-z0-9+.-]*:/i.test(text)) throw bad('Only http and https links are allowed.');
  if (/^[\w-]+(?:\.[\w-]+)+(?:[/:?#].*)?$/i.test(text) && !/\s/.test(text)) return httpUrl(`https://${text}`);
  return `https://www.google.com/search?q=${encodeURIComponent(text)}`;
}

function validateOpenUrl(raw) {
  const text = cleanUrlText(raw);
  if (!text) throw bad('Give a URL to open.');
  return httpUrl(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`);
}

async function browserAction(nut, body) {
  const action = String(body.browserAction || '').trim().toLowerCase();
  if (!action) throw bad('browserAction is required.');
  if (!BROWSER_ACTIONS.has(action)) {
    throw bad(`browserAction must be ${[...BROWSER_ACTIONS].join(', ')}.`);
  }
  const preferred = normalizeBrowserKey(body.browser, { allowDefault: true });
  if (action === 'navigate') {
    const target = normalizeNavigateTarget(body.target);
    const hit = await ensureBrowserWindow(nut, preferred);
    await focusWindow(nut, hit.w, 'Could not focus the browser window; no keys were sent.');
    await sendKeySequence(nut, 'ctrl+l');
    await sleep(100);
    await typeText(nut, target, { submit: true });
    await sleep(120);
    return { ok: true, detail: `Navigated ${BROWSER_LABELS[hit.key]} to ${target}`, url: target, browser: hit.key };
  }
  const hit = await ensureBrowserWindow(nut, preferred);
  await focusWindow(nut, hit.w, 'Could not focus the browser window; no keys were sent.');
  let combo = BROWSER_HOTKEYS[action];
  if (action === 'incognito') combo = hit.key === 'firefox' ? 'ctrl+shift+p' : 'ctrl+shift+n';
  await sendKeySequence(nut, combo);
  return { ok: true, detail: `Browser: ${action.replace(/_/g, ' ')}`, browser: hit.key };
}

async function openUrlAction(body) {
  const url = validateOpenUrl(body.url);
  const preferred = normalizeBrowserKey(body.browser, { allowDefault: true });
  if (preferred !== 'default') {
    const exe = findBrowserExe(preferred);
    if (!exe) throw bad(`${BROWSER_LABELS[preferred]} is not installed.`);
    if (!spawnDetached(exe, [url], { windowsHide: false })) throw new PcError('Could not open the browser.', 500);
    return { ok: true, detail: `Opened ${url} in ${BROWSER_LABELS[preferred]}`, url, browser: preferred };
  }
  if (!spawnDetached('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: false })) {
    throw new PcError('Could not open the link in the default browser.', 500);
  }
  return { ok: true, detail: `Opened ${url}`, url, browser: 'default' };
}

// ---------- Research page reader ----------

function parseHtmlPage(html, baseUrl) {
  const raw = String(html || '');
  const { title, text } = htmlToText(raw);
  const links = [];
  const seenLinks = new Set();
  for (const match of raw.matchAll(/<a\b[^>]*?href\s*=\s*(?:"([^"]*)"|'([^']*)')[^>]*>([\s\S]*?)<\/a>/gi)) {
    const hrefRaw = decodeEntities(match[1] ?? match[2] ?? '').trim();
    if (!hrefRaw || hrefRaw.startsWith('#') || /^(?:javascript|mailto|tel|data):/i.test(hrefRaw)) continue;
    let resolved;
    try { resolved = new URL(hrefRaw, baseUrl); } catch { continue; }
    if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') continue;
    if (resolved.username || resolved.password) continue;
    const href = resolved.toString();
    if (seenLinks.has(href)) continue;
    seenLinks.add(href);
    const label = stripTags(match[3]).slice(0, 160) || href;
    links.push({ text: label, href });
    if (links.length >= 20) break;
  }
  return { title, text, links };
}

async function fetchResearchPage(rawUrl) {
  const url = validateOpenUrl(rawUrl);
  let res;
  try {
    res = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': RESEARCH_UA, accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,application/json;q=0.8', 'accept-language': 'en-US,en;q=0.9' },
      signal: AbortSignal.timeout(15000),
    });
  } catch {
    throw new PcError('That page did not answer.', 502);
  }
  if (!res.ok) {
    try { await res.body?.cancel?.(); } catch {}
    throw new PcError(`That page answered with HTTP ${res.status}.`, 502);
  }
  const ctype = String(res.headers.get('content-type') || '').toLowerCase();
  if (!/^(?:text\/html|application\/xhtml\+xml|text\/plain|application\/json|text\/xml|application\/xml)/.test(ctype)) {
    try { await res.body?.cancel?.(); } catch {}
    throw bad('That link is not a readable text page.');
  }
  const rawText = await readLimitedText(res, 1_500_000);
  const finalUrl = res.url || url;
  let title = '';
  let text = '';
  let links = [];
  if (ctype.includes('json')) {
    try { title = new URL(finalUrl).hostname; } catch { title = ''; }
    text = tidy(rawText);
  } else if (ctype.includes('html') || ctype.includes('xml')) {
    const parsed = parseHtmlPage(rawText, finalUrl);
    title = parsed.title;
    text = parsed.text;
    links = parsed.links;
  } else {
    text = tidy(rawText);
  }
  if (!text) throw new PcError('That page had no readable text.', 502);
  researchPage = { title: clip(title, 200), url: finalUrl, text: clip(text, 12000), links };
  return { ok: true, ...researchPage };
}

async function researchSearch(rawQuery) {
  const query = tidy(rawQuery).slice(0, 200);
  if (!query) throw bad('Give a search query.');
  const [wiki, news] = await Promise.all([
    wikiSearch(query, 5, { userAgent: 'JarvisAI/1.1 (local PC control)', snippetMax: 300 }),
    newsSearch(query, 5, { userAgent: RESEARCH_UA, sourceFallback: false, withDate: false, snippetMax: 240 }),
  ]);
  const newsResults = news.map((item) => ({
    title: item.title,
    url: item.url,
    snippet: [item.source, item.snippet].filter(Boolean).join(' - '),
  }));
  const seen = new Set();
  const results = [];
  for (const item of [...wiki, ...newsResults]) {
    if (!item.url || seen.has(item.url)) continue;
    seen.add(item.url);
    results.push(item);
  }
  if (!results.length) throw new PcError('No research results found.', 502);
  const links = results.slice(0, 12).map((item) => ({ text: clip(item.title, 160), href: item.url }));
  const text = results.slice(0, 8).map((item, i) => `${i + 1}. ${item.title}${item.snippet ? `\n   ${item.snippet}` : ''}\n   ${item.url}`).join('\n');
  researchPage = { title: `Search: ${query}`, url: '', text: clip(text, 12000), links };
  return { ok: true, ...researchPage };
}

async function researchAction(body) {
  const action = String(body.researchAction || '').trim().toLowerCase();
  if (!action) throw bad('researchAction is required.');
  if (action === 'open') return fetchResearchPage(body.url);
  if (action === 'search') return researchSearch(body.query);
  if (action === 'read') {
    if (!researchPage) throw bad('Open a page or search first.');
    return { ok: true, ...researchPage };
  }
  if (action === 'close') {
    researchPage = null;
    return { ok: true, detail: 'Research browser closed.' };
  }
  throw bad('researchAction must be open, search, read or close.');
}

// ---------- Clipboard, mouse, keyboard, screenshot ----------

async function clipboardAction(body) {
  const action = String(body.clipboardAction || '').trim().toLowerCase();
  if (action === 'get') {
    let info;
    try {
      info = await readClipboardInfo();
    } catch {
      throw new PcError('Could not read the clipboard. Try again after copying some text.', 500);
    }
    const text = info.text;
    return { ok: true, text: clip(text, 20000), hasNonText: info.hasNonText, detail: text ? 'Clipboard read' : 'Clipboard is empty or has no text' };
  }
  if (action === 'set' || action === 'clear') {
    const value = action === 'clear' ? '' : body.text;
    if (typeof value !== 'string') throw bad('text must be a string.');
    if (value.length > 20000) throw bad('Clipboard text must be 20000 characters or fewer.');
    if (value.includes('\0')) throw bad('Clipboard text contains a null character.');
    try {
      await writeClipboardText(value);
    } catch {
      throw new PcError('Could not write to the clipboard.', 500);
    }
    return { ok: true, detail: action === 'clear' ? 'Clipboard cleared' : 'Clipboard updated' };
  }
  throw bad('clipboardAction must be get, set or clear.');
}

async function mouseAction(nut, body) {
  const action = String(body.mouseAction || '').trim().toLowerCase();
  if (!action) throw bad('mouseAction is required.');
  if (!MOUSE_ACTIONS.has(action)) {
    throw bad('mouseAction must be position, move, click, left_click, right_click, middle_click, double_click, down, up, scroll or drag.');
  }
  const buttonName = body.button === undefined || body.button === null ? 'left' : String(body.button).trim().toLowerCase();
  if (!['left', 'right', 'middle'].includes(buttonName)) throw bad('button must be left, right or middle.');
  const button = { left: nut.Button.LEFT, right: nut.Button.RIGHT, middle: nut.Button.MIDDLE }[buttonName];
  const passive = action === 'position' || action === 'get_position' || action === 'get';
  const target = passive ? null : windowTarget(body);

  // Validate every input before focusing a window or moving the mouse.
  const hasX = body.x !== undefined && body.x !== null;
  const hasY = body.y !== undefined && body.y !== null;
  if (hasX !== hasY) throw bad('Give both x and y.');
  const given = hasX ? { x: requireInt(body.x, 'x'), y: requireInt(body.y, 'y') } : null;
  let drag = null;
  if (action === 'drag') {
    if (!given) throw bad('Give x and y for drag.');
    drag = {
      x: given.x,
      y: given.y,
      x2: requireInt(body.x2 ?? body.toX, 'x2'),
      y2: requireInt(body.y2 ?? body.toY, 'y2'),
    };
  }
  if (action === 'move' && !given && !target) throw bad('Give x and y for move.');
  let direction = '';
  let amount = 0;
  if (action === 'scroll') {
    direction = String(body.direction || 'down').trim().toLowerCase();
    if (!['up', 'down', 'left', 'right'].includes(direction)) throw bad('direction must be up, down, left or right.');
    amount = body.amount;
    if (amount === undefined || amount === null) {
      amount = body.delta !== undefined && body.delta !== null ? Math.abs(Number(body.delta)) : 3;
    }
    if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 1 || amount > 50) {
      throw bad('amount must be a whole number between 1 and 50.');
    }
  }

  if (passive) {
    const p = await nut.mouse.getPosition();
    return { ok: true, x: p.x, y: p.y, detail: `Mouse at ${p.x}, ${p.y}` };
  }
  const focused = target
    ? await focusTargetWindow(nut, target, 'Could not focus the target window; no mouse actions were sent.')
    : null;
  const offset = focused ? { x: focused.info.x, y: focused.info.y } : { x: 0, y: 0 };
  const center = focused
    ? { x: offset.x + Math.round(focused.info.width / 2), y: offset.y + Math.round(focused.info.height / 2) }
    : null;
  const position = given ? { x: given.x + offset.x, y: given.y + offset.y } : center;
  const placeMouse = async (pos) => {
    if (!pos) return;
    await nut.mouse.setPosition(pos);
    await sleep(30);
  };
  const where = focused?.info?.title ? ` in ${clip(focused.info.title, 80)}` : '';

  if (action === 'move') {
    const pos = position || given;
    if (!pos) throw bad('Give x and y for move.');
    await placeMouse(pos);
    return { ok: true, x: pos.x, y: pos.y, detail: `Moved mouse to ${pos.x}, ${pos.y}${where}` };
  }
  if (action === 'click' || action === 'left_click' || action === 'right_click' || action === 'middle_click' || action === 'double_click') {
    await placeMouse(position);
    let chosen = button;
    if (action === 'right_click') chosen = nut.Button.RIGHT;
    else if (action === 'middle_click') chosen = nut.Button.MIDDLE;
    else if (action === 'left_click') chosen = nut.Button.LEFT;
    if (action === 'double_click') await nut.mouse.doubleClick(chosen);
    else await nut.mouse.click(chosen);
    return { ok: true, detail: `Mouse ${action.replace(/_/g, ' ')}${where}` };
  }
  if (action === 'down' || action === 'up') {
    await placeMouse(position);
    if (action === 'down') await nut.mouse.pressButton(button);
    else await nut.mouse.releaseButton(button);
    return { ok: true, detail: `Mouse button ${action} (${buttonName})${where}` };
  }
  if (action === 'scroll') {
    await placeMouse(position);
    if (direction === 'up') await nut.mouse.scrollUp(amount);
    else if (direction === 'down') await nut.mouse.scrollDown(amount);
    else if (direction === 'right') await nut.mouse.scrollRight(amount);
    else await nut.mouse.scrollLeft(amount);
    return { ok: true, detail: `Scrolled ${direction} ${amount} step(s)${where}` };
  }
  if (action === 'drag' && drag) {
    const x = drag.x + offset.x;
    const y = drag.y + offset.y;
    const x2 = drag.x2 + offset.x;
    const y2 = drag.y2 + offset.y;
    await nut.mouse.setPosition({ x, y });
    await sleep(30);
    await nut.mouse.pressButton(button);
    try {
      for (let i = 1; i <= 10; i += 1) {
        const px = Math.round(x + ((x2 - x) * i) / 10);
        const py = Math.round(y + ((y2 - y) * i) / 10);
        await nut.mouse.setPosition({ x: px, y: py });
        await sleep(15);
      }
    } finally {
      await nut.mouse.releaseButton(button);
    }
    return { ok: true, x: x2, y: y2, detail: `Dragged from ${x}, ${y} to ${x2}, ${y2}${where}` };
  }
  throw bad('mouseAction must be position, move, click, left_click, right_click, middle_click, double_click, down, up, scroll or drag.');
}

async function takeScreenshot(nut, { format = 'png' } = {}) {
  const requested = String(format ?? 'png').trim().toLowerCase();
  if (!['png', 'jpg', 'jpeg'].includes(requested)) throw bad('format must be png or jpeg.');
  const isJpeg = requested === 'jpg' || requested === 'jpeg';
  const fileType = isJpeg ? nut.FileType.JPG : nut.FileType.PNG;
  let file = '';
  try {
    file = await nut.screen.capture(`jarvis-pc-shot-${randomUUID()}`, fileType, os.tmpdir());
    const buffer = fs.readFileSync(file);
    const [width, height] = await Promise.all([nut.screen.width(), nut.screen.height()]);
    return { buffer, mime: isJpeg ? 'image/jpeg' : 'image/png', format: isJpeg ? 'jpeg' : 'png', width, height };
  } finally {
    if (file) {
      try { fs.unlinkSync(file); } catch {}
    }
  }
}

function screenshotPayload(shot) {
  const base64 = shot.buffer.toString('base64');
  return {
    ok: true,
    format: shot.format,
    mime: shot.mime,
    width: shot.width,
    height: shot.height,
    bytes: shot.buffer.length,
    base64,
    dataUrl: `data:${shot.mime};base64,${base64}`,
    detail: 'Screenshot captured',
  };
}

async function typeAction(nut, body) {
  const text = typeof body.text === 'string' ? body.text : '';
  const submit = body.submit === true;
  const clear = body.clear === true;
  if (!text && !submit && !clear) throw bad('Give text to type.');
  if (text.length > MAX_TEXT) throw bad(`Text must be ${MAX_TEXT} characters or fewer.`);
  if (text.includes('\0')) throw bad('Text contains a null character.');
  const target = windowTarget(body);
  const focused = await focusTargetWindow(nut, target, 'Could not focus the target window; no text was typed.');
  if (clear) {
    await sendKeySequence(nut, 'ctrl+a');
    await sleep(40);
    await sendKeySequence(nut, 'backspace');
    await sleep(50);
  }
  await typeText(nut, text, { submit });
  const where = focused?.info?.title ? ` in ${clip(focused.info.title, 80)}` : ' into the focused window';
  return { ok: true, detail: submit ? `Typed${where} and pressed Enter` : `Typed${where}` };
}

async function keysAction(nut, body) {
  const raw = typeof body.keys === 'string' ? body.keys.trim() : '';
  if (!raw) throw bad('Give a key or key combination, for example ctrl+l.');
  const combos = parseKeySequence(nut, raw);
  const target = windowTarget(body);
  const focused = await focusTargetWindow(nut, target, 'Could not focus the target window; no keys were sent.');
  for (const combo of combos) {
    await nut.keyboard.type(...combo);
    await sleep(45);
  }
  const where = focused?.info?.title ? ` in ${clip(focused.info.title, 80)}` : '';
  return { ok: true, detail: `Pressed ${clip(raw, 80)}${where}` };
}

// ---------- PowerShell built-ins for apps, close, clipboard, shell, terminal, power ----------

function runProcess(exe, args, { cwd, env, timeoutMs = 15000, maxBuffer = 256 * 1024, windowsHide = true } = {}) {
  return new Promise((resolve) => {
    let child;
    try {
      child = spawn(exe, args, {
        cwd,
        env: { ...process.env, ...(env || {}) },
        windowsHide,
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch (err) {
      resolve({ code: -1, stdout: '', stderr: String(err?.message || err), timedOut: false });
      return;
    }
    const outChunks = [];
    const errChunks = [];
    let outSize = 0;
    let errSize = 0;
    let outTruncated = false;
    let errTruncated = false;
    let timedOut = false;
    let settled = false;
    let timer = null;

    const collect = (chunk, chunks, current, truncated) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (current >= maxBuffer) return { size: current, truncated: true };
      const room = maxBuffer - current;
      const part = buf.length > room ? buf.subarray(0, room) : buf;
      chunks.push(part);
      return { size: current + part.length, truncated: truncated || buf.length > room };
    };
    child.stdout?.on('data', (chunk) => {
      const next = collect(chunk, outChunks, outSize, outTruncated);
      outSize = next.size;
      outTruncated = next.truncated;
    });
    child.stderr?.on('data', (chunk) => {
      const next = collect(chunk, errChunks, errSize, errTruncated);
      errSize = next.size;
      errTruncated = next.truncated;
    });

    const finish = (code, extraErr = '') => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      const stdout = Buffer.concat(outChunks).toString('utf8');
      const stderr = Buffer.concat(errChunks).toString('utf8') || extraErr;
      resolve({
        code: typeof code === 'number' ? code : -1,
        stdout,
        stderr,
        timedOut,
        stdoutTruncated: outTruncated,
        stderrTruncated: errTruncated,
      });
    };

    timer = setTimeout(() => {
      timedOut = true;
      try { child.kill(); } catch {}
      if (IS_WINDOWS && child.pid) {
        try {
          spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore', timeout: 3000 });
        } catch {}
      }
    }, Math.max(100, timeoutMs));

    child.on('error', (err) => finish(-1, String(err?.message || err)));
    child.on('close', (code) => finish(code));
  });
}

function psEncoded(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function psArgs(script, { sta = false } = {}) {
  return ['-NoLogo', '-NoProfile', '-NonInteractive', ...(sta ? ['-Sta'] : []), '-ExecutionPolicy', 'Bypass', '-EncodedCommand', psEncoded(script)];
}

async function runPs(scriptBody, { env, timeoutMs = 15000, sta = false } = {}) {
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    "$ProgressPreference = 'SilentlyContinue'",
    'try {',
    scriptBody,
    'if ($null -eq $result) { $result = @{ ok = $true } }',
    "Write-Output ('JARVIS_JSON:' + ($result | ConvertTo-Json -Depth 6 -Compress))",
    '} catch {',
    "Write-Output ('JARVIS_JSON:' + (@{ ok = $false; error = [string]$_.Exception.Message } | ConvertTo-Json -Compress))",
    'exit 1',
    '}',
  ].join('\n');
  const run = await runProcess('powershell.exe', psArgs(script, { sta }), { env, timeoutMs, maxBuffer: 512 * 1024 });
  const lines = run.stdout.split(/\r?\n/).filter((line) => line.startsWith('JARVIS_JSON:'));
  let data = null;
  if (lines.length) {
    try { data = JSON.parse(lines[lines.length - 1].slice('JARVIS_JSON:'.length)); } catch {}
  }
  if (!data) {
    if (run.timedOut) throw new PcError('The Windows helper timed out.', 504);
    const firstErr = run.stderr.trim().split(/\r?\n/).find(Boolean) || '';
    throw new PcError(`The Windows helper failed${firstErr ? `: ${clip(firstErr, 200)}` : '.'}`, 500);
  }
  if (data.ok === false) throw new PcError(clip(String(data.error || 'The Windows helper failed.'), 400), 400);
  return data;
}

async function closeWindowHandle(hwnd) {
  const raw = String(hwnd ?? '').trim();
  if (!/^\d+$/.test(raw)) throw new PcError('Could not close this window.', 500);
  await runPs(CLOSE_WINDOW_PS, { timeoutMs: 8000, env: { JARVIS_ARG_HWND: raw } });
}

async function showWindowHandle(hwnd, cmd) {
  const raw = String(hwnd ?? '').trim();
  if (!/^\d+$/.test(raw)) throw new PcError('Could not change this window.', 500);
  await runPs(SHOW_WINDOW_PS, { timeoutMs: 8000, env: { JARVIS_ARG_HWND: raw, JARVIS_ARG_SHOW_CMD: String(cmd) } });
}

async function focusWindowHandle(hwnd) {
  const raw = String(hwnd ?? '').trim();
  if (!/^\d+$/.test(raw)) throw new PcError('Could not focus this window.', 500);
  const data = await runPs(FOCUS_WINDOW_PS, { timeoutMs: 8000, env: { JARVIS_ARG_HWND: raw } });
  return data.focused === true;
}

async function getWindowMeta() {
  const data = await runPs(WINDOW_META_PS, { timeoutMs: 12000 });
  const map = new Map();
  for (const item of Array.isArray(data.windows) ? data.windows : []) {
    const hwnd = String(item?.hwnd || '');
    if (!hwnd) continue;
    map.set(hwnd, {
      process: String(item?.process || '').toLowerCase(),
      minimized: item?.minimized === true,
      maximized: item?.maximized === true,
      x: Math.round(Number(item?.x) || 0),
      y: Math.round(Number(item?.y) || 0),
      width: Math.round(Number(item?.width) || 0),
      height: Math.round(Number(item?.height) || 0),
    });
  }
  return map;
}

async function readClipboardInfo() {
  const data = await runPs(CLIPBOARD_GET_PS, { timeoutMs: 8000, sta: true });
  return {
    text: String(data.text ?? ''),
    hasNonText: data.hasNonText === true,
    hasBinary: data.hasBinary === true,
  };
}

async function readClipboardText() {
  return (await readClipboardInfo()).text;
}

async function writeClipboardText(value) {
  await runPs(CLIPBOARD_SET_PS, { timeoutMs: 8000, sta: true, env: { JARVIS_ARG_TEXT_B64: psB64(value) } });
}

async function appsAction() {
  const data = await runPs(APPS_PS, { timeoutMs: 20000 });
  const apps = (Array.isArray(data.apps) ? data.apps : [])
    .filter((a) => a && a.name)
    .map((a) => ({ name: clip(a.name, 160), appId: clip(a.appId || a.name, 500) }))
    .slice(0, 300);
  return { ok: true, apps };
}

function cleanName(value, emptyMessage) {
  const name = typeof value === 'string' ? value.trim() : '';
  if (!name) throw bad(emptyMessage);
  if (name.length > 120) throw bad('App name is too long.');
  if (name.includes('\0')) throw bad('App name contains a null character.');
  return name;
}

async function appAction(body) {
  const name = cleanName(body.name, 'Give an app name to open.');
  if (body.args !== undefined && body.args !== null && typeof body.args !== 'string') throw bad('args must be a string.');
  const args = typeof body.args === 'string' ? body.args : '';
  if (args.length > 500) throw bad('App arguments are too long.');
  if (args.includes('\0')) throw bad('App arguments contain a null character.');
  const data = await runPs(APP_LAUNCH_PS, {
    timeoutMs: 25000,
    env: { JARVIS_ARG_NAME_B64: psB64(name), JARVIS_ARG_ARGS_B64: psB64(args) },
  });
  return { ok: true, detail: data.detail || `Opened ${name}`, app: name };
}

async function closeAction(body) {
  const name = cleanName(body.name, 'Give an app or window name to close.');
  const clean = name.replace(/\.exe$/i, '').trim().toLowerCase();
  if (CRITICAL_PROCESSES.has(clean)) throw bad('That is a protected Windows process and cannot be closed.');
  const data = await runPs(CLOSE_PS, {
    timeoutMs: 15000,
    env: { JARVIS_ARG_NAME_B64: psB64(name), JARVIS_ARG_FORCE: body.force === true ? '1' : '0' },
  });
  return { ok: true, detail: data.detail || `Closed ${name}`, closed: Number(data.closed) || 0 };
}

async function runAction(body) {
  const command = typeof body.command === 'string' ? body.command : '';
  if (!command.trim()) throw bad('Give a command to run.');
  if (command.length > 8000) throw bad('Command is too long.');
  if (command.includes('\0')) throw bad('Command contains a null character.');
  const cwd = validateCwd(body.cwd);
  const timeoutMs = optionalInt(body.timeoutMs, 30000, 1000, 120000, 'timeoutMs');
  const run = await runProcess(
    'powershell.exe',
    psArgs(RUN_COMMAND_PS),
    { cwd, env: { JARVIS_ARG_COMMAND_B64: psB64(command) }, timeoutMs, maxBuffer: 128 * 1024 },
  );
  const ok = !run.timedOut && run.code === 0;
  const output = [run.stdout.trim(), run.stderr.trim()].filter(Boolean).join('\n');
  let detail = output || (ok ? '(no output)' : `Command failed with exit code ${run.code}.`);
  if (run.timedOut) detail = `Command timed out after ${timeoutMs} ms.${output ? `\n${output}` : ''}`;
  const result = {
    ok,
    exitCode: run.code,
    stdout: clip(run.stdout.trim(), 60000),
    stderr: clip(run.stderr.trim(), 60000),
    timedOut: run.timedOut,
    detail: clip(detail, 12000),
  };
  if (!ok) result.error = run.timedOut ? `Command timed out after ${timeoutMs} ms.` : `Command exited with code ${run.code}.`;
  return result;
}

async function terminalAction(body) {
  const command = typeof body.command === 'string' ? body.command : '';
  if (command.length > 8000) throw bad('Command is too long.');
  if (command.includes('\0')) throw bad('Command contains a null character.');
  const cwd = validateCwd(body.cwd) || process.env.USERPROFILE || os.homedir();
  const encoded = command.trim() ? psEncoded(command.trim()) : '';
  const wt = whereExe('wt.exe');
  if (wt) {
    const args = ['new-tab', '--startingDirectory', cwd];
    if (encoded) args.push('powershell.exe', '-NoExit', '-EncodedCommand', encoded);
    if (!spawnDetached(wt, args, { cwd, windowsHide: false })) throw new PcError('Could not open Windows Terminal.', 500);
  } else {
    const args = ['-NoExit'];
    if (encoded) args.push('-EncodedCommand', encoded);
    if (!spawnDetached('powershell.exe', args, { cwd, windowsHide: false })) throw new PcError('Could not open PowerShell.', 500);
  }
  return { ok: true, detail: command.trim() ? 'Terminal opened with command' : 'Terminal opened', cwd };
}

function powerAction(body) {
  const action = String(body.powerAction || '').trim().toLowerCase();
  const allowed = ['lock', 'sleep', 'hibernate', 'restart', 'shutdown', 'signout'];
  if (!allowed.includes(action)) throw bad('powerAction must be lock, sleep, hibernate, restart, shutdown or signout.');
  if (['restart', 'shutdown', 'signout'].includes(action) && body.confirm !== true) {
    throw bad('Set confirm: true to restart, shut down or sign out.');
  }
  if (action === 'lock') {
    spawnDetached('rundll32.exe', ['user32.dll,LockWorkStation']);
    return { ok: true, detail: 'PC locked' };
  }
  if (action === 'sleep' || action === 'hibernate') {
    const mode = action === 'sleep' ? 'Suspend' : 'Hibernate';
    spawnDetached('powershell.exe', ['-NoLogo', '-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', suspendPowerScript(mode)]);
    return { ok: true, detail: action === 'sleep' ? 'PC sleeping' : 'PC hibernating' };
  }
  const shutdown = {
    restart: { args: ['/r', '/t', '0'], detail: 'Restarting PC' },
    shutdown: { args: ['/s', '/t', '0'], detail: 'Shutting down PC' },
    signout: { args: ['/l'], detail: 'Signing out' },
  }[action];
  spawnDetached('shutdown.exe', shutdown.args);
  return { ok: true, detail: shutdown.detail };
}

// ---------- Status and dispatch ----------

async function getStatus(nut) {
  let window = '';
  let windowsCount = 0;
  let screen = null;
  try {
    const active = await nut.getActiveWindow();
    window = clip(String(await active.title || '').trim(), 300);
  } catch {}
  try { windowsCount = (await listWindows(nut)).length; } catch {}
  try { screen = await screenSize(nut); } catch {}
  let username = '';
  try { username = os.userInfo().username; } catch {}
  return {
    ok: true,
    paired: true,
    local: true,
    platform: 'win32',
    engine: 'nut-js',
    controlVersion: '1.0',
    window,
    windowsCount,
    screen,
    hostname: os.hostname(),
    username,
    os: `${os.type()} ${os.release()}`,
    time: new Date().toISOString(),
    actions: [...PC_ACTIONS],
  };
}

async function dispatchAction(nut, body) {
  const action = String(body.action || '').trim().toLowerCase();
  if (!action) throw bad(`action is required. Valid actions: ${PC_ACTIONS.join(', ')}.`);
  if (action === 'status') return getStatus(nut);
  if (action === 'window') return windowAction(nut, body);
  if (action === 'apps') return appsAction();
  if (action === 'app') return appAction(body);
  if (action === 'close') return closeAction(body);
  if (action === 'type') return typeAction(nut, body);
  if (action === 'keys') return keysAction(nut, body);
  if (action === 'mouse') return mouseAction(nut, body);
  if (action === 'browser') return browserAction(nut, body);
  if (action === 'url') return openUrlAction(body);
  if (action === 'research') return researchAction(body);
  if (action === 'clipboard') return clipboardAction(body);
  if (action === 'screenshot') return screenshotPayload(await takeScreenshot(nut, { format: body.format }));
  if (action === 'run') return runAction(body);
  if (action === 'terminal') return terminalAction(body);
  if (action === 'power') return powerAction(body);
  throw bad(`Unknown PC action. Valid actions: ${PC_ACTIONS.join(', ')}.`);
}

async function routePc(req, res, route, method) {
  if (!isLocalRequest(req)) {
    sendJson(res, 403, { ok: false, needsPairing: false, error: 'PC control accepts local connections only, from this computer.' });
    return;
  }
  if (route === 'pc/tunnel') {
    if (method !== 'POST' && method !== 'GET') return methodNotAllowed(res, 'GET, POST');
    sendJson(res, 403, { ok: false, error: 'Remote PC links are disabled. PC control is local-only.' });
    return;
  }
  const info = pcControlInfo();
  if (route === 'pc/pair') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    if (!info.available) {
      sendJson(res, 503, { ok: false, error: info.reason || 'PC control is not available on this server.' });
      return;
    }
    const token = pcToken();
    if (!token) {
      sendJson(res, 503, { ok: false, error: 'The PC control token is not configured correctly.' });
      return;
    }
    const host = String(req.headers.host || '').trim();
    sendJson(res, 200, {
      ok: true,
      local: `http://${host}/api`,
      lan: '',
      token,
      loopbackOnly: true,
      note: 'Use this link and token in PC Control on this computer. Do not share the token.',
    });
    return;
  }
  if (route !== 'pc' && route !== 'pc/status' && route !== 'pc/screenshot') {
    sendJson(res, 404, { ok: false, error: 'PC route not found.' });
    return;
  }
  if (!info.available) {
    sendJson(res, 503, { ok: false, needsPairing: false, error: info.reason || 'PC control is not available on this server.' });
    return;
  }
  if (!authorized(req)) {
    sendJson(res, 401, { ok: false, needsPairing: true, error: 'PC control token missing or invalid. Pair from PC Control on this computer.' });
    return;
  }

  const nut = await getNut();

  if (route === 'pc/status') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    sendJson(res, 200, await getStatus(nut));
    return;
  }

  if (route === 'pc/screenshot') {
    if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, 'GET, POST');
    let options = {};
    let asJson = false;
    if (method === 'POST') {
      const body = await readJson(req, res, 32 * 1024);
      if (!body) return;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        sendJson(res, 400, { ok: false, error: 'Request body must be a JSON object.' });
        return;
      }
      options = { format: body.format };
      asJson = true;
    } else {
      const url = new URL(req.url || '/', 'http://localhost');
      options = { format: url.searchParams.get('format') || 'png' };
      asJson = ['1', 'true', 'yes'].includes(String(url.searchParams.get('json') || '').toLowerCase());
    }
    const shot = await takeScreenshot(nut, options);
    if (asJson) {
      sendJson(res, 200, screenshotPayload(shot));
      return;
    }
    res.writeHead(200, {
      'content-type': shot.mime,
      'content-length': shot.buffer.length,
      'cache-control': 'no-store, max-age=0',
      'content-disposition': `inline; filename="jarvis-screenshot.${shot.format === 'jpeg' ? 'jpg' : 'png'}"`,
      'x-content-type-options': 'nosniff',
    });
    res.end(shot.buffer);
    return;
  }

  // route === 'pc'
  if (method === 'GET' || method === 'HEAD') {
    sendJson(res, 200, await getStatus(nut));
    return;
  }
  if (method !== 'POST') return methodNotAllowed(res, 'GET, HEAD, POST');
  const body = await readJson(req, res, 128 * 1024);
  if (!body) return;
  if (typeof body !== 'object' || Array.isArray(body)) {
    sendJson(res, 400, { ok: false, error: 'Request body must be a JSON object.' });
    return;
  }
  const result = await dispatchAction(nut, body);
  sendJson(res, 200, result);
}

export async function handlePc(req, res, route, method) {
  try {
    await routePc(req, res, route, method);
  } catch (err) {
    if (res.headersSent || res.writableEnded) return;
    const status = err instanceof PcError ? err.status : 500;
    let message = 'PC control failed on this computer.';
    if (err instanceof PcError) {
      message = clip(err.message || message, 400);
    } else {
      console.warn(`[jarvis] pc control error: ${clip(err?.message || err, 200)}`);
    }
    sendJson(res, status, { ok: false, error: message });
  }
}

// ---------- Model tool interface ----------

const PC_NOTICES = Object.freeze({
  status: 'Checking this PC', window: 'Working with windows', apps: 'Listing PC apps', app: 'Opening an app',
  close: 'Closing an app', type: 'Typing on your PC', keys: 'Sending keys', mouse: 'Moving the mouse',
  browser: 'Controlling the browser', url: 'Opening a link', research: 'Reading a page', clipboard: 'Using the clipboard',
  screenshot: 'Capturing a screenshot', run: 'Running a command on your PC', terminal: 'Opening a terminal', power: 'Changing PC power',
});

function pcLines(items, map, limit) {
  return items.slice(0, limit).map((item, i) => `${i + 1}. ${map(item)}`).join('\n');
}

function pcSummary(action, raw) {
  if (!raw || typeof raw !== 'object') return { ok: true, text: 'Done, sir.' };
  const detail = typeof raw.detail === 'string' ? raw.detail : '';
  const failed = raw.ok === false;
  let text = '';
  if (action === 'status') {
    const screen = raw.screen && raw.screen.width ? `${raw.screen.width}x${raw.screen.height}` : 'unknown';
    text = `PC STATUS: active window "${clip(raw.window || 'none', 160)}"; ${Number(raw.windowsCount) || 0} windows; screen ${screen}; host ${clip(raw.hostname || '', 80)}; user ${clip(raw.username || '', 80)}.`;
  } else if (action === 'window' && Array.isArray(raw.windows)) {
    text = `WINDOWS (${raw.windows.length}):\n${pcLines(raw.windows, (w) => `"${clip(w.title, 120)}"${w.process ? ` [${w.process}]` : ''}${w.minimized ? ' (minimized)' : ''} hwnd=${w.hwnd}`, 40)}`;
  } else if (action === 'apps' && Array.isArray(raw.apps)) {
    text = `APPS (${raw.apps.length}): ${raw.apps.slice(0, 80).map((a) => clip(a.name, 40)).join(', ')}`;
  } else if (action === 'clipboard' && typeof raw.text === 'string') {
    text = `CLIPBOARD: ${raw.text ? clip(raw.text, 3000) : '(no text)'}`;
  } else if (action === 'run') {
    const out = clip(raw.stdout || '', 2200);
    const err = clip(raw.stderr || '', 800);
    text = `COMMAND exit code ${raw.exitCode ?? '?'}${raw.timedOut ? ' (timed out)' : ''}.\nSTDOUT:\n${out || '(empty)'}${err ? `\nSTDERR:\n${err}` : ''}`;
  } else if (action === 'research') {
    const head = raw.url ? `PAGE: ${clip(raw.title || '', 160)} — ${raw.url}` : `RESEARCH: ${clip(raw.title || '', 160)}`;
    const body = clip(raw.text || '', 2500);
    const links = Array.isArray(raw.links) && raw.links.length
      ? `\nLINKS:\n${raw.links.slice(0, 10).map((l) => `- ${clip(l.text, 80)}: ${l.href}`).join('\n')}`
      : '';
    text = `${head}\n${body}${links}`;
  } else if (action === 'mouse' && Number.isFinite(raw.x) && Number.isFinite(raw.y) && raw.mouseAction) {
    text = detail || `Mouse at ${raw.x}, ${raw.y}`;
  } else {
    text = detail || clip(JSON.stringify(raw), 2500);
  }
  if (failed) return { ok: false, error: raw.error || detail || 'The PC action failed.', text };
  return { ok: true, text };
}

// Runs one PC action for the chat tool loop (local server only). Never throws.
export async function runPcTool(input) {
  const info = pcControlInfo();
  if (!info.available) return { ok: false, error: info.reason || 'PC control is not available on this server.' };
  if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'PC arguments must be a JSON object.' };
  const action = String(input.action || '').trim().toLowerCase();
  if (!PC_ACTIONS.includes(action)) return { ok: false, error: `PC action must be one of: ${PC_ACTIONS.join(', ')}.` };
  const notice = PC_NOTICES[action] || 'Working on your PC';
  let nut;
  try {
    nut = await getNut();
  } catch (err) {
    return { ok: false, error: clip(err?.message || 'PC control is not ready.', 300), notice };
  }
  try {
    if (action === 'screenshot') {
      const shot = await takeScreenshot(nut, { format: input.format });
      const dir = path.join(DATA_DIR, 'screenshots');
      fs.mkdirSync(dir, { recursive: true });
      const name = `jarvis-shot-${Date.now()}.${shot.format === 'jpeg' ? 'jpg' : 'png'}`;
      fs.writeFileSync(path.join(dir, name), shot.buffer);
      return {
        ok: true,
        notice,
        text: `Screenshot captured (${shot.width}x${shot.height}) and saved as data/screenshots/${name}.`,
      };
    }
    const raw = await dispatchAction(nut, { ...input, action });
    return { ...pcSummary(action, raw), notice };
  } catch (err) {
    if (err instanceof PcError) return { ok: false, error: clip(err.message || 'The PC action failed.', 400), notice };
    console.warn(`[jarvis] pc tool error: ${clip(err?.message || err, 200)}`);
    return { ok: false, error: 'PC control failed on this computer.', notice };
  }
}
