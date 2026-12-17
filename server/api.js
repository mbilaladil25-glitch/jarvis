import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, SERVICE_NAME, REGION } from './config.js';
import { readJson, sendJson } from './http.js';
import { handleChat } from './chat.js';
import { handleImage } from './image.js';
import { handleReport } from './report.js';
import { providerChain } from './upstream.js';
import { TOOL_NAMES } from './tools.js';
import {
  journalEnabled, journalStats, listJournal, exportJournal, rateJournal, canManageJournal,
} from './journal.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const versionFile = path.join(here, '..', 'public', 'version.json');

const DESKTOP_MESSAGE = 'That feature needs the local JARVIS desktop bridge. This hosted console keeps chat, reports, images, memory and browser voice.';
const DESKTOP_ONLY = [
  /^pc(?:\/|$)/, /^download(?:\/|$)/, /^file-download$/, /^open$/, /^sd(?:\/|$)/,
  /^bluetooth$/, /^scan(?:\/|$)/, /^brief$/, /^mouth(?:\/|$)/,
  /^mcp(?:\/|$)/, /^media(?:\/|$)/, /^pcstream(?:\/|$)/,
];

function readVersion() {
  try {
    return JSON.parse(readFileSync(versionFile, 'utf8'));
  } catch {
    return null;
  }
}

function methodNotAllowed(res, allow) {
  res.writeHead(405, { allow, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify({ ok: false, error: 'Method not allowed.' }));
}

function healthBody() {
  return {
    ok: true,
    ai: true,
    key: true,
    provider: 'jarvis',
    service: SERVICE_NAME,
    version: VERSION,
    local: false,
    cloud: true,
    localModel: false,
    localModels: 0,
    ollamaUrl: '',
    region: REGION,
    uptime: Math.round(process.uptime()),
    model: 'Jarvis',
    routes: providerChain().map((p) => p.name),
    tools: TOOL_NAMES,
    journal: journalEnabled(),
    capabilities: ['chat', 'stream', 'vision', 'memory', 'reports', 'images', 'live-tools', 'journal'],
  };
}

function clampInt(raw, fallback, min, max) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function journalLocked(res) {
  sendJson(res, 403, { ok: false, error: 'Journal access is locked. Use a local connection or send the journal token as a Bearer token.' });
}

async function handleJournal(req, res, route, method) {
  if (!canManageJournal(req)) return journalLocked(res);
  const url = new URL(req.url || '/', 'http://localhost');

  if (route === 'journal/stats') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    sendJson(res, 200, { ok: true, ...journalStats(), locked: false });
    return;
  }

  if (route === 'journal' || route === 'journal/list') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    const limit = clampInt(url.searchParams.get('limit'), 20, 1, 100);
    const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);
    const data = listJournal({ limit, offset });
    sendJson(res, 200, { ok: true, enabled: data.enabled, total: data.total, limit, offset, entries: data.entries });
    return;
  }

  if (route === 'journal/export') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    const limit = clampInt(url.searchParams.get('limit'), 1000, 1, 10000);
    const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);
    const data = exportJournal({ limit, offset });
    if ((url.searchParams.get('format') || 'jsonl').toLowerCase() === 'json') {
      sendJson(res, 200, { ok: true, enabled: data.enabled, total: data.total, count: data.entries.length, entries: data.entries });
      return;
    }
    const body = data.entries.map((entry) => JSON.stringify(entry)).join('\n') + (data.entries.length ? '\n' : '');
    res.writeHead(200, {
      'content-type': 'application/x-ndjson; charset=utf-8',
      'cache-control': 'no-store',
      'content-disposition': 'attachment; filename="jarvis-journal.jsonl"',
    });
    res.end(method === 'HEAD' ? undefined : body);
    return;
  }

  if (route === 'journal/rate') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    const body = await readJson(req, res, 16 * 1024);
    if (!body || typeof body !== 'object') return;
    const id = Number(body.id);
    const rating = Number(body.rating);
    if (!Number.isInteger(id) || id <= 0) {
      sendJson(res, 400, { ok: false, error: 'Give a valid journal entry id.' });
      return;
    }
    if (![1, -1, 0].includes(rating)) {
      sendJson(res, 400, { ok: false, error: 'Rating must be 1, -1 or 0.' });
      return;
    }
    if (!rateJournal(id, rating)) {
      sendJson(res, 404, { ok: false, error: 'Journal entry not found.' });
      return;
    }
    sendJson(res, 200, { ok: true, id, rating });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Journal route not found.' });
}

