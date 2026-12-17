// JARVIS service worker — app-shell caching + offline support.
const VERSION = 'jarvis-1.0.0-_HwwDpM-';
const SHELL = `helix-shell-${VERSION}`;
const RUNTIME = `helix-runtime-${VERSION}`;
const SHELL_ASSETS = ['./', './index.html', './manifest.webmanifest', './icon.svg'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(SHELL).then((c) => c.addAll(SHELL_ASSETS)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // Delete every stale cache, including the legacy `helios-*` shell that
    // could otherwise resurrect the old UI when the local server is down.
    caches.keys().then((keys) => Promise.all(
      keys.filter((k) => k !== SHELL && k !== RUNTIME).map((k) => caches.delete(k)),
    )),
  );
  self.clients.claim();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never cache API calls.
  if (url.pathname.includes('/api/')) return;

  // Immutable build assets: cache-first.
  if (url.pathname.includes('/assets/') || /\.(?:js|css|woff2?|png|svg|webp)$/i.test(url.pathname)) {
    event.respondWith(
      caches.match(request).then((hit) => hit || fetch(request, { cache: 'reload' }).then((res) => {
        const copy = res.clone();
        caches.open(RUNTIME).then((c) => c.put(request, copy)).catch(() => {});
        return res;
      })),
    );
    return;
  }

  // Navigations & shell: network-first with cache fallback. Ask for no cached
  // copy, so a long-lived HTTP cache cannot keep an old shell alive.
  event.respondWith(
    fetch(request, { cache: 'no-store' })
      .then((res) => {
        const copy = res.clone();
        caches.open(SHELL).then((c) => c.put(request, copy)).catch(() => {});
        return res;
      })
      .catch(() => caches.match(request).then((hit) => hit || caches.match('./index.html'))),
  );
});
