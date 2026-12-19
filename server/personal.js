import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { PERSONAL_DB_PATH, PERSONAL_ENABLED } from './config.js';
import { canManageJournal, redactSecrets } from './journal.js';
import { readTimezone } from './persona.js';

// Server-side personal store: notes, reminders and long-term memory.
// The chat model reads and writes it through tools, and the console panels use
// the same routes. Local requests are open; remote requests need the journal token.

const MAX_NOTE_CHARS = 2000;
const MAX_REMINDER_CHARS = 500;
const MAX_MEMORY_CHARS = 500;
const MAX_REMINDERS = 200;

let db = null;
let failed = false;

const clip = (value, max) => {
  const text = String(value ?? '');
  return text.length > max ? text.slice(0, max) : text;
};

const newId = (prefix) => `${prefix}_${randomBytes(5).toString('hex')}`;

function cleanText(value, max) {
  if (typeof value !== 'string') return '';
  return value.replace(/\r\n?/g, '\n').replace(/\u0000/g, '').trim().slice(0, max);
}

function scrub(value, max) {
  const clean = cleanText(value, max);
  if (!clean) return '';
  try {
    return clip(redactSecrets(clean, []).text, max).trim();
  } catch {
    return clean;
  }
}

function getDb() {
  if (!PERSONAL_ENABLED || failed) return null;
  if (db) return db;
  try {
    fs.mkdirSync(path.dirname(PERSONAL_DB_PATH), { recursive: true });
    const conn = new DatabaseSync(PERSONAL_DB_PATH);
    conn.exec('PRAGMA journal_mode = WAL');
    conn.exec('PRAGMA synchronous = NORMAL');
    conn.exec('PRAGMA busy_timeout = 3000');
    conn.exec(`
      CREATE TABLE IF NOT EXISTS notes (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS reminders (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        due_at INTEGER NOT NULL,
        done INTEGER NOT NULL DEFAULT 0,
        notified_at TEXT,
        created_at TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS memories (
        id TEXT PRIMARY KEY,
        text TEXT NOT NULL,
        text_key TEXT NOT NULL UNIQUE,
        created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_reminders_due ON reminders(done, due_at);
    `);
    db = conn;
    return db;
  } catch (err) {
    failed = true;
    console.warn(`[jarvis] personal store unavailable: ${clip(err?.message || err, 180)}`);
    return null;
  }
}

export function personalReady() {
  return Boolean(getDb());
}

export function closePersonal() {
  if (!db) return;
  try { db.close(); } catch {}
  db = null;
}

// Notes, reminders and memory are open on this computer and need the token from anywhere else.
export function personalAllowed(req) {
  if (!PERSONAL_ENABLED) return false;
  if (!getDb()) return false;
  return canManageJournal(req);
}

export function personalStats() {
  const conn = getDb();
  if (!conn) return { enabled: Boolean(PERSONAL_ENABLED), ready: false, notes: 0, reminders: 0, memories: 0 };
  try {
    const notes = Number(conn.prepare('SELECT COUNT(*) AS n FROM notes').get().n) || 0;
    const reminders = Number(conn.prepare('SELECT COUNT(*) AS n FROM reminders WHERE done = 0').get().n) || 0;
    const memories = Number(conn.prepare('SELECT COUNT(*) AS n FROM memories').get().n) || 0;
    return { enabled: true, ready: true, notes, reminders, memories };
  } catch (err) {
    console.warn(`[jarvis] personal stats failed: ${clip(err?.message || err, 180)}`);
    return { enabled: true, ready: true, notes: 0, reminders: 0, memories: 0 };
  }
}

// ---------- Date and time helpers ----------

function tzOffsetMs(utcMs, tz) {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
  const parts = {};
  for (const part of fmt.formatToParts(new Date(utcMs))) {
    if (part.type !== 'literal') parts[part.type] = Number(part.value);
  }
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second);
  return asUtc - utcMs;
}

