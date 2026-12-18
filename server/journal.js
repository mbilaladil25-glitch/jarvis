import fs from 'node:fs';
import path from 'node:path';
import { timingSafeEqual } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { JOURNAL_PATH, JOURNAL_ENABLED, JOURNAL_TOKEN } from './config.js';
import { redactSecrets } from './redact.js';

export { redactSecrets };

const EXPORTABLE_WHERE = "status = 'ok' AND assistant_text <> ''";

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
  if (!conn) return { enabled: false, chats: 0, exportable: 0, toolRuns: 0, redactions: 0, rated: 0, oldest: null, newest: null };
  try {
    const chats = conn.prepare('SELECT COUNT(*) AS n, COALESCE(SUM(redactions), 0) AS redactions, MIN(created_at) AS oldest, MAX(created_at) AS newest FROM chats').get();
    const tools = conn.prepare('SELECT COUNT(*) AS n FROM tool_runs').get();
    const rated = conn.prepare('SELECT COUNT(*) AS n FROM chats WHERE rating IS NOT NULL').get();
    const exportable = conn.prepare(`SELECT COUNT(*) AS n FROM chats WHERE ${EXPORTABLE_WHERE}`).get();
    return {
      enabled: true,
      chats: Number(chats.n) || 0,
      exportable: Number(exportable.n) || 0,
      toolRuns: Number(tools.n) || 0,
      redactions: Number(chats.redactions) || 0,
      rated: Number(rated.n) || 0,
      oldest: chats.oldest || null,
      newest: chats.newest || null,
    };
  } catch (err) {
    console.warn(`[jarvis] journal stats failed: ${clipErr(err)}`);
    return { enabled: true, chats: 0, exportable: 0, toolRuns: 0, redactions: 0, rated: 0, oldest: null, newest: null };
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
    const total = Number(conn.prepare(`SELECT COUNT(*) AS n FROM chats WHERE ${EXPORTABLE_WHERE}`).get().n) || 0;
    const rows = conn.prepare(`SELECT * FROM chats WHERE ${EXPORTABLE_WHERE} ORDER BY id ASC LIMIT ? OFFSET ?`).all(cap, skip);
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
