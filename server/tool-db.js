import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { TOOL_DB_PATH, TOOL_DB_ENABLED } from './config.js';
import { TOOL_CATALOG, isKnownTool } from './tool-catalog.js';
import { redactSecrets } from './redact.js';

// JARVIS's own tool handling database. Tool code and descriptions stay in
// tool-catalog.js and tools.js. This database owns which tools are enabled and
// a compact, redacted record of every call. The journal owns full chat turns.

let db = null;
let failed = false;
let lastError = '';

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? `${text.slice(0, max)}...` : text;
};

const clipErr = (err) => clip(err?.message || err || 'unknown error', 180);

function toInt(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

function parseArgs(raw) {
  if (typeof raw !== 'string') return raw ?? {};
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

function seedCatalog(conn) {
  const now = new Date().toISOString();
  const insert = conn.prepare(`
    INSERT INTO tools (name, enabled, created_at, updated_at)
    VALUES (?, 1, ?, ?)
    ON CONFLICT(name) DO NOTHING
  `);
  conn.exec('BEGIN IMMEDIATE');
  try {
    for (const def of TOOL_CATALOG) insert.run(def.name, now, now);
    // Retire tools that are no longer in the code catalog, but keep their call records.
    const names = TOOL_CATALOG.map((def) => def.name);
    if (names.length) {
      const keep = names.map(() => '?').join(',');
      conn.prepare(`UPDATE tools SET enabled = 0, updated_at = ? WHERE name NOT IN (${keep})`).run(now, ...names);
    }
    conn.exec('COMMIT');
  } catch (err) {
    try { conn.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

function getDb() {
  if (!TOOL_DB_ENABLED || failed) return null;
  if (db) return db;
  try {
    fs.mkdirSync(path.dirname(TOOL_DB_PATH), { recursive: true });
    const conn = new DatabaseSync(TOOL_DB_PATH);
    db = conn;
    conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = NORMAL');
    conn.exec('PRAGMA busy_timeout = 3000');
    conn.exec(`
      CREATE TABLE IF NOT EXISTS tools (
        name TEXT PRIMARY KEY,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS tool_calls (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        created_at TEXT NOT NULL,
        tool TEXT NOT NULL,
        args TEXT NOT NULL DEFAULT '{}',
        ok INTEGER NOT NULL,
        error TEXT NOT NULL DEFAULT '',
        result_excerpt TEXT NOT NULL DEFAULT '',
        result_chars INTEGER NOT NULL DEFAULT 0,
        notice TEXT NOT NULL DEFAULT '',
        duration_ms INTEGER NOT NULL DEFAULT 0,
        redactions INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS idx_tool_calls_tool ON tool_calls(tool);
      CREATE INDEX IF NOT EXISTS idx_tool_calls_created ON tool_calls(created_at);
    `);
    seedCatalog(conn);
    return conn;
  } catch (err) {
    lastError = clipErr(err);
    failed = true;
    try { db?.close(); } catch {}
    db = null;
    console.warn(`[jarvis] tool database unavailable: ${lastError}`);
    return null;
  }
}

export function toolDbEnabled() {
  return Boolean(getDb());
}

export function closeToolDb() {
  if (!db) return;
  try { db.close(); } catch {}
  db = null;
}

// True for a catalog tool unless its registry row is switched off.
// If the database is off or unavailable, the static catalog stays active.
export function isToolEnabled(name) {
  if (!isKnownTool(name)) return false;
  const conn = getDb();
  if (!conn) return true;
  try {
    const row = conn.prepare('SELECT enabled FROM tools WHERE name = ?').get(name);
    return row ? Boolean(Number(row.enabled)) : true;
  } catch (err) {
    console.warn(`[jarvis] tool enabled check failed: ${clipErr(err)}`);
    return true;
  }
}

export function setToolEnabled(name, enabled) {
  if (!isKnownTool(name)) return { ok: false, code: 404, error: 'Unknown tool.' };
  const conn = getDb();
  if (!conn) return { ok: false, code: 503, error: 'The tool database is not available.' };
  try {
    const info = conn.prepare('UPDATE tools SET enabled = ?, updated_at = ? WHERE name = ?')
      .run(enabled ? 1 : 0, new Date().toISOString(), name);
    if (!Number(info.changes)) return { ok: false, code: 404, error: 'Tool not found in the registry.' };
    return { ok: true, name, enabled: Boolean(enabled) };
  } catch (err) {
    console.warn(`[jarvis] tool toggle failed: ${clipErr(err)}`);
    return { ok: false, code: 500, error: 'Could not update the tool registry.' };
  }
}

// Stores one compact, redacted record per call. Full results live in the journal.
export function recordToolCall({
  tool,
  args = {},
  ok = false,
  error = '',
  resultText = '',
  notice = '',
  durationMs = 0,
} = {}) {
  const conn = getDb();
  if (!conn) return;
  try {
    const known = new Set();
    const scrub = (value, max) => {
      const result = redactSecrets(clip(value, max), [...known]);
      for (const secret of result.secrets) known.add(secret);
      return result;
    };
    let rawArgs = '';
    try { rawArgs = JSON.stringify(args ?? {}); } catch { rawArgs = String(args ?? ''); }
    const argField = scrub(rawArgs || '{}', 2000);
    const errField = scrub(ok ? '' : error, 300);
    const resultField = scrub(ok ? resultText : '', 600);
    const noticeField = scrub(notice, 120);
    const redactions = argField.count + errField.count + resultField.count + noticeField.count;
    conn.prepare(`
      INSERT INTO tool_calls
        (created_at, tool, args, ok, error, result_excerpt, result_chars, notice, duration_ms, redactions)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      new Date().toISOString(),
      clip(tool || 'unknown', 40),
      clip(argField.text || '{}', 1000),
      ok ? 1 : 0,
      clip(errField.text, 300),
      clip(resultField.text, 400),
      String(resultText ?? '').length,
      clip(noticeField.text, 120),
      Math.max(0, toInt(durationMs, 0)),
      redactions,
    );
  } catch (err) {
    console.warn(`[jarvis] tool database write failed: ${clipErr(err)}`);
  }
}

function readRegistry(conn) {
  const rows = new Map();
  const stats = new Map();
  if (!conn) return { rows, stats };
  try {
    for (const row of conn.prepare('SELECT name, enabled FROM tools').all()) rows.set(row.name, row);
    const statRows = conn.prepare(`
      SELECT tool,
        COUNT(*) AS calls,
        COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS succeeded,
        COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failed,
        AVG(duration_ms) AS avg_duration_ms,
        MAX(created_at) AS last_used_at
      FROM tool_calls
      GROUP BY tool
    `).all();
    for (const row of statRows) stats.set(row.tool, row);
  } catch (err) {
    console.warn(`[jarvis] tool registry read failed: ${clipErr(err)}`);
  }
  return { rows, stats };
}

function listToolsFrom(conn) {
  const { rows, stats } = readRegistry(conn);
  return TOOL_CATALOG.map((def) => {
    const row = rows.get(def.name) || {};
    const stat = stats.get(def.name) || {};
    return {
      name: def.name,
      title: def.title,
      summary: def.summary,
      description: def.description,
      commands: [...def.commands],
      examples: [...def.examples],
      source: def.source,
      network: Boolean(def.network),
      enabled: row.enabled === undefined ? true : Boolean(Number(row.enabled)),
      calls: Number(stat.calls) || 0,
      succeeded: Number(stat.succeeded) || 0,
      failed: Number(stat.failed) || 0,
      avgDurationMs: Math.round(Number(stat.avg_duration_ms) || 0),
      lastUsedAt: stat.last_used_at || null,
    };
  });
}

export function toolOverview({ top = 5 } = {}) {
  const conn = getDb();
  const database = !TOOL_DB_ENABLED ? 'disabled' : conn ? 'ready' : 'unavailable';
  const tools = listToolsFrom(conn);
  const enabledNames = tools.filter((tool) => tool.enabled).map((tool) => tool.name);
  const disabledNames = tools.filter((tool) => !tool.enabled).map((tool) => tool.name);

  let totalCalls = 0;
  let succeededCalls = 0;
  let failedCalls = 0;
  let lastUsedAt = null;
  let topTools = [];
  if (conn) {
    try {
      const totals = conn.prepare(`
        SELECT COUNT(*) AS calls,
          COALESCE(SUM(CASE WHEN ok = 1 THEN 1 ELSE 0 END), 0) AS succeeded,
          COALESCE(SUM(CASE WHEN ok = 0 THEN 1 ELSE 0 END), 0) AS failed,
          MAX(created_at) AS last_used_at
        FROM tool_calls
      `).get();
      totalCalls = Number(totals?.calls) || 0;
      succeededCalls = Number(totals?.succeeded) || 0;
      failedCalls = Number(totals?.failed) || 0;
      lastUsedAt = totals?.last_used_at || null;
      const limit = Math.min(20, Math.max(1, toInt(top, 5)));
      const names = TOOL_CATALOG.map((def) => def.name);
      const known = names.map(() => '?').join(',');
      topTools = names.length
        ? conn.prepare(`
            SELECT tool, COUNT(*) AS calls
            FROM tool_calls
            WHERE tool IN (${known})
            GROUP BY tool
            ORDER BY calls DESC, tool ASC
            LIMIT ?
          `).all(...names, limit).map((row) => ({ name: row.tool, calls: Number(row.calls) || 0 }))
        : [];
    } catch (err) {
      console.warn(`[jarvis] tool stats failed: ${clipErr(err)}`);
    }
  }

  return {
    database,
    configured: TOOL_DB_ENABLED,
    totalTools: tools.length,
    enabledTools: enabledNames.length,
    disabledTools: disabledNames.length,
    enabledNames,
    disabledNames,
    totalCalls,
    succeededCalls,
    failedCalls,
    lastUsedAt,
    topTools,
    tools,
  };
}

export function listToolCalls({ limit = 20, offset = 0, tool = '' } = {}) {
  const conn = getDb();
  const database = !TOOL_DB_ENABLED ? 'disabled' : conn ? 'ready' : 'unavailable';
  if (!conn) return { enabled: false, database, total: 0, entries: [] };
  const cap = Math.min(100, Math.max(1, toInt(limit, 20)));
  const skip = Math.max(0, toInt(offset, 0));
  const name = clip(tool, 40);
  try {
    const where = name ? 'WHERE tool = ?' : '';
    const params = name ? [name] : [];
    const total = Number(conn.prepare(`SELECT COUNT(*) AS n FROM tool_calls ${where}`).get(...params).n) || 0;
    const rows = conn.prepare(`SELECT * FROM tool_calls ${where} ORDER BY id DESC LIMIT ? OFFSET ?`).all(...params, cap, skip);
    const entries = rows.map((row) => ({
      id: row.id,
      createdAt: row.created_at,
      tool: row.tool,
      args: parseArgs(row.args),
      ok: Boolean(row.ok),
      error: row.error || '',
      resultExcerpt: row.result_excerpt || '',
      resultChars: Number(row.result_chars) || 0,
      notice: row.notice || '',
      durationMs: Number(row.duration_ms) || 0,
      redactions: Number(row.redactions) || 0,
    }));
    return { enabled: true, database, total, entries };
  } catch (err) {
    console.warn(`[jarvis] tool call list failed: ${clipErr(err)}`);
    return { enabled: true, database, total: 0, entries: [] };
  }
}
