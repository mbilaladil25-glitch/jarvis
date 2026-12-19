import {
  UPSTREAM_BASE, UPSTREAM_PROVIDER, UPSTREAM_MODEL,
  MODEL_BASE, MODEL_KEY, MODEL_NAME, JARVIS_PROVIDER,
} from './config.js';
import { localAdapterProvider } from './local-adapter.js';

export class UpstreamError extends Error {
  constructor(message, status = 502, detail = '') {
    super(message);
    this.name = 'UpstreamError';
    this.status = status;
    this.detail = detail;
  }
}

const clip = (s, n = 220) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);

export function providerChain() {
  const chain = [];
  const seen = new Set();
  const add = (entry) => {
    const key = `${entry.kind}|${entry.base}|${entry.model}`;
    if (seen.has(key)) return;
    seen.add(key);
    chain.push(entry);
  };
  const local = localAdapterProvider();
  if (local) add(local);
  if (MODEL_BASE && MODEL_KEY && MODEL_NAME) {
    add({ name: 'custom-model', kind: 'openai', base: MODEL_BASE, key: MODEL_KEY, model: MODEL_NAME });
  }
  if (JARVIS_PROVIDER === 'groq' && process.env.GROQ_API_KEY) {
    add({ name: 'groq', kind: 'openai', base: 'https://api.groq.com/openai/v1', key: process.env.GROQ_API_KEY, model: MODEL_NAME || 'llama-3.3-70b-versatile' });
  }
  if (JARVIS_PROVIDER === 'gemini' && process.env.GEMINI_API_KEY) {
    add({ name: 'gemini', kind: 'openai', base: 'https://generativelanguage.googleapis.com/v1beta/openai', key: process.env.GEMINI_API_KEY, model: MODEL_NAME || 'gemini-2.5-flash' });
  }
  if (JARVIS_PROVIDER === 'openrouter' && process.env.OPENROUTER_API_KEY) {
    add({ name: 'openrouter', kind: 'openai', base: 'https://openrouter.ai/api/v1', key: process.env.OPENROUTER_API_KEY, model: MODEL_NAME || 'openai/gpt-4.1-mini' });
  }
  if (JARVIS_PROVIDER === 'openai' && process.env.OPENAI_API_KEY) {
    add({ name: 'openai', kind: 'openai', base: 'https://api.openai.com/v1', key: process.env.OPENAI_API_KEY, model: MODEL_NAME || 'gpt-4.1-mini' });
  }
  add({ name: 'jarvis-core', kind: 'helix', base: UPSTREAM_BASE, provider: UPSTREAM_PROVIDER, model: UPSTREAM_MODEL });
  return chain;
}

// The small local adapter has no vision path, so image turns skip it.
function chainFor(messages) {
  const chain = providerChain();
  const hasImage = Array.isArray(messages) && messages.some((m) => Array.isArray(m?.content) && m.content.some((p) => p?.type === 'image_url'));
  return hasImage ? chain.filter((p) => p.name !== 'local-adapter') : chain;
}

async function errorFromResponse(res) {
  let detail = '';
  try {
    const raw = await res.text();
    let msg = raw;
    try {
      const j = JSON.parse(raw);
      if (typeof j?.error === 'string') msg = j.error;
      else if (j?.error?.message) msg = j.error.message;
      else if (typeof j?.message === 'string') msg = j.message;
    } catch {}
    detail = clip(msg, 200);
  } catch {}
  return new UpstreamError(`upstream HTTP ${res.status}`, res.status, detail);
}

async function requestModel(provider, { messages, system, stream, signal, maxTokens }) {
  const headers = {
    'content-type': 'application/json',
    accept: stream ? 'text/event-stream, application/json' : 'application/json',
    'user-agent': 'JarvisAI/1.0',
  };
  let url;
  let payload;
  if (provider.kind === 'helix') {
    url = `${provider.base}/chat`;
    payload = { messages, system, stream: Boolean(stream), provider: provider.provider, model: provider.model };
  } else {
    url = `${provider.base}/chat/completions`;
    headers.authorization = `Bearer ${provider.key}`;
    payload = { model: provider.model, messages: [{ role: 'system', content: system }, ...messages], stream: Boolean(stream) };
    if (maxTokens) payload.max_tokens = maxTokens;
  }
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(payload), signal });
  } catch (err) {
    const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
    throw new UpstreamError(timedOut ? 'model request timed out' : 'model service unreachable', 502, clip(err?.message, 120));
  }
  if (!res.ok) throw await errorFromResponse(res);
  return { res, provider };
}

