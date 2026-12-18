import { lookup as dnsLookup } from 'node:dns/promises';

export const DNS_LOOKUP_TIMEOUT_MS = 1500;
export const DNS_OK_TTL_MS = 5 * 60 * 1000;
export const DNS_MISS_TTL_MS = 30 * 1000;

export function createHostRedirector({
  publicUrl,
  mode = 'auto',
  lookup = dnsLookup,
  now = Date.now,
  okTtlMs = DNS_OK_TTL_MS,
  missTtlMs = DNS_MISS_TTL_MS,
  timeoutMs = DNS_LOOKUP_TIMEOUT_MS,
} = {}) {
  const publicHost = (() => {
    try {
      const url = new URL(publicUrl);
      return url.protocol === 'http:' || url.protocol === 'https:' ? url.hostname.toLowerCase() : '';
    } catch {
      return '';
    }
  })();
  const redirectHosts = new Set();
  if (publicHost && !publicHost.startsWith('www.')) redirectHosts.add(`www.${publicHost}`);
  let dnsState = { checkedAt: 0, ok: false, pending: null };

  async function publicHostResolves() {
    if (!publicHost) return false;
    const ttl = dnsState.ok ? okTtlMs : missTtlMs;
    if (now() - dnsState.checkedAt < ttl) return dnsState.ok;
    if (!dnsState.pending) {
      const timeout = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), timeoutMs);
        timer.unref?.();
      });
      dnsState.pending = Promise.race([
        Promise.resolve().then(() => lookup(publicHost)).then(() => true, () => false),
        timeout,
      ]).then((ok) => {
        dnsState = { checkedAt: now(), ok, pending: null };
        return ok;
      });
    }
    return dnsState.pending;
  }

  return async function shouldRedirectHost(host) {
    if (!publicHost || !host || host === publicHost) return false;
    if (redirectHosts.has(host)) return true;
    if (host !== 'onrender.com' && !host.endsWith('.onrender.com')) return false;
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    return publicHostResolves();
  };
}
