import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, SERVICE_NAME, REGION, CAPABILITIES } from './config.js';
import { readJson, sendJson } from './http.js';
import { handleChat } from './chat.js';
import { handleImage } from './image.js';
import { handleReport } from './report.js';
import { providerChain } from './upstream.js';
import { toolOverview, listToolCalls, setToolEnabled } from './tool-db.js';
import { getSelfSnapshot } from './self.js';
import { handlePc, pcControlInfo } from './pc-control.js';
import {
  journalEnabled, journalStats, listJournal, exportJournal, rateJournal, canManageJournal,
} from './journal.js';
import {
  personalAllowed, personalStats, listNotes, addNote, deleteNote,
  listReminders, addReminder, completeReminder, deleteReminder, takeDueReminders,
  listMemories, addMemory, removeMemory, clearMemories,
} from './personal.js';
import { localAdapterInfo, checkLocalAdapterInfo } from './local-adapter.js';
import { voiceStatus, checkVoiceStatus, transcribeSamples, VoiceError } from './voice.js';
import { readTimezone } from './persona.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const versionFile = path.join(here, '..', 'public', 'version.json');

const LOCAL_ONLY_MESSAGE = 'That feature needs the local JARVIS service on your PC. This hosted console keeps chat, reports, images, memory and browser voice.';
const LOCAL_ONLY_ROUTES = [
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

// Rejects browser requests sent from another site. Non-browser clients send no Origin.
function crossOriginRequest(req) {
  const origin = typeof req?.headers?.origin === 'string' ? req.headers.origin.trim() : '';
  if (!origin) return false;
  try {
    const host = String(req?.headers?.host || '').trim();
    return !host || new URL(origin).host !== host;
  } catch {
    return true;
  }
}

async function healthBody() {
  const toolState = toolOverview();
  const pc = pcControlInfo();
  await Promise.all([checkVoiceStatus(), checkLocalAdapterInfo()]);
  const voice = voiceStatus();
  const adapter = localAdapterInfo();
  const capabilities = [...CAPABILITIES].filter((name) => {
    if (name === 'pc-control') return Boolean(pc.available);
    if (name === 'voice') return Boolean(voice.available || voice.running);
    return true;
  });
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
    tools: toolState.enabledNames,
    journal: journalEnabled(),
    toolDb: toolState.database === 'ready',
    pcControl: pc.available,
    personal: personalStats().ready,
    voice: Boolean(voice.available || voice.running),
    localAdapter: Boolean(adapter.running),
    capabilities,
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

function toolsLocked(res) {
  sendJson(res, 403, { ok: false, error: 'Tool database access is locked. Use a local connection or send the journal token as a Bearer token.' });
}

async function handleTools(req, res, route, method) {
  const url = new URL(req.url || '/', 'http://localhost');

  if (route === 'tools' || route === 'tools/stats') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    sendJson(res, 200, { ok: true, ...toolOverview() });
    return;
  }

  if (route === 'tools/runs') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    if (!canManageJournal(req)) return toolsLocked(res);
    const limit = clampInt(url.searchParams.get('limit'), 20, 1, 100);
    const offset = clampInt(url.searchParams.get('offset'), 0, 0, 1_000_000);
    const tool = String(url.searchParams.get('tool') || '').trim().slice(0, 40);
    const data = listToolCalls({ limit, offset, tool });
    sendJson(res, 200, { ok: true, enabled: data.enabled, database: data.database, total: data.total, limit, offset, entries: data.entries });
    return;
  }

  if (route === 'tools/toggle') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    if (!canManageJournal(req)) return toolsLocked(res);
    if (crossOriginRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Cross-origin tool changes are not allowed.' });
      return;
    }
    const body = await readJson(req, res, 8 * 1024);
    if (!body || typeof body !== 'object') return;
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) {
      sendJson(res, 400, { ok: false, error: 'Give a valid tool name.' });
      return;
    }
    if (typeof body.enabled !== 'boolean') {
      sendJson(res, 400, { ok: false, error: 'enabled must be true or false.' });
      return;
    }
    const result = setToolEnabled(name, body.enabled);
    if (!result.ok) {
      sendJson(res, result.code || 400, { ok: false, error: result.error });
      return;
    }
    sendJson(res, 200, { ok: true, name: result.name, enabled: result.enabled });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Tool route not found.' });
}

const PERSONAL_LOCKED_MESSAGE = 'Personal storage is locked. Use a local connection or send the journal token as a Bearer token.';

async function readPersonalBody(req, res) {
  if (crossOriginRequest(req)) {
    sendJson(res, 403, { ok: false, error: 'Cross-origin personal changes are not allowed.' });
    return null;
  }
  const body = await readJson(req, res, 16 * 1024);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return null;
  return body;
}

function requestTimezone(req, body) {
  const header = req.headers?.['x-jarvis-timezone'];
  return readTimezone(body?.timezone || (Array.isArray(header) ? header[0] : header));
}

function personalErrorStatus(error) {
  const text = String(error || '');
  return /^No /i.test(text) || /\bno (?:note|reminder|memory|entry)\b/i.test(text) ? 404 : 400;
}

