import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ADAPTER_URL, LOCAL_ADAPTER_MODE, TRAINING_DIR } from './config.js';

// Loads the promoted local QLoRA adapter as an OpenAI-compatible model route.
// The adapter runs in a local Python sidecar (training/jarvis_serve.py) on the
// user's own computer. Hosted servers skip it. If it is not running, chat falls
// back to the normal provider chain.

const IS_HOSTED = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL);
const ACTIVE_DIR = path.join(TRAINING_DIR, 'adapters', 'active');
const MANIFEST = path.join(ACTIVE_DIR, 'jarvis_adapter.json');
const ADAPTER_CONFIG = path.join(ACTIVE_DIR, 'adapter_config.json');
const ADAPTER_WEIGHTS = ['adapter_model.safetensors', 'adapter_model.bin'];
const SERVE_SCRIPT = path.join(TRAINING_DIR, 'jarvis_serve.py');

let state = 'idle'; // idle | starting | running | failed | off
let child = null;
let baseUrl = '';
let modelLabel = 'jarvis-adapter';
let reason = '';
let startPromise = null;
let logged = [];

const clip = (value, max = 200) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

function readManifest() {
  try {
    const stat = fs.statSync(MANIFEST);
    if (!stat.isFile() || stat.size > 512 * 1024) return null;
    const raw = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
    if (!raw || typeof raw !== 'object' || raw.kind !== 'jarvis-qlora-adapter') return null;
    return raw;
  } catch {
    return null;
  }
}

function hasWeights() {
  try {
    if (!fs.statSync(ADAPTER_CONFIG).isFile()) return false;
    return ADAPTER_WEIGHTS.some((name) => fs.statSync(path.join(ACTIVE_DIR, name)).isFile());
  } catch {
    return false;
  }
}

function pythonCandidates() {
  const list = [];
  if (process.env.JARVIS_PYTHON) list.push(process.env.JARVIS_PYTHON);
  if (process.platform === 'win32') {
    list.push(path.join(TRAINING_DIR, '.venv', 'Scripts', 'python.exe'));
    list.push('python');
  } else {
    list.push(path.join(TRAINING_DIR, '.venv', 'bin', 'python'));
    list.push('python3');
  }
  return list;
}

function findPython() {
  for (const candidate of pythonCandidates()) {
    if (path.isAbsolute(candidate) || candidate.includes(path.sep) || candidate.includes('/')) {
      try {
        if (fs.statSync(candidate).isFile()) return candidate;
      } catch {}
    } else {
      return candidate;
    }
  }
  return '';
}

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function healthy(url) {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

export function localAdapterInfo() {
  const manifest = readManifest();
  const weights = hasWeights();
  const enabled = LOCAL_ADAPTER_MODE !== 'off' && !IS_HOSTED;
  let available = false;
  let detail = reason;
  if (!enabled) {
    detail = LOCAL_ADAPTER_MODE === 'off' ? 'adapter loading is switched off' : 'not available on hosted servers';
  } else if (ADAPTER_URL) {
    available = true;
    detail = '';
  } else if (!manifest) {
    detail = 'no adapter is promoted';
  } else if (!weights) {
    detail = 'adapter files are missing';
  } else if (!fs.existsSync(SERVE_SCRIPT)) {
    detail = 'the local adapter server script is missing';
  } else if (!findPython()) {
    detail = 'no Python runtime was found';
  } else {
    available = true;
    detail = '';
  }
  return {
    enabled,
    available,
    running: state === 'running',
    starting: state === 'starting',
    state,
    model: modelLabel,
    baseModel: typeof manifest?.base_model === 'string' ? manifest.base_model.slice(0, 120) : '',
    reason: detail,
  };
}

// Provider entry for upstream.providerChain(). Returns null until the sidecar is ready.
export function localAdapterProvider() {
  if (state !== 'running' || !baseUrl) return null;
  return { name: 'local-adapter', kind: 'openai', base: `${baseUrl}/v1`, key: 'jarvis-local', model: modelLabel };
}

// Starts the adapter sidecar once. Safe to call on every boot and never throws.
export function ensureLocalAdapter() {
  if (startPromise) return startPromise;
  const info = localAdapterInfo();
  if (!info.available) return Promise.resolve(false);
  if (state === 'running') return Promise.resolve(true);
  state = 'starting';
  reason = '';
  startPromise = (async () => {
    let url = ADAPTER_URL;
    if (url) {
      if (await healthy(url)) {
        baseUrl = url;
        modelLabel = info.baseModel || 'jarvis-adapter';
        state = 'running';
        return true;
      }
      state = 'failed';
      reason = 'the adapter URL did not answer';
      return false;
    }
    const manifest = readManifest();
    const python = findPython();
    let port;
    try {
      port = await freePort();
    } catch {
      state = 'failed';
      reason = 'no free local port';
      return false;
    }
    url = `http://127.0.0.1:${port}`;
    const args = [SERVE_SCRIPT, '--adapter', ACTIVE_DIR, '--host', '127.0.0.1', '--port', String(port)];
    if (typeof manifest?.base_model === 'string' && manifest.base_model) args.push('--base-model', manifest.base_model);
    logged = [];
    try {
      child = spawn(python, args, { cwd: TRAINING_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      state = 'failed';
      reason = 'could not start Python';
      console.warn(`[jarvis] local adapter sidecar failed to start: ${clip(err?.message || err)}`);
      return false;
    }
    const capture = (chunk) => {
      const line = String(chunk || '').trim();
      if (!line) return;
      logged.push(line.slice(-300));
      if (logged.length > 8) logged.shift();
    };
    child.stdout?.on('data', capture);
    child.stderr?.on('data', capture);
    let exited = false;
    // A missing Python binary emits 'error' (not 'exit'); handle it so the server never crashes.
    child.on('error', (err) => {
      exited = true;
      if (state === 'starting') {
        state = 'failed';
        reason = 'could not start Python';
        console.warn(`[jarvis] local adapter sidecar failed to start: ${clip(err?.message || err)}`);
      } else if (state === 'running') {
        state = 'failed';
        baseUrl = '';
        reason = 'adapter service stopped';
        console.warn(`[jarvis] local adapter sidecar error: ${clip(err?.message || err)}`);
      }
    });
    child.on('exit', (code) => {
      exited = true;
      if (state !== 'running') return;
      state = 'failed';
      baseUrl = '';
      reason = `adapter service stopped (exit ${code})`;
      console.warn(`[jarvis] local adapter sidecar stopped (exit ${code})`);
    });
    const deadline = Date.now() + 120_000;
    while (Date.now() < deadline && !exited) {
      if (await healthy(url)) {
        baseUrl = url;
        modelLabel = 'jarvis-adapter';
        state = 'running';
        console.log('[jarvis] local adapter loaded and answering as local-adapter');
        return true;
      }
      await sleep(750);
    }
    if (!exited) {
      try { child.kill(); } catch {}
    }
    state = 'failed';
    reason = exited ? `adapter service exited: ${clip(logged.at(-1) || 'unknown error', 140)}` : 'adapter service did not start in time';
    console.warn(`[jarvis] local adapter not loaded: ${reason}`);
    return false;
  })().finally(() => {
    startPromise = null;
    if (state === 'failed' && child && !child.killed) {
      try { child.kill(); } catch {}
      child = null;
    }
  });
  return startPromise;
}

export function stopLocalAdapter() {
  if (!child) return;
  try { child.kill(); } catch {}
  child = null;
  if (!ADAPTER_URL && state === 'running') state = 'idle';
  baseUrl = '';
}
