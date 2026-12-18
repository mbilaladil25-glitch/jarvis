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

// Removes common secrets and contact data before anything reaches the journal
// or the tool database. Raw matched values are returned so later fields in the
// same exchange can scrub repeats.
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
