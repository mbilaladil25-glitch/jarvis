import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { JOURNAL_PATH, JOURNAL_ENABLED, JOURNAL_TOKEN } from './config.js';

let db = null;
let failed = false;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

function clipErr(err) {
  return clip(err?.message || err || 'unknown error', 180);
}

function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const STOP_WORDS = new Set([
  'required', 'invalid', 'expired', 'missing', 'wrong', 'correct', 'incorrect', 'blank', 'empty',
  'hidden', 'protected', 'needed', 'optional', 'strong', 'weak', 'same', 'changed', 'reset',
  'unknown', 'available', 'enabled', 'disabled', 'set', 'not', 'too', 'short', 'long',
  'undefined', 'null', 'none', 'true', 'false', 'valid', 'okay', 'ok', 'working', 'different',
  'unique', 'private', 'public', 'secret', 'password', 'token', 'string', 'value', 'field',
  'format', 'configured', 'present', 'absent', 'encrypted', 'hashed', 'stored', 'saved', 'found',
  'denied', 'accepted', 'rejected', 'granted', 'unset', 'provided', 'matched',
]);

function looksLikeSecret(value, label) {
  const clean = String(value || '').trim();
  if (clean.length < 4 || clean.includes('[REDACTED')) return false;
  if (STOP_WORDS.has(clean.toLowerCase())) return false;
  const strongLabel = /^(?:password|passwd|passcode|passphrase|pwd|pass)\b/i.test(label)
    || /api[ _-]?key|access[ _-]?key|private[ _-]?key/i.test(label);
  if (strongLabel) return true;
  if (/[0-9]/.test(clean) || /[^A-Za-z\s]/.test(clean)) return true;
  if (/[a-z]/.test(clean) && /[A-Z]/.test(clean)) return true;
  return clean.length >= 16;
}

