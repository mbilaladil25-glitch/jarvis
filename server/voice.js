import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { TRAINING_DIR, VOICE_ENABLED, VOICE_MODEL } from './config.js';
import { checkPythonImports, findPython, importFailureText, peekPythonImports } from './py-probe.js';

// Push-to-talk speech-to-text on the local computer. The browser records 16 kHz
// mono samples and posts them to /api/voice/transcribe. This module pipes the
// audio to a small faster-whisper sidecar (training/voice_transcribe.py).
// Hosted servers do not have the model or Python packages, so it reports off.

const IS_HOSTED = Boolean(process.env.RENDER || process.env.RENDER_SERVICE_ID || process.env.RENDER_EXTERNAL_URL);
const SAMPLE_RATE = 16000;
const MIN_SAMPLES = Math.round(SAMPLE_RATE * 0.35);
const MAX_SAMPLES = SAMPLE_RATE * 60;
const SCRIPT = path.join(TRAINING_DIR, 'voice_transcribe.py');
const VOICE_MODULES = ['faster_whisper'];

let state = 'idle'; // idle | starting | running | failed | off
let child = null;
let baseUrl = '';
let reason = '';
let startPromise = null;
let logged = [];

const clip = (value, max = 200) => {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

export class VoiceError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'VoiceError';
    this.status = status;
  }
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

function hostedReason() {
  return 'local voice transcription is not available on hosted servers';
}

function voiceScript() {
  if (!VOICE_ENABLED) return { blocked: 'voice input is switched off', python: '' };
  if (IS_HOSTED) return { blocked: hostedReason(), python: '' };
  if (!fs.existsSync(SCRIPT)) return { blocked: 'the voice service script is missing', python: '' };
  const python = findPython();
  if (!python) return { blocked: 'no Python runtime was found', python: '' };
  return { blocked: '', python };
}

export function voiceStatus() {
  let detail = reason;
  let available = false;
  const setup = voiceScript();
  if (setup.blocked) {
    detail = setup.blocked;
  } else {
    const probe = peekPythonImports(setup.python, VOICE_MODULES);
    if (probe?.ok) {
      available = true;
    } else {
      detail = importFailureText(probe, 'faster-whisper');
    }
  }
  return {
    enabled: VOICE_ENABLED && !IS_HOSTED,
    available,
    running: state === 'running',
    starting: state === 'starting',
    model: VOICE_MODEL,
    reason: state === 'running' ? '' : detail,
  };
}

// Waits for the Python import check, then returns voiceStatus().
export async function checkVoiceStatus() {
  const setup = voiceScript();
  if (setup.python) await checkPythonImports(setup.python, VOICE_MODULES);
  return voiceStatus();
}

async function healthy(url) {
  try {
    const res = await fetch(`${url}/health`, { signal: AbortSignal.timeout(1500) });
    return res.ok;
  } catch {
    return false;
  }
}

async function ensureVoice() {
  if (state === 'running' && baseUrl) return baseUrl;
  const status = await checkVoiceStatus();
  if (!status.available) {
    const message = status.enabled
      ? 'The local voice service is not ready. Check that faster-whisper is installed for Python.'
      : 'Voice input needs the local JARVIS server on your computer. Type your message instead.';
    throw new VoiceError(message, 503);
  }
  if (!startPromise) {
    state = 'starting';
    reason = '';
    startPromise = (async () => {
      const python = findPython();
      let port;
      try {
        port = await freePort();
      } catch {
        state = 'failed';
        reason = 'no free local port';
        return '';
      }
      const url = `http://127.0.0.1:${port}`;
      const args = [SCRIPT, '--host', '127.0.0.1', '--port', String(port), '--model', VOICE_MODEL];
      logged = [];
      try {
        child = spawn(python, args, { cwd: TRAINING_DIR, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      } catch (err) {
        state = 'failed';
        reason = 'could not start Python';
        console.warn(`[jarvis] voice sidecar failed to start: ${clip(err?.message || err)}`);
        return '';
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
      // A missing Python binary emits 'error' (not 'exit'); handle it so the request fails cleanly.
      child.on('error', (err) => {
        exited = true;
        if (state === 'starting') {
          state = 'failed';
          reason = 'could not start Python';
          console.warn(`[jarvis] voice sidecar failed to start: ${clip(err?.message || err)}`);
        } else if (state === 'running') {
          state = 'failed';
          baseUrl = '';
          reason = 'voice service stopped';
          console.warn(`[jarvis] voice sidecar error: ${clip(err?.message || err)}`);
        }
      });
      child.on('exit', (code) => {
        exited = true;
        if (state !== 'running') return;
        state = 'failed';
        baseUrl = '';
        reason = `voice service stopped (exit ${code})`;
        console.warn(`[jarvis] voice sidecar stopped (exit ${code})`);
      });
      const deadline = Date.now() + 150_000;
      while (Date.now() < deadline && !exited) {
        if (await healthy(url)) {
          baseUrl = url;
          state = 'running';
          console.log(`[jarvis] local voice ready (${VOICE_MODEL})`);
          return url;
        }
        await sleep(750);
      }
      try { if (child) child.kill(); } catch {}
      child = null;
      state = 'failed';
      reason = exited
        ? `voice service exited: ${clip(logged.at(-1) || 'unknown error', 140)}`
        : 'voice service did not start in time';
      console.warn(`[jarvis] local voice not ready: ${reason}`);
      return '';
    })().finally(() => {
      startPromise = null;
    });
  }
  const url = await startPromise;
  if (!url) throw new VoiceError('The local voice service is not ready. Check that faster-whisper is installed for Python.', 503);
  return url;
}

export function wavFromSamples(samples) {
  if (!Array.isArray(samples)) throw new VoiceError('Audio samples must be a list of numbers.', 400);
  if (samples.length < MIN_SAMPLES) throw new VoiceError('That recording is too short. Hold the key and speak, then release.', 400);
  if (samples.length > MAX_SAMPLES) throw new VoiceError('That recording is longer than 60 seconds. Keep it shorter.', 400);
  const buf = Buffer.alloc(44 + samples.length * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + samples.length * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(SAMPLE_RATE, 24);
  buf.writeUInt32LE(SAMPLE_RATE * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(samples.length * 2, 40);
  for (let i = 0; i < samples.length; i += 1) {
    const value = Number(samples[i]);
    if (!Number.isFinite(value)) throw new VoiceError('Audio samples must be finite numbers.', 400);
    const clamped = Math.max(-1, Math.min(1, value));
    buf.writeInt16LE(Math.round(clamped * 32767), 44 + i * 2);
  }
  return buf;
}

export async function transcribeSamples(samples, { fast = true } = {}) {
  const wav = wavFromSamples(samples);
  const url = await ensureVoice();
  let res;
  try {
    res = await fetch(`${url}/transcribe?fast=${fast ? '1' : '0'}`, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body: wav,
      signal: AbortSignal.timeout(fast ? 45_000 : 90_000),
    });
  } catch {
    throw new VoiceError('The local voice service did not answer. Try again in a moment.', 503);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) {
    throw new VoiceError(clip(data?.error || 'The local voice service could not transcribe that.', 200), 503);
  }
  return { ok: true, text: String(data.text || '').replace(/\s+/g, ' ').trim() };
}

export function closeVoice() {
  if (!child) return;
  try { child.kill(); } catch {}
  child = null;
  if (state === 'running') state = 'idle';
  baseUrl = '';
}
