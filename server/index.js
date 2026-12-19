import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PORT, VERSION, PUBLIC_URL, ONRENDER_REDIRECT_MODE } from './config.js';
import { createHostRedirector } from './redirects.js';
import { handleApi } from './api.js';
import { closeJournal } from './journal.js';
import { closeToolDb } from './tool-db.js';
import { closePersonal } from './personal.js';
import { ensureLocalAdapter, localAdapterInfo, stopLocalAdapter } from './local-adapter.js';
import { closeVoice } from './voice.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, '..', 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
  '.pv': 'application/octet-stream',
  '.wasm': 'application/wasm',
  '.map': 'application/json; charset=utf-8',
};

const HASHED_ASSET = /-[A-Za-z0-9_-]{8,9}\.(?:js|css|woff2?)$/;

// www.<PUBLIC_HOST> goes to the canonical URL. Onrender.com pages keep serving
// JARVIS until the public URL serves a verified HTTPS JARVIS page (see server/redirects.js).
const shouldRedirectHost = createHostRedirector({ publicUrl: PUBLIC_URL, mode: ONRENDER_REDIRECT_MODE });

function cacheControl(rel) {
  if (rel === 'sw.js' || rel === 'build.json' || rel === 'version.json' || rel === 'index.html' || rel === 'helix.html') {
    return 'no-store';
  }
  if (HASHED_ASSET.test(path.basename(rel))) return 'public, max-age=31536000, immutable';
  return 'no-cache';
}

function sendFile(req, res, filePath, rel) {
  let stat;
  try {
    stat = fs.statSync(filePath);
    if (!stat.isFile()) throw new Error('not a file');
  } catch {
    return false;
  }
  const type = MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream';
  const headers = {
    'content-type': type,
    'content-length': stat.size,
    'cache-control': cacheControl(rel),
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'strict-origin-when-cross-origin',
  };
  if (rel.startsWith('install/')) {
    headers['content-security-policy'] = "default-src 'self'; img-src 'self' data:; style-src 'unsafe-inline'; script-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  }
  res.writeHead(200, headers);
  if (req.method === 'HEAD') {
    res.end();
    return true;
  }
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.writableEnded) res.destroy();
  });
  stream.pipe(res);
  return true;
}

const server = http.createServer(async (req, res) => {
  let pathname;
  let rawPath = '/';
  let search = '';
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
    rawPath = url.pathname || '/';
    search = url.search || '';
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad request');
    return;
  }

  if (pathname === '/helix' || pathname === '/helix/') {
    res.writeHead(301, { location: '/' });
    res.end();
    return;
  }

  if (pathname === '/api' || pathname.startsWith('/api/')) {
    try {
      await handleApi(req, res, pathname);
    } catch (err) {
      console.error('[jarvis] api error:', err?.message || err);
      if (!res.headersSent) {
        res.writeHead(500, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
        res.end(JSON.stringify({ ok: false, error: 'Server error. Please try again.' }));
      } else if (!res.writableEnded) {
        res.end();
      }
    }
    return;
  }

  const host = String(req.headers.host || '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  const isPage = rawPath === '/' || rawPath.endsWith('.html') || !path.extname(rawPath);
  if (
    isPage && (req.method === 'GET' || req.method === 'HEAD')
    && !pathname.startsWith('/api') && !pathname.startsWith('/.well-known/')
    && await shouldRedirectHost(host)
  ) {
    res.writeHead(301, { location: `${PUBLIC_URL}${rawPath}${search}`, 'cache-control': 'no-store' });
    res.end();
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { allow: 'GET, HEAD', 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method not allowed');
    return;
  }

  if (pathname === '/favicon.ico') {
    res.writeHead(204, { 'cache-control': 'public, max-age=86400' });
    res.end();
    return;
  }

  let rel = pathname.replace(/^\/+/, '');
  if (!rel || rel.endsWith('/')) rel += 'index.html';
  const filePath = path.resolve(PUBLIC_DIR, rel);
  const inside = filePath === PUBLIC_DIR || filePath.startsWith(PUBLIC_DIR + path.sep);
  if (!inside) {
    res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }

  if (sendFile(req, res, filePath, rel)) return;

  const ext = path.extname(filePath);
  const wantsPage = !ext || ext === '.html';
  if (wantsPage && sendFile(req, res, path.join(PUBLIC_DIR, 'index.html'), 'index.html')) return;

  res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end('Not found');
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`JARVIS ${VERSION} listening on http://0.0.0.0:${PORT}`);
  // Load the promoted local adapter in the background when its files are present.
  if (localAdapterInfo().available) {
    ensureLocalAdapter().catch((err) => console.warn(`[jarvis] local adapter startup: ${err?.message || err}`));
  }
});

function shutdown() {
  closeJournal();
  closeToolDb();
  closePersonal();
  stopLocalAdapter();
  closeVoice();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