// Removes common secrets and contact data before anything reaches the journal.
// Raw matched values are returned so later fields in the same exchange can scrub repeats.
export function redactSecrets(input, extraSecrets = []) {
  let text = typeof input === 'string' ? input : input === undefined || input === null ? '' : JSON.stringify(input);
  if (!text) return { text: '', count: 0, secrets: [] };
  const captured = new Set();
  let count = 0;

  const remember = (...values) => {
    for (const value of values) {
      if (typeof value !== 'string') continue;
      const clean = value.trim();
      if (clean.length >= 4 && !clean.includes('[REDACTED') && !STOP_WORDS.has(clean.toLowerCase()) && captured.size < 64) captured.add(clean);
    }
  };

  const sub = (regex, replacement, onMatch) => {
    text = text.replace(regex, (...args) => {
      count += 1;
      if (onMatch) onMatch(args[0], args.slice(1, -2));
      return typeof replacement === 'function' ? replacement(...args) : replacement;
    });
  };

  sub(/-----BEGIN [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/g, '[REDACTED_PRIVATE_KEY]', (m) => remember(m));
  sub(/\b(authorization\s*[:=]\s*)(bearer|basic|token)\s+([^\s"',;}]+)/gi, (m, prefix, scheme) => `${prefix}${scheme} [REDACTED]`, (m, g) => remember(g[2]));
  sub(
    /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/gi,
    (m) => `${m.split(/\s+/)[0]} [REDACTED]`,
    (m) => remember(m.split(/\s+/)[1]),
  );
  sub(
    /\bBasic\s+((?=[A-Za-z0-9._~+/=-]*[A-Z0-9+/=])[A-Za-z0-9._~+/=-]{6,})/g,
    (m) => `${m.split(/\s+/)[0]} [REDACTED]`,
    (m, g) => remember(g[0]),
  );
  sub(
    /\b([A-Z][A-Z0-9_]*(?:KEY|TOKEN|SECRET|PASSWORD|PASS|PAT|AUTH)[A-Z0-9_]*\s*=\s*)(?:"([^"\r\n]{3,})"|'([^'\r\n]{3,})'|([^\s"']{3,}))/g,
    (m, prefix) => `${prefix}[REDACTED]`,
    (m, g) => remember(g[1], g[2], g[3]),
  );

  const quotedKeys = 'password|passwd|pwd|passcode|passphrase|pass|secret|api[ _-]?key|apikey|access[ _-]?key|access[ _-]?token|refresh[ _-]?token|id[ _-]?token|client[ _-]?secret|private[ _-]?key|session[ _-]?id|authorization|auth[ _-]?token|token';
  sub(
    new RegExp(`(["'](?:${quotedKeys})["']\\s*[:=]\\s*)(["'])([^"'\\r\\n]{0,1000})\\2`, 'gi'),
    (m, prefix, quote) => `${prefix}${quote}[REDACTED]${quote}`,
    (m, g) => remember(g[2]),
  );
  sub(
    new RegExp(`(${quotedKeys})(\\s*[:=]\\s*)(["'])([^"'\\r\\n]{0,1000})\\3`, 'gi'),
    (m, key, sep, quote) => `${key}${sep}${quote}[REDACTED]${quote}`,
    (m, g) => remember(g[3]),
  );
  sub(
    new RegExp(`(${quotedKeys})(\\s*[:=]\\s*)(?!Bearer\\b|Basic\\b|Token\\b|\\[REDACTED)([^\\s"',;}]{3,})`, 'gi'),
    (m, key, sep) => `${key}${sep}[REDACTED]`,
    (m, g) => remember(g[2]),
  );
  const naturalRe = /\b((?:api[ _-]?key|access[ _-]?key|private[ _-]?key|passphrase|password|passcode|passwd|pwd|pass|secret|token|key)\s+(?:is|was)\s+)(?:(["'])([^"'\r\n]{3,200})\2|([^\s,.;"']{3,}))/gi;
  text = text.replace(naturalRe, (match, prefix, quote, quotedValue, bareValue) => {
    const value = quotedValue ?? bareValue ?? '';
    if (!looksLikeSecret(value, prefix)) return match;
    count += 1;
    remember(value);
    return quote ? `${prefix}${quote}[REDACTED]${quote}` : `${prefix}[REDACTED]`;
  });
  sub(
    /\b(https?:\/\/)([^/\s:@]+):([^/\s@]+)@/gi,
    (m, scheme) => `${scheme}[REDACTED]@`,
    (m, g) => remember(g[2]),
  );
  sub(/\bhttps?:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/_-]+/gi, '[REDACTED_WEBHOOK]', (m) => remember(m));
  sub(/\bhttps?:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/webhooks\/\d+\/[A-Za-z0-9_-]+/gi, '[REDACTED_WEBHOOK]', (m) => remember(m));

  sub(/\b(?:gsk_|sk-ant-|sk-or-|sk-proj-|sk-|xai-|hf_|rnd_|glpat-|npm_|pypi-)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED_SECRET]', (m) => remember(m));
  sub(/\bAIza[0-9A-Za-z_-]{25,}\b/g, '[REDACTED_SECRET]', (m) => remember(m));
  sub(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, '[REDACTED_SECRET]', (m) => remember(m));
  sub(/\b(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{12,}\b/g, '[REDACTED_SECRET]', (m) => remember(m));
  sub(/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g, '[REDACTED_TOKEN]', (m) => remember(m));
  sub(/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g, '[REDACTED_TOKEN]', (m) => remember(m));
  sub(/\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g, '[REDACTED_TOKEN]', (m) => remember(m));
  sub(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, '[REDACTED_TOKEN]', (m) => remember(m));
  sub(/\b\d{8,12}:[A-Za-z0-9_-]{30,}\b/g, '[REDACTED_TOKEN]', (m) => remember(m));
  sub(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[REDACTED_EMAIL]', (m) => remember(m));

  const all = new Set(captured);
  for (const value of Array.isArray(extraSecrets) ? extraSecrets : []) {
    if (typeof value === 'string') {
      const clean = value.trim();
      if (clean.length >= 3 && !clean.includes('[REDACTED')) all.add(clean);
    }
  }
  const secrets = [...all].sort((a, b) => b.length - a.length);
  for (const secret of secrets) {
    const re = new RegExp(escapeRegExp(secret), 'g');
    text = text.replace(re, () => {
      count += 1;
      return '[REDACTED]';
    });
  }
  return { text, count, secrets };
}

function getDb() {
  if (!JOURNAL_ENABLED || failed) return null;
  if (db) return db;
  try {
    fs.mkdirSync(path.dirname(JOURNAL_PATH), { recursive: true });
    db = new DatabaseSync(JOURNAL_PATH);
    db.exec('PRAGMA journal_mode = WAL');
    db.exec('PRAGMA synchronous = NORMAL');
    db.exec('PRAGMA foreign_keys = ON');
    db.exec('PRAGMA busy_timeout = 3000');
    db.exec(`
      CREATE TABLE IF NOT EXISTS chats (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        session_id TEXT,
        user_text TEXT NOT NULL,
        assistant_text TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT '',
        model TEXT NOT NULL DEFAULT 'Jarvis',
        tool_name TEXT,
        status TEXT NOT NULL DEFAULT 'ok',
        error TEXT NOT NULL DEFAULT '',
        rating INTEGER,
        duration_ms INTEGER NOT NULL DEFAULT 0,
        has_image INTEGER NOT NULL DEFAULT 0,
        redactions INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS tool_runs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        chat_id INTEGER NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
        created_at TEXT NOT NULL,
        tool TEXT NOT NULL,
        args TEXT NOT NULL DEFAULT '{}',
        ok INTEGER NOT NULL DEFAULT 1,
        result TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        redactions INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_chats_created ON chats(created_at);
      CREATE INDEX IF NOT EXISTS idx_chats_rating ON chats(rating);
      CREATE INDEX IF NOT EXISTS idx_tool_runs_chat ON tool_runs(chat_id);
    `);
    return db;
  } catch (err) {
    failed = true;
    console.warn(`[jarvis] journal unavailable: ${clipErr(err)}`);
    return null;
  }
}

export function journalEnabled() {
  if (!JOURNAL_ENABLED || failed) return false;
  return Boolean(getDb());
}

export function closeJournal() {
  if (!db) return;
  try { db.close(); } catch {}
  db = null;
}

function safeArgs(value) {
  if (typeof value !== 'string') return value ?? {};
  try { return JSON.parse(value); } catch { return value; }
}

export function recordExchange({
  userText,
  assistantText,
  provider = '',
  model = 'Jarvis',
  toolName = null,
  status = 'ok',
  error = '',
  durationMs = 0,
  sessionId = null,
  hasImage = false,
  toolRuns = [],
}) {
  const conn = getDb();
  if (!conn) return null;
  try {
    const created = new Date().toISOString();
    const known = new Set();
    const redactField = (value, max) => {
      const result = redactSecrets(clip(value, max), [...known]);
      for (const secret of result.secrets) known.add(secret);
      return result;
    };
    const user = redactField(userText, 12000);
    const assistant = redactField(assistantText, 24000);
    const errText = redactField(error, 600);
    let totalRedactions = user.count + assistant.count + errText.count;
    const runs = [];
    for (const run of Array.isArray(toolRuns) ? toolRuns.slice(0, 12) : []) {
      const args = redactField(JSON.stringify(run?.args ?? {}), 4000);
      const result = redactField(run?.result, 12000);
      totalRedactions += args.count + result.count;
      runs.push({
        tool: clip(run?.name || run?.tool || 'tool', 40),
        args: clip(args.text || '{}', 3000),
        ok: run?.ok ? 1 : 0,
        result: clip(result.text, 12000),
        durationMs: Math.max(0, toInt(run?.durationMs, 0)),
        redactions: args.count + result.count,
      });
    }

    conn.exec('BEGIN IMMEDIATE');
    try {
      const info = conn.prepare(`
        INSERT INTO chats
          (created_at, session_id, user_text, assistant_text, provider, model, tool_name, status, error, duration_ms, has_image, redactions)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        created,
        sessionId ? clip(sessionId, 80) : null,
        clip(user.text, 6000),
        clip(assistant.text, 12000),
        clip(provider, 60),
        clip(model, 80),
        toolName ? clip(toolName, 40) : null,
        ['ok', 'error', 'partial'].includes(status) ? status : 'ok',
        clip(errText.text, 500),
        Math.max(0, toInt(durationMs, 0)),
        hasImage ? 1 : 0,
        totalRedactions,
      );
      const chatId = Number(info.lastInsertRowid);
      const insertTool = conn.prepare(`
        INSERT INTO tool_runs (chat_id, created_at, tool, args, ok, result, duration_ms, redactions)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      `);
      for (const run of runs) {
        insertTool.run(chatId, new Date().toISOString(), run.tool, run.args, run.ok, run.result, run.durationMs, run.redactions);
      }
      conn.exec('COMMIT');
      return chatId;
    } catch (err) {
      try { conn.exec('ROLLBACK'); } catch {}
      throw err;
    }
  } catch (err) {
    console.warn(`[jarvis] journal write failed: ${clipErr(err)}`);
    return null;
  }
}

function toolRow(row) {
  return {
    id: row.id,
    createdAt: row.created_at,
    tool: row.tool,
    args: safeArgs(row.args),
    ok: Boolean(row.ok),
    result: row.result,
    durationMs: row.duration_ms,
    redactions: row.redactions,
  };
}

function chatRow(row, tools) {
  return {
    id: row.id,
    createdAt: row.created_at,
    sessionId: row.session_id || null,
    userText: row.user_text,
    assistantText: row.assistant_text,
    provider: row.provider,
    model: row.model,
    tool: row.tool_name || null,
    status: row.status,
    error: row.error || '',
    rating: row.rating === null || row.rating === undefined ? null : row.rating,
    durationMs: row.duration_ms,
    hasImage: Boolean(row.has_image),
    redactions: row.redactions,
    tools: tools.map(toolRow),
  };
}

function toolsFor(conn, ids) {
  const map = new Map();
  if (!ids.length) return map;
  const placeholders = ids.map(() => '?').join(',');
  const rows = conn.prepare(`SELECT * FROM tool_runs WHERE chat_id IN (${placeholders}) ORDER BY id ASC`).all(...ids);
  for (const row of rows) {
    if (!map.has(row.chat_id)) map.set(row.chat_id, []);
    map.get(row.chat_id).push(row);
  }
  return map;
}

export function journalStats() {
  const conn = getDb();
  if (!conn) return { enabled: false, chats: 0, toolRuns: 0, redactions: 0, rated: 0, oldest: null, newest: null };
  try {
    const chats = conn.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(redactions), 0) AS redactions, MIN(created_at) AS oldest, MAX(created_at) AS newest FROM chats').get();
    const tools = conn.prepare('SELECT COUNT(*) AS n FROM tool_runs').get();
    const rated = conn.prepare('SELECT COUNT(*) AS n FROM chats WHERE rating IS NOT NULL').get();
    return {
      enabled: true,
      chats: Number(chats.n) || 0,
      toolRuns: Number(tools.n) || 0,
      redactions: Number(chats.redactions) || 0,
      rated: Number(rated.n) || 0,
      oldest: chats.oldest || null,
      newest: chats.newest || null,
    };
  } catch (err) {
    console.warn(`[jarvis] journal stats failed: ${clipErr(err)}`);
    return { enabled: true, chats: 0, toolRuns: 0, redactions: 0, rated: 0, oldest: null, newest: null };
  }
}

export function listJournal({ limit = 20, offset = 0 } = {}) {
  const conn = getDb();
  if (!conn) return { enabled: false, total: 0, entries: [] };
  const cap = Math.min(100, Math.max(1, toInt(limit, 20)));
  const skip = Math.max(0, toInt(offset, 0));
  try {
    const total = Number(conn.prepare('SELECT COUNT(*) AS n FROM chats').get().n) || 0;
    const rows = conn.prepare('SELECT * FROM chats ORDER BY id DESC LIMIT ? OFFSET ?').all(cap, skip);
    const tools = toolsFor(conn, rows.map((r) => r.id));
    return { enabled: true, total, entries: rows.map((r) => chatRow(r, tools.get(r.id) || [])) };
  } catch (err) {
    console.warn(`[jarvis] journal list failed: ${clipErr(err)}`);
    return { enabled: true, total: 0, entries: [] };
  }
}

export function exportJournal({ limit = 1000, offset = 0 } = {}) {
  const conn = getDb();
  if (!conn) return { enabled: false, total: 0, entries: [] };
  const cap = Math.min(10000, Math.max(1, toInt(limit, 1000)));
  const skip = Math.max(0, toInt(offset, 0));
  try {
    const where = "status = 'ok' AND assistant_text <> ''";
    const total = Number(conn.prepare(`SELECT COUNT(*) AS n FROM chats WHERE ${where}`).get().n) || 0;
    const rows = conn.prepare(`SELECT * FROM chats WHERE ${where} ORDER BY id ASC LIMIT ? OFFSET ?`).all(cap, skip);
    const tools = toolsFor(conn, rows.map((r) => r.id));
    const entries = rows.map((r) => {
      const full = chatRow(r, tools.get(r.id) || []);
      return {
        id: full.id,
        createdAt: full.createdAt,
        messages: [
          { role: 'user', content: full.userText },
          { role: 'assistant', content: full.assistantText },
        ],
        provider: full.provider,
        model: full.model,
        tool: full.tool,
        rating: full.rating,
        tools: full.tools,
      };
    });
    return { enabled: true, total, entries };
  } catch (err) {
    console.warn(`[jarvis] journal export failed: ${clipErr(err)}`);
    return { enabled: true, total: 0, entries: [] };
  }
}

export function rateJournal(id, rating) {
  const conn = getDb();
  if (!conn) return false;
  const entryId = toInt(id, 0);
  if (entryId <= 0) return false;
  const value = rating === 1 || rating === -1 ? rating : 0;
  try {
    const info = conn.prepare('UPDATE chats SET rating = ? WHERE id = ?').run(value, entryId);
    return Number(info.changes) > 0;
  } catch (err) {
    console.warn(`[jarvis] journal rate failed: ${clipErr(err)}`);
    return false;
  }
}

function tokensMatch(given, expected) {
  const a = Buffer.from(String(given));
  const b = Buffer.from(String(expected));
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

// Local requests can always manage the journal. Remote requests need JARVIS_JOURNAL_TOKEN.
export function canManageJournal(req) {
  const remote = String(req?.socket?.remoteAddress || '');
  const forwarded = req?.headers?.['x-forwarded-for'] || req?.headers?.['x-real-ip'] || req?.headers?.via;
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  if (loopback && !forwarded) return true;
  if (!JOURNAL_TOKEN) return false;
  const auth = typeof req?.headers?.authorization === 'string' ? req.headers.authorization : '';
  const bearer = /^Bearer\s+(.+)$/i.exec(auth)?.[1]?.trim() || '';
  const header = typeof req?.headers?.['x-jarvis-token'] === 'string' ? req.headers['x-jarvis-token'].trim() : '';
  const given = bearer || header;
  return Boolean(given) && tokensMatch(given, JOURNAL_TOKEN);
}
