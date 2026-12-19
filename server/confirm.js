// Safety gate: high-risk tool actions wait for a clear "yes" from the user.
// Pending actions are kept per chat session for a short time and are single-use.

const PENDING_TTL_MS = 120_000;
const MAX_PENDING = 500;
const pending = new Map();

function sweep(now = Date.now()) {
  for (const [key, record] of pending) {
    if (!record || record.expiresAt <= now) pending.delete(key);
  }
  while (pending.size > MAX_PENDING) {
    const oldest = pending.keys().next().value;
    pending.delete(oldest);
  }
}

export function setPending(sessionKey, intent, summary = '') {
  const key = String(sessionKey || '').trim();
  if (!key || !intent || typeof intent !== 'object') return false;
  sweep();
  pending.set(key, {
    intent: { name: intent.name, args: intent.args && typeof intent.args === 'object' ? intent.args : {} },
    summary: String(summary || '').slice(0, 300),
    expiresAt: Date.now() + PENDING_TTL_MS,
  });
  return true;
}

// Returns the pending action once, then removes it. Expired actions are dropped.
export function takePending(sessionKey) {
  const key = String(sessionKey || '').trim();
  if (!key) return null;
  const record = pending.get(key);
  pending.delete(key);
  if (!record || record.expiresAt <= Date.now()) return null;
  return record;
}

export function clearPending(sessionKey) {
  const key = String(sessionKey || '').trim();
  if (key) pending.delete(key);
}

export function pendingSize() {
  sweep();
  return pending.size;
}

function words(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[^a-z'\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

const YES_CORE = new Set(['yes', 'yeah', 'yep', 'yup', 'ya', 'sure', 'ok', 'okay', 'k', 'confirm', 'confirmed', 'affirmative', 'absolutely', 'proceed', 'approve', 'approved', 'correct', 'do', 'go']);
const YES_FILLER = new Set(['do', 'it', 'go', 'ahead', 'for', 'make', 'so', 'then', 'now', 'please', 'thanks', 'thank', 'you', 'jarvis', 'sir', 'ma\'am', 'mam', 'of', 'course', 'right', 'away', 'let\'s', 'lets', 'run', 'that']);

// "yes", "yes, do it, sir", "go ahead", "do it" -> true. Anything longer or mixed -> false.
export function isConfirmText(raw) {
  const w = words(raw);
  if (!w.length || w.length > 8) return false;
  return w.some((x) => YES_CORE.has(x)) && w.every((x) => YES_CORE.has(x) || YES_FILLER.has(x));
}

const NO_CORE = new Set(['no', 'nope', 'nah', 'cancel', 'stop', 'abort', 'negative', 'never', 'don\'t', 'dont', 'not']);
const NO_FILLER = new Set(['never', 'mind', 'it', 'that', 'now', 'please', 'thanks', 'thank', 'you', 'jarvis', 'sir', 'ma\'am', 'mam', 'go', 'ahead', 'forget']);
const NO_PHRASES = new Set(['do not', 'do not do it', 'dont do it', 'don\'t do it', 'never mind', 'no thanks', 'no thank you', 'not now', 'not that']);

// "no", "cancel", "don't", "never mind", "do not", "do not do it" -> true.
export function isCancelText(raw) {
  const w = words(raw);
  if (!w.length || w.length > 6) return false;
  const joined = w.join(' ');
  if (NO_PHRASES.has(joined)) return true;
  return w.some((x) => NO_CORE.has(x)) && w.every((x) => NO_CORE.has(x) || NO_FILLER.has(x));
}
