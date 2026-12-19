import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { TRAINING_DIR } from './config.js';

// Checks that a Python runtime can really import the packages a local sidecar
// needs. A missing package or a broken install reports as unavailable.
// Results are cached and refreshed in the background so status routes stay fast.

const PROBE_TIMEOUT_MS = 60_000;
const OK_TTL_MS = 30 * 60 * 1000;
const FAIL_TTL_MS = 5 * 60 * 1000;
const FAIL_MARKER = 'JARVIS_IMPORT_FAILED:';
const MAX_ERROR = 160;

const PROBE_CODE = [
  'import importlib, sys',
  'for name in sys.argv[1:]:',
  '    try:',
  '        importlib.import_module(name)',
  '    except Exception as exc:',
  '        text = f"{type(exc).__name__}: {exc}".replace("\\n", " ")',
  `        print("${FAIL_MARKER}" + name + " -> " + text, flush=True)`,
  '        raise SystemExit(1)',
  'print("ok", flush=True)',
].join('\n');

const entries = new Map();

const keyFor = (python, modules) => `${python}\u0000${modules.join(',')}`;

function clip(value, max = MAX_ERROR) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
}

// Finds the Python used for local sidecars: JARVIS_PYTHON, then training/.venv, then PATH.
export function findPython() {
  const candidates = [];
  if (process.env.JARVIS_PYTHON) candidates.push(process.env.JARVIS_PYTHON);
  if (process.platform === 'win32') {
    candidates.push(path.join(TRAINING_DIR, '.venv', 'Scripts', 'python.exe'));
    candidates.push('python');
  } else {
    candidates.push(path.join(TRAINING_DIR, '.venv', 'bin', 'python'));
    candidates.push('python3');
  }
  for (const candidate of candidates) {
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

// Turns a probe result into the text shown in status reasons.
export function importFailureText(probe, label) {
  if (!probe) return `checking that Python can import ${label}`;
  if (probe.startFailed) return 'could not start Python';
  return `Python cannot import ${label} (${probe.error})`;
}

function runProbe(python, modules) {
  return new Promise((resolve) => {
    let settled = false;
    let stdout = '';
    let stderr = '';
    let timer = null;
    let child = null;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(result);
    };
    try {
      child = spawn(python, ['-c', PROBE_CODE, ...modules], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      });
    } catch {
      finish({ ok: false, startFailed: true, error: 'could not start Python' });
      return;
    }
    child.stdout?.on('data', (chunk) => { stdout = (stdout + String(chunk)).slice(-4000); });
    child.stderr?.on('data', (chunk) => { stderr = (stderr + String(chunk)).slice(-4000); });
    child.on('error', () => finish({ ok: false, startFailed: true, error: 'could not start Python' }));
    child.on('close', (code, signal) => {
      if (code === 0) {
        finish({ ok: true, startFailed: false, error: '' });
        return;
      }
      const marked = stdout.split(/\r?\n/).find((line) => line.startsWith(FAIL_MARKER));
      if (marked) {
        finish({ ok: false, startFailed: false, error: clip(marked.slice(FAIL_MARKER.length)) });
        return;
      }
      const lines = `${stderr}\n${stdout}`.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const fallback = signal ? `package check failed (${signal})` : `package check failed (exit ${code})`;
      finish({ ok: false, startFailed: false, error: clip(lines.at(-1) || fallback) });
    });
    timer = setTimeout(() => {
      try { child?.kill(); } catch {}
      finish({ ok: false, startFailed: false, error: 'package check timed out' });
    }, PROBE_TIMEOUT_MS);
  });
}

function entryFor(python, modules) {
  const key = keyFor(python, modules);
  let entry = entries.get(key);
  if (!entry) {
    entry = { ok: false, startFailed: false, error: '', at: 0, pending: null };
    entries.set(key, entry);
  }
  return entry;
}

function fresh(entry) {
  if (!entry || !entry.at) return false;
  return Date.now() - entry.at < (entry.ok ? OK_TTL_MS : FAIL_TTL_MS);
}

function snapshot(entry) {
  return { ok: entry.ok, error: entry.error, startFailed: entry.startFailed };
}

function refresh(python, modules, entry) {
  if (entry.pending) return entry.pending;
  entry.pending = runProbe(python, modules).then((result) => {
    entry.ok = Boolean(result.ok);
    entry.startFailed = Boolean(result.startFailed);
    entry.error = result.error || '';
    entry.at = Date.now();
    entry.pending = null;
    return snapshot(entry);
  });
  return entry.pending;
}

// Async: waits only for the first check. A stale result is returned at once and refreshed in the background.
export async function checkPythonImports(python, modules) {
  const entry = entryFor(python, modules);
  if (fresh(entry)) return snapshot(entry);
  const pending = refresh(python, modules, entry);
  if (entry.at) return snapshot(entry);
  return pending;
}

// Sync: returns the last real result, or null until the first check finishes. Refreshes stale results in the background.
export function peekPythonImports(python, modules) {
  const entry = entryFor(python, modules);
  if (!fresh(entry)) refresh(python, modules, entry);
  return entry.at ? snapshot(entry) : null;
}
