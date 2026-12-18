import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { FOCUS_WINDOW_PS } from '../server/pc-scripts.js';

// End-to-end checks for the local PC control API.
// Native PC calls are read-only (status, window list, apps, mouse position,
// echo command, screenshot); input and power actions are only validation-tested.
// Set JARVIS_PC_LIVE=1 to also run a clipboard round-trip that restores the old text
// and window-targeted typing into a temporary Notepad window.

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pc-test-'));
const dataDir = path.join(TMP, 'data');
const TOKEN = 'jarvis-pc-test-token-0123456789abcdef';
const IS_WIN = process.platform === 'win32';
const auth = { authorization: `Bearer ${TOKEN}` };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

const port = await freePort();
const base = `http://127.0.0.1:${port}`;
const logs = [];
const child = spawn(process.execPath, ['server/index.js'], {
  cwd: ROOT,
  env: {
    ...process.env,
    PORT: String(port),
    JARVIS_UPSTREAM: 'http://127.0.0.1:1/api',
    JARVIS_PROVIDER: '',
    JARVIS_MODEL_BASE: '',
    JARVIS_MODEL_KEY: '',
    JARVIS_MODEL: '',
    GROQ_API_KEY: '',
    GEMINI_API_KEY: '',
    OPENROUTER_API_KEY: '',
    OPENAI_API_KEY: '',
    RENDER: '',
    RENDER_REGION: '',
    RENDER_SERVICE_ID: '',
    RENDER_EXTERNAL_URL: '',
    JARVIS_DATA_DIR: dataDir,
    JARVIS_JOURNAL: 'off',
    JARVIS_TOOL_DB: 'off',
    JARVIS_PC_CONTROL: 'on',
    JARVIS_PC_TOKEN: TOKEN,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
child.stdout.on('data', (chunk) => logs.push(String(chunk)));
child.stderr.on('data', (chunk) => logs.push(String(chunk)));

async function api(route, { method = 'GET', headers = {}, body } = {}) {
  const opts = { method, headers: { ...headers } };
  if (body !== undefined) {
    opts.headers['content-type'] = opts.headers['content-type'] || 'application/json';
    opts.body = JSON.stringify(body);
  }
  const res = await fetch(base + route, opts);
  const buffer = Buffer.from(await res.arrayBuffer());
  const text = buffer.toString('utf8');
  let json = null;
  try { json = JSON.parse(text); } catch {}
  return { status: res.status, json, text, buffer, headers: res.headers };
}

function rawRequest(pathname, { method = 'GET', headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: '127.0.0.1', port, path: pathname, method, headers }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch {}
        resolve({ status: res.statusCode, json, text });
      });
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

async function waitForHealth() {
  for (let i = 0; i < 100; i += 1) {
    if (child.exitCode !== null) throw new Error(`test server exited early: ${logs.join('')}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return await res.json();
    } catch {}
    await sleep(100);
  }
  throw new Error(`test server did not start: ${logs.join('')}`);
}

await waitForHealth();

after(async () => {
  child.kill();
  await Promise.race([new Promise((resolve) => child.once('exit', resolve)), sleep(2000)]);
  fs.rmSync(TMP, { recursive: true, force: true });
});

test('health and self report PC control only where the prebuilt host library is usable', async () => {
  const health = await api('/api/health');
  assert.equal(health.status, 200);
  assert.equal(health.json.pcControl, IS_WIN);
  assert.equal(health.json.capabilities.includes('pc-control'), IS_WIN);
  assert.ok(!health.text.includes(TOKEN), 'health leaked the PC token');

  const self = await api('/api/self');
  assert.equal(self.status, 200);
  assert.equal(self.json.pcControl.available, IS_WIN);
  assert.equal(self.json.pcControl.localOnly, true);
  assert.equal(self.json.pcControl.engine, IS_WIN ? 'nut-js' : null);
  assert.equal(self.json.capabilities.includes('pc-control'), IS_WIN);
  if (IS_WIN) {
    assert.ok(self.json.pcControl.actions.includes('window'));
    assert.ok(self.json.pcControl.actions.includes('browser'));
    assert.ok(self.json.pcControl.actions.includes('mouse'));
    assert.ok(self.json.pcControl.actions.includes('screenshot'));
  } else {
    assert.deepEqual(self.json.pcControl.actions, []);
  }
  assert.ok(!self.text.includes(TOKEN), 'self-model leaked the PC token');
});

test('PC control is loopback-only, token-protected, origin-checked and has no remote tunnel', async () => {
  let res = await api('/api/pc', { method: 'POST', body: { action: 'status' } });
  assert.equal(res.status, 401);
  assert.equal(res.json.needsPairing, true);
  assert.ok(!res.text.includes(TOKEN));

  res = await api('/api/pc/status', { headers: { authorization: 'Bearer wrong-token-0123456789' } });
  assert.equal(res.status, 401);

  res = await api('/api/pc/status', { headers: { ...auth, 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(res.status, 403);
  assert.ok(!res.text.includes(TOKEN));

  res = await rawRequest('/api/pc/status', { headers: { host: 'evil.example', ...auth } });
  assert.equal(res.status, 403);

  res = await api('/api/pc/status', { headers: { ...auth, origin: 'https://evil.example' } });
  assert.equal(res.status, 403);

  res = await api('/api/pc/pair');
  if (IS_WIN) {
    assert.equal(res.status, 200);
    assert.equal(res.json.ok, true);
    assert.equal(res.json.token, TOKEN);
    assert.equal(res.json.local, `http://127.0.0.1:${port}/api`);
    assert.equal(res.json.lan, '');
    assert.equal(res.json.loopbackOnly, true);
  } else {
    assert.equal(res.status, 503);
    assert.equal(res.json.ok, false);
  }

  res = await api('/api/pc/pair', { headers: { 'x-forwarded-for': '203.0.113.9' } });
  assert.equal(res.status, 403);
  assert.ok(!res.text.includes(TOKEN), 'pairing leaked the token to a proxied request');

  res = await api('/api/pc/pair', { headers: { origin: 'https://evil.example' } });
  assert.equal(res.status, 403);
  assert.ok(!res.text.includes(TOKEN), 'pairing leaked the token to a cross-origin request');

  res = await rawRequest('/api/pc/pair', { headers: { host: 'evil.example' } });
  assert.equal(res.status, 403);
  assert.ok(!res.text.includes(TOKEN), 'pairing leaked the token to a non-loopback Host');

  res = await api('/api/pc/tunnel', { method: 'POST', headers: auth, body: { action: 'start' } });
  assert.equal(res.status, 403);
  assert.match(res.json.error, /disabled/i);

  res = await api('/api/pc/screenshot');
  assert.equal(res.status, 401);
  assert.notEqual(res.headers.get('content-type'), 'image/png');
});

test('PC control validates input before running dangerous actions', { skip: IS_WIN ? false : 'Windows only' }, async () => {
  const post = (body) => api('/api/pc', { method: 'POST', headers: auth, body });
  const invalid = [
    {},
    { action: 'bogus' },
    { action: 'type', text: 5 },
    { action: 'type', text: 'x'.repeat(4001) },
    { action: 'type', text: 'hello', hwnd: 'abc' },
    { action: 'type', text: 'hello', window: 7 },
    { action: 'type', text: 'hello', title: 'x'.repeat(301) },
    { action: 'keys', keys: 'ctrl+notakey' },
    { action: 'keys', keys: 'ctrl+alt' },
    { action: 'keys', keys: 'enter', hwnd: 'abc' },
    { action: 'mouse', mouseAction: 'move', x: 'a', y: 2 },
    { action: 'mouse', mouseAction: 'click', button: 'side' },
    { action: 'mouse', mouseAction: 'click', title: 'notepad', x: 10 },
    { action: 'mouse', mouseAction: 'explode', title: 'x' },
    { action: 'mouse', mouseAction: 'drag', x: 1, y: 2, x2: 3 },
    { action: 'window', windowAction: 'focus' },
    { action: 'window', windowAction: 'explode', title: 'x' },
    { action: 'browser', browserAction: 'explode' },
    { action: 'browser', browserAction: 'navigate' },
    { action: 'browser', browserAction: 'navigate', target: 'javascript:alert(1)' },
    { action: 'url', url: 'file:///c:/windows/win.ini' },
    { action: 'power', powerAction: 'shutdown' },
    { action: 'power', powerAction: 'restart' },
    { action: 'power', powerAction: 'signout' },
    { action: 'power', powerAction: 'explode' },
    { action: 'clipboard', clipboardAction: 'explode' },
    { action: 'clipboard', clipboardAction: 'set' },
    { action: 'research', researchAction: 'explode' },
    { action: 'research', researchAction: 'read' },
    { action: 'run', command: '' },
    { action: 'run', command: 'Write-Output test', cwd: '__jarvis_missing_dir_7f3a__' },
    { action: 'app', name: '' },
    { action: 'app', name: 'notepad', args: 7 },
    { action: 'close', name: '' },
    { action: 'close', name: 'lsass.exe' },
    { action: 'close', name: 'csrss' },
    { action: 'close', name: 'explorer.exe' },
    { action: 'close', name: 'ApplicationFrameHost' },
    { action: 'close', name: 'ShellExperienceHost' },
  ];
  for (const body of invalid) {
    const res = await post(body);
    assert.equal(res.status, 400, `${JSON.stringify(body).slice(0, 80)} -> ${res.status} ${res.text.slice(0, 160)}`);
    assert.equal(res.json.ok, false);
  }

  const missing = await post({ action: 'window', windowAction: 'focus', title: '__jarvis_missing_window_7f3a__' });
  assert.equal(missing.status, 404);
  assert.equal(missing.json.ok, false);
  assert.match(missing.json.error, /Window not found/);
});

test('PC control reads status, windows, apps, mouse, shell and screenshots through the prebuilt library', { skip: IS_WIN ? false : 'Windows only' }, async () => {
  const post = (body) => api('/api/pc', { method: 'POST', headers: auth, body });

  const status = await post({ action: 'status' });
  assert.equal(status.status, 200, status.text.slice(0, 300));
  assert.equal(status.json.ok, true);
  assert.equal(status.json.platform, 'win32');
  assert.equal(status.json.engine, 'nut-js');
  assert.equal(typeof status.json.window, 'string');
  assert.ok(status.json.screen && status.json.screen.width > 0 && status.json.screen.height > 0);
  assert.ok(status.json.actions.includes('browser'));
  assert.ok(status.json.actions.includes('mouse'));
  assert.ok(!status.text.includes(TOKEN));

  const windowsList = await post({ action: 'window', windowAction: 'list' });
  assert.equal(windowsList.status, 200, windowsList.text.slice(0, 300));
  assert.equal(windowsList.json.ok, true);
  assert.ok(Array.isArray(windowsList.json.windows));
  for (const win of windowsList.json.windows.slice(0, 10)) {
    assert.equal(typeof win.title, 'string');
    assert.ok(win.title.length > 0);
    assert.equal(typeof win.hwnd, 'string');
    assert.equal(typeof win.process, 'string');
    assert.ok(win.width >= 80 && win.height >= 40);
  }
  assert.ok(windowsList.json.windows.some((win) => win.process.length > 0), 'window list should include process names when available');

  const apps = await post({ action: 'apps' });
  assert.equal(apps.status, 200, apps.text.slice(0, 300));
  assert.equal(apps.json.ok, true);
  assert.ok(Array.isArray(apps.json.apps));
  assert.ok(apps.json.apps.length > 0, 'Start Menu apps list was empty');
  assert.ok(apps.json.apps.every((app) => typeof app.name === 'string' && app.name && typeof app.appId === 'string' && app.appId));
  assert.ok(!apps.text.includes(TOKEN));

  const missingApp = await post({ action: 'app', name: '__jarvis_missing_app_7f3a__' });
  assert.equal(missingApp.status, 400);
  assert.equal(missingApp.json.ok, false);
  assert.match(missingApp.json.error, /App not found/i);

  const missingClose = await post({ action: 'close', name: '__jarvis_missing_app_7f3a__' });
  assert.equal(missingClose.status, 400);
  assert.equal(missingClose.json.ok, false);
  assert.match(missingClose.json.error, /No matching app/i);

  const mousePos = await post({ action: 'mouse', mouseAction: 'position' });
  assert.equal(mousePos.status, 200, mousePos.text.slice(0, 200));
  assert.equal(mousePos.json.ok, true);
  assert.equal(Number.isInteger(mousePos.json.x), true);
  assert.equal(Number.isInteger(mousePos.json.y), true);

  const ran = await post({ action: 'run', command: "Write-Output 'jarvis-pc-ok'" });
  assert.equal(ran.status, 200, ran.text.slice(0, 300));
  assert.equal(ran.json.ok, true);
  assert.equal(ran.json.exitCode, 0);
  assert.match(ran.json.stdout, /jarvis-pc-ok/);

  const failed = await post({ action: 'run', command: 'exit 7' });
  assert.equal(failed.status, 200);
  assert.equal(failed.json.ok, false);
  assert.equal(failed.json.exitCode, 7);
  assert.ok(failed.json.error);

  const shotRes = await fetch(`${base}/api/pc/screenshot`, { headers: auth });
  assert.equal(shotRes.status, 200);
  assert.match(shotRes.headers.get('content-type') || '', /^image\/png/);
  const shot = Buffer.from(await shotRes.arrayBuffer());
  assert.ok(shot.length > 1000);
  assert.equal(shot.subarray(0, 8).toString('hex'), '89504e470d0a1a0a');

  const shotJson = await post({ action: 'screenshot', format: 'png' });
  assert.equal(shotJson.status, 200, shotJson.text.slice(0, 200));
  assert.equal(shotJson.json.ok, true);
  assert.equal(shotJson.json.mime, 'image/png');
  assert.ok(shotJson.json.width > 0 && shotJson.json.height > 0);
  assert.ok(shotJson.json.base64.startsWith('iVBOR'));

  const closed = await post({ action: 'research', researchAction: 'close' });
  assert.equal(closed.status, 200);
  assert.equal(closed.json.ok, true);
  assert.match(closed.json.detail, /closed/i);
});

test(
  'PC control opens, minimizes, restores and closes a temporary Calculator window',
  { skip: !IS_WIN ? 'Windows only' : (process.env.JARVIS_PC_LIVE === '1' ? false : 'set JARVIS_PC_LIVE=1 to allow a temporary Calculator window') },
  async (t) => {
    const post = (body) => api('/api/pc', { method: 'POST', headers: auth, body });
    const findCalc = async () => {
      const list = await post({ action: 'window', windowAction: 'list' });
      assert.equal(list.status, 200, list.text.slice(0, 200));
      return (list.json.windows || []).find((w) => /calculator/i.test(w.title) || /calculator/i.test(w.process || ''));
    };
    if (await findCalc()) {
      t.skip('Calculator is already open; leaving it untouched');
      return;
    }
    try {
      const opened = await post({ action: 'app', name: 'Calculator' });
      assert.equal(opened.status, 200, opened.text.slice(0, 300));
      let calc = null;
      for (let i = 0; i < 40 && !calc; i += 1) {
        await sleep(250);
        calc = await findCalc();
      }
      assert.ok(calc, 'Calculator window did not appear');

      const focused = await post({ action: 'window', windowAction: 'focus', hwnd: calc.hwnd });
      assert.equal(focused.status, 200, focused.text.slice(0, 300));
      const minimized = await post({ action: 'window', windowAction: 'minimize', hwnd: calc.hwnd });
      assert.equal(minimized.status, 200, minimized.text.slice(0, 300));
      assert.equal(minimized.json.window.minimized, true);
      const restored = await post({ action: 'window', windowAction: 'restore', hwnd: calc.hwnd });
      assert.equal(restored.status, 200, restored.text.slice(0, 300));
      assert.equal(restored.json.window.minimized, false);
      const closed = await post({ action: 'window', windowAction: 'close', hwnd: calc.hwnd });
      assert.equal(closed.status, 200, closed.text.slice(0, 300));
      const after = await post({ action: 'window', windowAction: 'list' });
      assert.equal(after.status, 200);
      assert.ok(!(after.json.windows || []).some((w) => w.hwnd === calc.hwnd), 'Calculator window should be gone after close');
    } finally {
      const leftover = await findCalc().catch(() => null);
      if (leftover) await post({ action: 'window', windowAction: 'close', hwnd: leftover.hwnd }).catch(() => {});
    }
  },
);

test(
  'PC control clipboard reads an empty clipboard and round-trips text',
  { skip: !IS_WIN ? 'Windows only' : (process.env.JARVIS_PC_LIVE === '1' ? false : 'set JARVIS_PC_LIVE=1 to allow a temporary clipboard change') },
  async (t) => {
    const post = (body) => api('/api/pc', { method: 'POST', headers: auth, body });
    const original = await post({ action: 'clipboard', clipboardAction: 'get' });
    assert.equal(original.status, 200, original.text.slice(0, 200));
    assert.equal(original.json.ok, true);
    assert.equal(typeof original.json.text, 'string');
    if (original.json.hasNonText) {
      t.skip('Clipboard holds non-text data; leaving it untouched');
      return;
    }
    const marker = `jarvis-pc-clipboard-${Date.now()}`;
    try {
      const setRes = await post({ action: 'clipboard', clipboardAction: 'set', text: marker });
      assert.equal(setRes.status, 200, setRes.text.slice(0, 200));
      assert.equal(setRes.json.ok, true);
      const got = await post({ action: 'clipboard', clipboardAction: 'get' });
      assert.equal(got.status, 200);
      assert.equal(got.json.ok, true);
      assert.equal(got.json.text, marker);
      const cleared = await post({ action: 'clipboard', clipboardAction: 'clear' });
      assert.equal(cleared.status, 200);
      const empty = await post({ action: 'clipboard', clipboardAction: 'get' });
      assert.equal(empty.status, 200);
      assert.equal(empty.json.text, '');
    } finally {
      const restored = await post({ action: 'clipboard', clipboardAction: 'set', text: original.json.text || '' });
      assert.equal(restored.status, 200, 'could not restore the original clipboard text');
    }
  },
);

test(
  'PC control types ASCII, Unicode and long text into a targeted Notepad window and uses targeted keys',
  { skip: !IS_WIN ? 'Windows only' : (process.env.JARVIS_PC_LIVE === '1' ? false : 'set JARVIS_PC_LIVE=1 to allow a temporary Notepad window') },
  async (t) => {
    const post = (body) => api('/api/pc', { method: 'POST', headers: auth, body });
    const listPads = async () => {
      const list = await post({ action: 'window', windowAction: 'list' });
      assert.equal(list.status, 200, list.text.slice(0, 200));
      return (list.json.windows || []).filter((w) => /notepad/i.test(w.title) || /notepad/i.test(w.process || ''));
    };
    if ((await listPads()).length) {
      t.skip('Notepad is already open; leaving it untouched');
      return;
    }
    const original = await post({ action: 'clipboard', clipboardAction: 'get' });
    assert.equal(original.status, 200, original.text.slice(0, 200));
    if (original.json.hasNonText) {
      t.skip('Clipboard holds non-text data; leaving it untouched');
      return;
    }
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-pc-notepad-'));
    const tempFile = path.join(tempDir, 'jarvis-pc-test.txt');
    fs.writeFileSync(tempFile, '');
    // Start lines with a capital letter so Notepad's own auto-capitalize setting does not change the text.
    const marker = `Jarvis typed this ${Date.now()}`;
    const longLine = `Jarvis long typing check ${Date.now()} `.repeat(8).trim();
    const combined = `Second line ${Date.now()}\nCafé ☕ 日本語 😀\n${longLine}`;
    let target = null;
    try {
      const started = await post({ action: 'app', name: 'Notepad', args: `"${tempFile}"` });
      assert.equal(started.status, 200, started.text.slice(0, 300));
      for (let i = 0; i < 40 && !target; i += 1) {
        await sleep(250);
        const pads = await listPads();
        target = pads.find((w) => /jarvis-pc-test\.txt/i.test(w.title || '')) || null;
      }
      assert.ok(target, 'Notepad window for the temporary test file did not appear');
      const typed = await post({ action: 'type', text: marker, hwnd: target.hwnd });
      assert.equal(typed.status, 200, typed.text.slice(0, 300));
      const copied = await post({ action: 'keys', keys: 'ctrl+a,ctrl+c', hwnd: target.hwnd });
      assert.equal(copied.status, 200, copied.text.slice(0, 300));
      await sleep(300);
      const clip = await post({ action: 'clipboard', clipboardAction: 'get' });
      assert.equal(clip.status, 200, clip.text.slice(0, 300));
      assert.equal(clip.json.ok, true);
      assert.equal(String(clip.json.text || '').replace(/\r\n/g, '\n'), marker);
      const cleared = await post({ action: 'keys', keys: 'ctrl+a,backspace', hwnd: target.hwnd });
      assert.equal(cleared.status, 200, cleared.text.slice(0, 300));
      await sleep(150);
      const typed2 = await post({ action: 'type', text: combined, hwnd: target.hwnd });
      assert.equal(typed2.status, 200, typed2.text.slice(0, 300));
      const copied2 = await post({ action: 'keys', keys: 'ctrl+a,ctrl+c', hwnd: target.hwnd });
      assert.equal(copied2.status, 200, copied2.text.slice(0, 300));
      await sleep(300);
      const clip2 = await post({ action: 'clipboard', clipboardAction: 'get' });
      assert.equal(clip2.status, 200, clip2.text.slice(0, 300));
      assert.equal(clip2.json.ok, true);
      assert.equal(String(clip2.json.text || '').replace(/\r\n/g, '\n'), combined);
      // Save the temporary file so closing the window will not show a save prompt.
      const saved = await post({ action: 'keys', keys: 'ctrl+s', hwnd: target.hwnd });
      assert.equal(saved.status, 200, saved.text.slice(0, 300));
      await sleep(400);
      const savedText = fs.readFileSync(tempFile, 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
      assert.equal(savedText.trimEnd(), combined.trimEnd());
    } finally {
      const pads = await listPads().catch(() => []);
      const ours = target ? pads.find((w) => String(w.hwnd) === String(target.hwnd)) : null;
      if (ours) {
        const closed = await post({ action: 'window', windowAction: 'close', hwnd: ours.hwnd }).catch(() => null);
        if (!closed || closed.status !== 200) {
          const retry = await listPads().catch(() => []);
          // Only force-close when our test window is the only Notepad window, so other Notepad work is never touched.
          if (retry.length === 1 && String(retry[0].hwnd) === String(ours.hwnd) && target) {
            await post({ action: 'close', name: 'Notepad', force: true }).catch(() => {});
          }
        }
      }
      const restored = await post({ action: 'clipboard', clipboardAction: 'set', text: original.json.text || '' });
      assert.equal(restored.status, 200, 'could not restore the original clipboard text');
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  },
);

test('PC control focus helper does not send synthetic key taps that can play Windows sounds', () => {
  assert.doesNotMatch(FOCUS_WINDOW_PS, /keybd_event|SendInput|keyTap|mouse_event|VK_MENU|0x12/i);
  assert.match(FOCUS_WINDOW_PS, /SetForegroundWindow/);
});