// Notes, reminders and memory routes. The console panels and the chat tools share them.
async function handlePersonal(req, res, route, method) {
  if (!personalAllowed(req)) {
    sendJson(res, 403, { ok: false, error: PERSONAL_LOCKED_MESSAGE });
    return;
  }
  const read = method === 'GET' || method === 'HEAD';
  const post = method === 'POST';

  if (route === 'notes') {
    if (read) {
      sendJson(res, 200, { ok: true, items: listNotes(200) });
      return;
    }
    if (post) {
      const body = await readPersonalBody(req, res);
      if (!body) return;
      const result = addNote(body.text ?? body.note);
      sendJson(res, result.ok ? 201 : 400, result);
      return;
    }
    return methodNotAllowed(res, 'GET, HEAD, POST');
  }
  if (route === 'notes/add') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = addNote(body.text ?? body.note);
    sendJson(res, result.ok ? 201 : 400, result);
    return;
  }
  if (route === 'notes/delete') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = deleteNote({ id: body.id, query: body.query ?? body.text });
    sendJson(res, result.ok ? 200 : personalErrorStatus(result.error), result);
    return;
  }

  if (route === 'reminders') {
    if (read) {
      sendJson(res, 200, { ok: true, items: listReminders(200) });
      return;
    }
    if (post) {
      const body = await readPersonalBody(req, res);
      if (!body) return;
      const result = addReminder(body.text, body.at ?? body.due_at ?? body.when, requestTimezone(req, body));
      sendJson(res, result.ok ? 201 : 400, result);
      return;
    }
    return methodNotAllowed(res, 'GET, HEAD, POST');
  }
  if (route === 'reminders/add') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = addReminder(body.text, body.at ?? body.due_at ?? body.when, requestTimezone(req, body));
    sendJson(res, result.ok ? 201 : 400, result);
    return;
  }
  if (route === 'reminders/done') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = completeReminder({ id: body.id, query: body.query ?? body.text });
    sendJson(res, result.ok ? 200 : personalErrorStatus(result.error), result);
    return;
  }
  if (route === 'reminders/delete') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = deleteReminder({ id: body.id, query: body.query ?? body.text });
    sendJson(res, result.ok ? 200 : personalErrorStatus(result.error), result);
    return;
  }
  if (route === 'reminders/due') {
    if (!post) return methodNotAllowed(res, 'POST');
    if (crossOriginRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Cross-origin personal changes are not allowed.' });
      return;
    }
    sendJson(res, 200, { ok: true, items: takeDueReminders({ markDone: false }) });
    return;
  }

  if (route === 'memory' || route === 'memory/list') {
    if (read) {
      sendJson(res, 200, { ok: true, items: listMemories(200) });
      return;
    }
    if (post && route === 'memory') {
      // The Memory panel posts {} here and expects a plain array of {at, text}.
      const body = await readPersonalBody(req, res);
      if (!body) return;
      sendJson(res, 200, listMemories(200));
      return;
    }
    return methodNotAllowed(res, 'GET, HEAD, POST');
  }
  if (route === 'memory/add') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = addMemory(body.fact ?? body.text);
    sendJson(res, result.ok ? 200 : 400, result);
    return;
  }
  if (route === 'memory/remove') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = removeMemory(body.text ?? body.fact ?? body.query);
    sendJson(res, result.ok ? 200 : personalErrorStatus(result.error), result);
    return;
  }
  if (route === 'memory/clear') {
    if (!post) return methodNotAllowed(res, 'POST');
    const body = await readPersonalBody(req, res);
    if (!body) return;
    const result = clearMemories();
    sendJson(res, result.ok ? 200 : 400, result);
    return;
  }

  sendJson(res, 404, { ok: false, error: 'Personal route not found.' });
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
    sendJson(res, 200, await healthBody());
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
    // A browser page from another site must not drive tools (PC control, personal store).
    if (crossOriginRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Cross-origin chat requests are not allowed.' });
      return;
    }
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

  if (route === 'self') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    await Promise.all([checkVoiceStatus(), checkLocalAdapterInfo()]);
    sendJson(res, 200, getSelfSnapshot({ personalAllowed: personalAllowed(req) }));
    return;
  }

  if (route === 'notes' || route.startsWith('notes/') || route === 'reminders' || route.startsWith('reminders/') || route === 'memory' || route.startsWith('memory/')) {
    await handlePersonal(req, res, route, method);
    return;
  }

  if (route === 'tools' || route.startsWith('tools/')) {
    await handleTools(req, res, route, method);
    return;
  }

  if (route === 'voice/status') {
    if (method !== 'GET' && method !== 'HEAD') return methodNotAllowed(res, 'GET, HEAD');
    sendJson(res, 200, { ok: true, ...(await checkVoiceStatus()) });
    return;
  }

  if (route === 'voice/transcribe') {
    if (method !== 'POST') return methodNotAllowed(res, 'POST');
    if (crossOriginRequest(req)) {
      sendJson(res, 403, { ok: false, error: 'Cross-origin voice requests are not allowed.' });
      return;
    }
    const body = await readJson(req, res, 30 * 1024 * 1024);
    if (!body || typeof body !== 'object') return;
    try {
      const out = await transcribeSamples(body.samples, { fast: body.fast !== false });
      sendJson(res, 200, out);
    } catch (err) {
      if (!(err instanceof VoiceError)) console.warn(`[jarvis] voice transcribe failed: ${err?.message || err}`);
      sendJson(res, err instanceof VoiceError ? err.status : 500, {
        ok: false,
        error: err instanceof VoiceError ? err.message : 'Voice transcription failed.',
      });
    }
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

  if (route === 'pc' || route.startsWith('pc/')) {
    await handlePc(req, res, route, method);
    return;
  }

  if (LOCAL_ONLY_ROUTES.some((re) => re.test(route))) {
    sendJson(res, 501, { ok: false, error: LOCAL_ONLY_MESSAGE });
    return;
  }

  sendJson(res, 404, { ok: false, error: 'This route is not part of the hosted Jarvis core.' });
}