export async function handleApi(req, res, pathname) {
  const route = pathname.replace(/^\/api\/?/, '').replace(/\/+$/, '');
  const method = req.method || 'GET';

  if (method === 'OPTIONS') {
    res.writeHead(204, { allow: 'GET, POST, OPTIONS', 'cache-control': 'no-store' });
    res.end();
    return;
  }

  if (route === '' || route === 'health') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    sendJson(res, 200, healthBody());
    return;
  }

  if (route === 'version') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    const v = readVersion();
    if (!v) {
      sendJson(res, 200, { ok: false, error: 'No version feed is published.' });
      return;
    }
    sendJson(res, 200, { ok: true, ...v, version: v.version || VERSION, latest: v });
    return;
  }

  if (route === 'time') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    const now = new Date().toISOString();
    sendJson(res, 200, { ok: true, now, time: now, unix: Date.now(), timezone: 'UTC' });
    return;
  }

  if (route === 'chat') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    await handleChat(req, res);
    return;
  }

  if (route === 'image') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    await handleImage(req, res);
    return;
  }

  if (route === 'report') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    await handleReport(req, res);
    return;
  }

  if (route === 'tts/play' || route === 'tts/speak') {
    if (method !== 'POST' && method !== 'GET') return methodNotAllowed(res, 'GET, POST');
    sendJson(res, 200, { ok: false, browser: true, provider: 'browser', error: '' });
    return;
  }
  if (route === 'tts/status') {
    if (method !== 'GET') return methodNotAllowed(res, 'GET');
    sendJson(res, 200, { ok: false, available: false, browser: true });
    return;
  }
  if (route === 'tts/stop') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    sendJson(res, 200, { ok: true });
    return;
  }

  if (route === 'livekit/status' || route === 'livekit/restart' || route === 'livekit/token') {
    if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, 'GET, POST');
    sendJson(res, 200, { ok: false, configured: false, running: false, error: 'Voice room is not enabled on this hosted console.' });
    return;
  }

  if (route === 'settings/set' || route === 'settings/reset') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    sendJson(res, 200, { ok: true, local: true, note: 'Settings are saved in this browser.' });
    return;
  }

  if (route === 'history/clear' || route === 'clean-slate') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    sendJson(res, 200, { ok: true, cleared: true });
    return;
  }

  if (route === 'journal' || route.startsWith('journal/')) {
    await handleJournal(req, res, route, method);
    return;
  }

  if (route === 'voice/transcribe') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    sendJson(res, 200, { ok: false, error: 'Voice input is not available here. Type your message instead.' });
    return;
  }

  if (route === 'mouth/log' || route.startsWith('mouth/')) {
    if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, 'GET, POST');
    sendJson(res, 200, { ok: true, local: false, skipped: true });
    return;
  }

  if (route === 'tts/studio' || route.startsWith('tts/studio/')) {
    if (method !== 'GET' && method !== 'POST') return methodNotAllowed(res, 'GET, POST');
    sendJson(res, 200, { ok: false, available: false, browser: true, error: '' });
    return;
  }

  if (DESKTOP_ONLY.some((re) => re.test(route))) {
    sendJson(res, 501, { ok: false, error: DESKTOP_MESSAGE });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'This route is not part of the hosted Jarvis core.' });
}