function zonedToUtcMs(year, month, day, hour, minute, second, tz) {
  try {
    const target = Date.UTC(year, month - 1, day, hour, minute, second);
    let guess = target - tzOffsetMs(target, tz);
    guess = target - tzOffsetMs(guess, tz);
    return guess;
  } catch {
    return NaN;
  }
}

function nowPartsInZone(nowMs, tz) {
  try {
    const fmt = new Intl.DateTimeFormat('en-GB', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', second: '2-digit',
    });
    const parts = {};
    for (const part of fmt.formatToParts(new Date(nowMs))) {
      if (part.type !== 'literal') parts[part.type] = Number(part.value);
    }
    return parts;
  } catch {
    return null;
  }
}

const MIN_REMINDER_MS = 24 * 60 * 60 * 1000;
const MAX_REMINDER_MS = 10 * 365 * 24 * 60 * 60 * 1000;

function validateDueMs(ms, nowMs) {
  if (!Number.isFinite(ms)) return null;
  const rounded = Math.round(ms / 60000) * 60000;
  if (rounded < nowMs - MIN_REMINDER_MS) return null;
  if (rounded > nowMs + MAX_REMINDER_MS) return null;
  return rounded;
}

// Accepts epoch milliseconds, ISO 8601 (with or without a zone), "in 10 minutes",
// "tomorrow at 7:30", "at 18:00" and simple "on 2026-12-20 09:00" forms.
export function parseDueAt(raw, timezone = '', nowMs = Date.now()) {
  const tz = readTimezone(timezone) || 'UTC';
  if (typeof raw === 'number' && Number.isFinite(raw)) return validateDueMs(raw, nowMs);
  const text = String(raw ?? '').trim().replace(/\s+/g, ' ');
  if (!text) return null;
  if (/^\d{12,15}$/.test(text)) return validateDueMs(Number(text), nowMs);

  const rel = /^(?:in\s+)?(\d{1,4})\s*(s|secs?|seconds?|m|mins?|minutes?|h|hrs?|hours?|d|days?|w|weeks?)(?:\s+from\s+now)?$/i.exec(text);
  if (rel) {
    const n = Number(rel[1]);
    const unit = rel[2].toLowerCase();
    const mult = unit.startsWith('s') ? 1000 : unit.startsWith('m') ? 60000 : unit.startsWith('h') ? 3600000 : unit.startsWith('d') ? 86400000 : 604800000;
    return validateDueMs(nowMs + n * mult, nowMs);
  }

  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    const hour = Number(iso[4]);
    const minute = Number(iso[5]);
    const second = Number(iso[6] || 0);
    if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
    let ms;
    if (iso[7]) {
      const zone = iso[7].toUpperCase() === 'Z' ? 'Z' : iso[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
      ms = Date.parse(`${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${String(second).padStart(2, '0')}${zone}`);
    } else {
      ms = zonedToUtcMs(year, month, day, hour, minute, second, tz);
    }
    return validateDueMs(ms, nowMs);
  }

  const clock = /^(?:(today|tonight|tomorrow)\s+)?(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(text);
  if (clock) {
    const word = (clock[1] || '').toLowerCase();
    let hour = Number(clock[2]);
    const minute = Number(clock[3] || 0);
    const mer = (clock[4] || '').toLowerCase();
    if (hour > 23 || minute > 59) return null;
    if (mer === 'pm' && hour < 12) hour += 12;
    if (mer === 'am' && hour === 12) hour = 0;
    if (!mer && !clock[3] && hour <= 7 && word !== 'tomorrow') hour += 12;
    const now = nowPartsInZone(nowMs, tz);
    if (!now) return null;
    let ms = zonedToUtcMs(now.year, now.month, now.day, hour, minute, 0, tz);
    if (word === 'tomorrow') {
      ms = zonedToUtcMs(now.year, now.month, now.day + 1, hour, minute, 0, tz);
      if (ms <= nowMs + 1000) ms += 86400000;
    } else if (ms <= nowMs + 1000) {
      if (word === 'today' || word === 'tonight') return null;
      ms = zonedToUtcMs(now.year, now.month, now.day + 1, hour, minute, 0, tz);
    }
    return validateDueMs(ms, nowMs);
  }
  return null;
}

export function formatDue(ms, timezone = '') {
  const tz = readTimezone(timezone) || 'UTC';
  try {
    const text = new Date(ms).toLocaleString('en-GB', {
      timeZone: tz, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
    return `${text} (${tz})`;
  } catch {
    return `${new Date(ms).toISOString()} (UTC)`;
  }
}

// ---------- Notes ----------

function noteRow(row) {
  return {
    id: row.id,
    text: row.text,
    ts: Date.parse(row.created_at) || Date.now(),
    createdAt: row.created_at,
    updatedAt: row.updated_at || row.created_at,
  };
}

export function listNotes(limit = 100) {
  const conn = getDb();
  if (!conn) return [];
  const cap = Math.min(200, Math.max(1, Number(limit) || 100));
  try {
    return conn.prepare('SELECT * FROM notes ORDER BY created_at DESC, rowid DESC LIMIT ?').all(cap).map(noteRow);
  } catch (err) {
    console.warn(`[jarvis] notes list failed: ${clip(err?.message || err, 180)}`);
    return [];
  }
}

export function addNote(rawText) {
  const text = scrub(rawText, MAX_NOTE_CHARS);
  if (!text) return { ok: false, error: 'Give the note text, sir.' };
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const id = newId('note');
    const now = new Date().toISOString();
    conn.prepare('INSERT INTO notes (id, text, created_at, updated_at) VALUES (?, ?, ?, ?)').run(id, text, now, now);
    return { ok: true, note: { id, text, ts: Date.parse(now), createdAt: now, updatedAt: now } };
  } catch (err) {
    console.warn(`[jarvis] note add failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not save that note, sir.' };
  }
}

function findOne(rows, id, query) {
  const wantedId = cleanText(id, 80);
  if (wantedId) {
    const hit = rows.find((row) => row.id === wantedId);
    return hit ? { hit } : { error: `No entry has id "${wantedId}".` };
  }
  const q = cleanText(query, 200).toLowerCase();
  if (!q) return { error: 'Give the entry id or some of its text.' };
  const exact = rows.filter((row) => row.text.toLowerCase() === q);
  if (exact.length === 1) return { hit: exact[0] };
  const partial = rows.filter((row) => row.text.toLowerCase().includes(q));
  if (partial.length === 1) return { hit: partial[0] };
  if (!partial.length) return { error: `No entry matches "${clip(q, 60)}".` };
  return { error: `More than one entry matches "${clip(q, 60)}". Give a longer phrase or the id.`, matches: partial.slice(0, 5) };
}

export function deleteNote({ id, query } = {}) {
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const found = findOne(listNotes(200), id, query);
    if (!found.hit) return { ok: false, error: found.error || 'No note matched, sir.' };
    conn.prepare('DELETE FROM notes WHERE id = ?').run(found.hit.id);
    return { ok: true, note: found.hit };
  } catch (err) {
    console.warn(`[jarvis] note delete failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not delete that note, sir.' };
  }
}

// ---------- Reminders ----------

function reminderRow(row) {
  return {
    id: row.id,
    text: row.text,
    at: Number(row.due_at) || 0,
    done: Boolean(Number(row.done)),
    notifiedAt: row.notified_at || null,
    createdAt: row.created_at,
  };
}

export function listReminders(limit = 200) {
  const conn = getDb();
  if (!conn) return [];
  const cap = Math.min(MAX_REMINDERS, Math.max(1, Number(limit) || 200));
  try {
    return conn.prepare('SELECT * FROM reminders ORDER BY done ASC, due_at ASC LIMIT ?').all(cap).map(reminderRow);
  } catch (err) {
    console.warn(`[jarvis] reminders list failed: ${clip(err?.message || err, 180)}`);
    return [];
  }
}

export function addReminder(rawText, dueInput, timezone = '') {
  const text = scrub(rawText, MAX_REMINDER_CHARS);
  if (!text) return { ok: false, error: 'Tell me what to remind you about, sir.' };
  const at = parseDueAt(dueInput, timezone);
  if (at === null) {
    return { ok: false, error: 'Tell me when, sir. Use a clear time such as "in 10 minutes", "tomorrow at 07:30" or an ISO date-time.' };
  }
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const id = newId('rem');
    const now = new Date().toISOString();
    conn.prepare('INSERT INTO reminders (id, text, due_at, done, created_at) VALUES (?, ?, ?, 0, ?)').run(id, text, at, now);
    return { ok: true, reminder: { id, text, at, done: false, notifiedAt: null, createdAt: now } };
  } catch (err) {
    console.warn(`[jarvis] reminder add failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not set that reminder, sir.' };
  }
}

export function completeReminder({ id, query } = {}) {
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const open = listReminders(MAX_REMINDERS).filter((row) => !row.done);
    const found = findOne(open, id, query);
    if (!found.hit) return { ok: false, error: found.error || 'No open reminder matched, sir.' };
    conn.prepare('UPDATE reminders SET done = 1 WHERE id = ?').run(found.hit.id);
    return { ok: true, reminder: { ...found.hit, done: true } };
  } catch (err) {
    console.warn(`[jarvis] reminder complete failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not update that reminder, sir.' };
  }
}

export function deleteReminder({ id, query } = {}) {
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const found = findOne(listReminders(MAX_REMINDERS), id, query);
    if (!found.hit) return { ok: false, error: found.error || 'No reminder matched, sir.' };
    conn.prepare('DELETE FROM reminders WHERE id = ?').run(found.hit.id);
    return { ok: true, reminder: found.hit };
  } catch (err) {
    console.warn(`[jarvis] reminder delete failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not delete that reminder, sir.' };
  }
}

function dueReminders(nowMs = Date.now()) {
  const conn = getDb();
  if (!conn) return [];
  try {
    return conn.prepare('SELECT * FROM reminders WHERE done = 0 AND due_at <= ? AND notified_at IS NULL ORDER BY due_at ASC LIMIT 20').all(nowMs).map(reminderRow);
  } catch (err) {
    console.warn(`[jarvis] reminder due read failed: ${clip(err?.message || err, 180)}`);
    return [];
  }
}

// Chat peeks at due reminders without changing them, then marks them done only
// after its reply succeeds. The console poller marks them notified so the
// reminder stays open until the user marks it done.
export function takeDueReminders({ markDone = false, markNotified = true } = {}, nowMs = Date.now()) {
  const conn = getDb();
  if (!conn) return [];
  const rows = dueReminders(nowMs);
  if (!rows.length) return [];
  if (!markNotified && !markDone) return rows;
  try {
    const now = new Date(nowMs).toISOString();
    const stmt = markDone
      ? conn.prepare('UPDATE reminders SET notified_at = ?, done = 1 WHERE id = ?')
      : conn.prepare('UPDATE reminders SET notified_at = ? WHERE id = ?');
    for (const row of rows) stmt.run(now, row.id);
  } catch (err) {
    console.warn(`[jarvis] reminder due update failed: ${clip(err?.message || err, 180)}`);
  }
  return rows;
}

// Marks specific reminders done after a chat reply that announced them succeeds.
export function markRemindersDone(ids) {
  const conn = getDb();
  if (!conn) return 0;
  const list = (Array.isArray(ids) ? ids : []).map((id) => cleanText(id, 80)).filter(Boolean).slice(0, 20);
  if (!list.length) return 0;
  try {
    const now = new Date().toISOString();
    const stmt = conn.prepare('UPDATE reminders SET notified_at = COALESCE(notified_at, ?), done = 1 WHERE id = ? AND done = 0');
    let changed = 0;
    for (const id of list) changed += Number(stmt.run(now, id).changes) || 0;
    return changed;
  } catch (err) {
    console.warn(`[jarvis] reminder done update failed: ${clip(err?.message || err, 180)}`);
    return 0;
  }
}

// ---------- Long-term memory ----------

function memoryRow(row) {
  return { id: row.id, text: row.text, at: Date.parse(row.created_at) || Date.now() };
}

export function listMemories(limit = 100) {
  const conn = getDb();
  if (!conn) return [];
  const cap = Math.min(200, Math.max(1, Number(limit) || 100));
  try {
    return conn.prepare('SELECT * FROM memories ORDER BY created_at ASC, rowid ASC LIMIT ?').all(cap).map(memoryRow);
  } catch (err) {
    console.warn(`[jarvis] memory list failed: ${clip(err?.message || err, 180)}`);
    return [];
  }
}

export function addMemory(rawText) {
  const text = scrub(rawText, MAX_MEMORY_CHARS).replace(/\s+/g, ' ').trim();
  if (!text) return { ok: false, error: 'Give me a fact to remember, sir.' };
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  const key = text.toLowerCase();
  try {
    const existing = conn.prepare('SELECT * FROM memories WHERE text_key = ?').get(key);
    if (existing) return { ok: true, duplicate: true, fact: memoryRow(existing) };
    const id = newId('mem');
    const now = new Date().toISOString();
    conn.prepare('INSERT INTO memories (id, text, text_key, created_at) VALUES (?, ?, ?, ?)').run(id, text, key, now);
    return { ok: true, duplicate: false, fact: { id, text, at: Date.parse(now) } };
  } catch (err) {
    console.warn(`[jarvis] memory add failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not save that memory, sir.' };
  }
}

export function removeMemory(rawText) {
  const text = cleanText(rawText, MAX_MEMORY_CHARS).replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text) return { ok: false, error: 'Tell me which fact to forget, sir.' };
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const exact = conn.prepare('DELETE FROM memories WHERE text_key = ?').run(text);
    if (Number(exact.changes) > 0) return { ok: true, removed: Number(exact.changes) };
    const rows = listMemories(200).filter((row) => row.text.toLowerCase().includes(text));
    if (!rows.length) return { ok: false, error: `I have no memory matching "${clip(text, 60)}", sir.` };
    if (rows.length > 1) {
      return { ok: false, error: `More than one memory matches "${clip(text, 60)}". Give a longer phrase.`, matches: rows.slice(0, 5) };
    }
    conn.prepare('DELETE FROM memories WHERE id = ?').run(rows[0].id);
    return { ok: true, removed: 1, fact: rows[0] };
  } catch (err) {
    console.warn(`[jarvis] memory remove failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not remove that memory, sir.' };
  }
}

export function clearMemories() {
  const conn = getDb();
  if (!conn) return { ok: false, error: 'The personal store is not available, sir.' };
  try {
    const info = conn.prepare('DELETE FROM memories').run();
    return { ok: true, removed: Number(info.changes) || 0 };
  } catch (err) {
    console.warn(`[jarvis] memory clear failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'Could not clear memory, sir.' };
  }
}

// ---------- Model-facing tool dispatcher ----------

function listLines(rows, pick) {
  return rows.map((row, i) => `${i + 1}. ${pick(row)}`).join('\n');
}

// Runs one of the personal tools for the chat loop. Never throws.
export function runPersonalTool(name, rawArgs, { timezone = '' } = {}) {
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {};
  const action = cleanText(args.action, 24).toLowerCase();
  try {
    if (name === 'notes') {
      if (!action || action === 'list' || action === 'search' || action === 'find') {
        let rows = listNotes(100);
        const q = cleanText(args.query ?? args.search, 120).toLowerCase();
        if (q) rows = rows.filter((row) => row.text.toLowerCase().includes(q));
        const text = rows.length
          ? `NOTES (${rows.length}${q ? ` matching "${q}"` : ''}):\n${listLines(rows.slice(0, 40), (r) => `[${r.id}] ${r.text.replace(/\s+/g, ' ').slice(0, 400)}`)}`
          : (q ? `NOTES: nothing matches "${q}".` : 'NOTES: none saved.');
        return { ok: true, text, notice: 'Checking your notes' };
      }
      if (action === 'add' || action === 'create' || action === 'save') {
        const res = addNote(args.text ?? args.note ?? args.content);
        if (!res.ok) return res;
        return { ok: true, text: `NOTE SAVED [${res.note.id}]: ${res.note.text}`, notice: 'Saving a note' };
      }
      if (action === 'delete' || action === 'remove') {
        const res = deleteNote({ id: args.id, query: args.query ?? args.text });
        if (!res.ok) return res;
        return { ok: true, text: `NOTE DELETED [${res.note.id}]: ${res.note.text}`, notice: 'Deleting a note' };
      }
      return { ok: false, error: 'notes action must be list, add or delete.' };
    }

    if (name === 'reminders') {
      if (!action || action === 'list') {
        const rows = listReminders(MAX_REMINDERS);
        const open = rows.filter((row) => !row.done);
        const done = rows.length - open.length;
        const text = open.length
          ? `OPEN REMINDERS (${open.length}${done ? `, ${done} done` : ''}):\n${listLines(open.slice(0, 30), (r) => `[${r.id}] ${formatDue(r.at, timezone)} — ${r.text}`)}`
          : `REMINDERS: none open${done ? ` (${done} done)` : ''}.`;
        return { ok: true, text, notice: 'Checking your reminders' };
      }
      if (action === 'add' || action === 'set' || action === 'create') {
        const due = args.due_at ?? args.when ?? args.at ?? args.time;
        const res = addReminder(args.text ?? args.reminder ?? args.content, due, timezone);
        if (!res.ok) return res;
        const r = res.reminder;
        return { ok: true, text: `REMINDER SET [${r.id}] for ${formatDue(r.at, timezone)} (${new Date(r.at).toISOString()}): ${r.text}`, notice: 'Setting a reminder' };
      }
      if (action === 'complete' || action === 'done' || action === 'finish') {
        const res = completeReminder({ id: args.id, query: args.query ?? args.text });
        if (!res.ok) return res;
        return { ok: true, text: `REMINDER DONE [${res.reminder.id}]: ${res.reminder.text}`, notice: 'Updating your reminders' };
      }
      if (action === 'delete' || action === 'remove') {
        const res = deleteReminder({ id: args.id, query: args.query ?? args.text });
        if (!res.ok) return res;
        return { ok: true, text: `REMINDER DELETED [${res.reminder.id}]: ${res.reminder.text}`, notice: 'Deleting a reminder' };
      }
      return { ok: false, error: 'reminders action must be list, add, complete or delete.' };
    }

    if (name === 'memory') {
      if (!action || action === 'list') {
        const rows = listMemories(100);
        const text = rows.length
          ? `MEMORY (${rows.length} saved fact${rows.length === 1 ? '' : 's'}):\n${listLines(rows, (r) => r.text.slice(0, 400))}`
          : 'MEMORY: no saved facts.';
        return { ok: true, text, notice: 'Checking memory' };
      }
      if (action === 'add' || action === 'remember' || action === 'save') {
        const res = addMemory(args.text ?? args.fact ?? args.content);
        if (!res.ok) return res;
        if (res.duplicate) return { ok: true, text: `MEMORY: already saved — ${res.fact.text}`, notice: 'Checking memory' };
        return { ok: true, text: `MEMORY SAVED: ${res.fact.text}`, notice: 'Saving to memory' };
      }
      if (action === 'remove' || action === 'forget' || action === 'delete') {
        const res = removeMemory(args.text ?? args.fact ?? args.query);
        if (!res.ok) return res;
        return { ok: true, text: `MEMORY REMOVED${res.fact ? `: ${res.fact.text}` : ` (${res.removed} fact${res.removed === 1 ? '' : 's'})`}`, notice: 'Updating memory' };
      }
      if (action === 'clear') {
        const res = clearMemories();
        if (!res.ok) return res;
        return { ok: true, text: `MEMORY CLEARED: ${res.removed} fact${res.removed === 1 ? '' : 's'} removed.`, notice: 'Clearing memory' };
      }
      return { ok: false, error: 'memory action must be list, add, remove or clear.' };
    }
  } catch (err) {
    console.warn(`[jarvis] personal tool ${name} failed: ${clip(err?.message || err, 180)}`);
    return { ok: false, error: 'The personal store failed just now, sir.' };
  }
  return { ok: false, error: 'I do not have that personal tool, sir.' };
}
