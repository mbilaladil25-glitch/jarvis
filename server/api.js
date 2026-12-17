import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { VERSION, SERVICE_NAME, REGION } from './config.js';
import { sendJson } from './http.js';
import { handleChat } from './chat.js';
import { handleImage } from './image.js';
import { handleReport } from './report.js';
import { providerChain } from './upstream.js';
import { TOOL_NAMES } from './tools.js';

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
    capabilities: ['chat', 'stream', 'vision', 'memory', 'reports', 'images', 'live-tools'],
  };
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
