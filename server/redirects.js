export const PAGE_CHECK_TIMEOUT_MS = 5000;
export const PAGE_OK_TTL_MS = 60 * 1000;
export const PAGE_NOT_READY_TTL_MS = 30 * 1000;
export const PAGE_MAX_BYTES = 64 * 1024;

function isJarvisPage(text) {
  return /name=["']helix-build["']/i.test(text) && /<title[^>]*>[^<]*JARVIS/i.test(text);
}

async function readBoundedText(res, maxBytes = PAGE_MAX_BYTES) {
  if (!res.body || typeof res.body.getReader !== 'function') {
    const text = String(await res.text());
    return text.slice(0, maxBytes);
  }
  const reader = res.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const remaining = maxBytes - total;
      const chunk = value.length > remaining ? value.subarray(0, remaining) : value;
      chunks.push(chunk);
      total += chunk.length;
      if (value.length > remaining) break;
    }
  } finally {
    try {
      await reader.cancel();
    } catch {}
  }
  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }
  return new TextDecoder().decode(combined);
}

export function createHostRedirector({
  publicUrl,
  mode = 'auto',
  fetchPage = globalThis.fetch,
  now = Date.now,
  okTtlMs = PAGE_OK_TTL_MS,
  missTtlMs = PAGE_NOT_READY_TTL_MS,
  timeoutMs = PAGE_CHECK_TIMEOUT_MS,
} = {}) {
  let parsed = null;
  try {
    parsed = new URL(publicUrl);
  } catch {}
  const isWebUrl = parsed && (parsed.protocol === 'http:' || parsed.protocol === 'https:');
  const publicHost = isWebUrl ? parsed.hostname.toLowerCase() : '';
  const checkUrl = parsed && parsed.protocol === 'https:' ? `${parsed.origin}/` : '';
  const redirectHosts = new Set();
  if (publicHost && !publicHost.startsWith('www.')) redirectHosts.add(`www.${publicHost}`);
  let state = { checkedAt: -Infinity, ok: false, pending: null };

  function probePublicPage() {
    if (!checkUrl || typeof fetchPage !== 'function') return Promise.resolve(false);
    const controller = new AbortController();
    let timer;
    const timeoutResult = new Promise((resolve) => {
      timer = setTimeout(() => {
        controller.abort();
        resolve(false);
      }, timeoutMs);
      timer.unref?.();
    });
    const fetchResult = Promise.resolve()
      .then(() =>
        fetchPage(checkUrl, {
          redirect: 'manual',
          signal: controller.signal,
          headers: { accept: 'text/html' },
        }),
      )
      .then(async (res) => {
        if (!res || res.status !== 200) return false;
        const type = typeof res.headers?.get === 'function' ? String(res.headers.get('content-type') || '') : '';
        if (!type.toLowerCase().includes('text/html')) return false;
        return isJarvisPage(await readBoundedText(res));
      })
      .catch(() => false);
    return Promise.race([fetchResult, timeoutResult])
      .then((ok) => ok === true)
      .finally(() => {
        clearTimeout(timer);
        try {
          controller.abort();
        } catch {}
      });
  }

  function refreshPublicPage() {
    if (!checkUrl || typeof fetchPage !== 'function') return Promise.resolve(false);
    const ttl = state.ok ? okTtlMs : missTtlMs;
    if (now() - state.checkedAt < ttl) return Promise.resolve(state.ok);
    if (!state.pending) {
      state.pending = probePublicPage().then((ok) => {
        state = { checkedAt: now(), ok, pending: null };
        return ok;
      });
    }
    return state.pending;
  }

  async function shouldRedirectHost(host) {
    if (!publicHost || !host || host === publicHost) return false;
    if (redirectHosts.has(host)) return true;
    if (host !== 'onrender.com' && !host.endsWith('.onrender.com')) return false;
    if (mode === 'on') return true;
    if (mode === 'off') return false;
    void refreshPublicPage();
    return state.ok;
  }

  shouldRedirectHost.ready = () => state.pending || Promise.resolve(state.ok);
  return shouldRedirectHost;
}