function extractText(kind, data) {
  if (!data || typeof data !== 'object') return '';
  if (kind === 'helix') {
    if (typeof data.text === 'string') return data.text;
    if (typeof data.reply === 'string') return data.reply;
    const msg = data.choices?.[0]?.message?.content;
    return typeof msg === 'string' ? msg : '';
  }
  const msg = data.choices?.[0]?.message?.content;
  return typeof msg === 'string' ? msg : '';
}

function extractToken(kind, evt) {
  if (!evt || typeof evt !== 'object') return '';
  if (kind === 'helix') {
    if (typeof evt.token === 'string') return evt.token;
    if (typeof evt.text === 'string') return evt.text;
    const msg = evt.choices?.[0]?.delta?.content ?? evt.choices?.[0]?.message?.content;
    return typeof msg === 'string' ? msg : '';
  }
  const d = evt.choices?.[0]?.delta?.content ?? evt.choices?.[0]?.message?.content;
  return typeof d === 'string' ? d : '';
}

function errorText(evt) {
  if (typeof evt?.error === 'string') return evt.error;
  if (evt?.error?.message) return evt.error.message;
  return 'model stream error';
}

async function readFullText(res, kind) {
  const raw = await res.text();
  if (!raw.trim()) return '';
  let data;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new UpstreamError('model sent an invalid reply', 502);
  }
  if (data?.error) throw new UpstreamError('model returned an error', 502, clip(errorText(data)));
  return extractText(kind, data);
}

function processLine(line, kind) {
  const out = { tokens: [], done: false, error: '' };
  if (!line.startsWith('data:')) return out;
  const payload = line.slice(5).trim();
  if (!payload) return out;
  if (payload === '[DONE]') {
    out.done = true;
    return out;
  }
  let evt;
  try {
    evt = JSON.parse(payload);
  } catch {
    return out;
  }
  if (evt?.error) {
    out.error = errorText(evt);
    return out;
  }
  const token = extractToken(kind, evt);
  if (token) out.tokens.push(token);
  return out;
}

async function* tokensFromSse(body, kind) {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  let finished = false;
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      buf += done ? `${decoder.decode()}\n` : decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).replace(/\r$/, '');
        buf = buf.slice(idx + 1);
        const out = processLine(line, kind);
        if (out.error) throw new UpstreamError('model stream error', 502, clip(out.error));
        for (const token of out.tokens) yield token;
        if (out.done) {
          finished = true;
          break;
        }
      }
      if (done) break;
    }
  } finally {
    try { await reader.cancel(); } catch {}
  }
}

export async function openStream({ messages, system, signal }) {
  let lastError = null;
  for (const provider of chainFor(messages)) {
    if (signal?.aborted) break;
    try {
      const { res, provider: p } = await requestModel(provider, { messages, system, stream: true, signal });
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('text/event-stream') && res.body) {
        return { provider: p.name, tokens: tokensFromSse(res.body, p.kind) };
      }
      const text = await readFullText(res, p.kind);
      if (!text.trim()) throw new UpstreamError('model returned an empty reply', 502);
      return { provider: p.name, tokens: (async function* () { yield text; })() };
    } catch (err) {
      lastError = err;
      if (signal?.aborted) break;
      console.warn(`[jarvis] stream provider failed: ${provider.name} (${err?.status || 'error'}) ${err?.detail || err?.message || ''}`.trim());
    }
  }
  throw lastError || new UpstreamError('no model provider is available', 503);
}

export async function completeChat({ messages, system, signal, maxTokens }) {
  let lastError = null;
  for (const provider of chainFor(messages)) {
    if (signal?.aborted) break;
    try {
      const { res, provider: p } = await requestModel(provider, { messages, system, stream: false, signal, maxTokens });
      const text = await readFullText(res, p.kind);
      if (!text.trim()) throw new UpstreamError('model returned an empty reply', 502);
      return { text, provider: p.name };
    } catch (err) {
      lastError = err;
      if (signal?.aborted) break;
      console.warn(`[jarvis] provider failed: ${provider.name} (${err?.status || 'error'}) ${err?.detail || err?.message || ''}`.trim());
    }
  }
  throw lastError || new UpstreamError('no model provider is available', 503);
}
