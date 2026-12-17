export function sendJson(res, status, payload) {
  if (res.writableEnded || res.destroyed) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

export async function readJson(req, res, limit = 20 * 1024 * 1024) {
  const chunks = [];
  let size = 0;
  try {
    for await (const chunk of req) {
      size += chunk.length;
      if (size > limit) {
        sendJson(res, 413, { ok: false, error: 'Request is too large.' });
        return null;
      }
      chunks.push(chunk);
    }
  } catch {
    sendJson(res, 400, { ok: false, error: 'Could not read the request.' });
    return null;
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    sendJson(res, 400, { ok: false, error: 'Request body is empty.' });
    return null;
  }
  try {
    return JSON.parse(raw);
  } catch {
    sendJson(res, 400, { ok: false, error: 'Request body is not valid JSON.' });
    return null;
  }
}

export function clientClosed(res) {
  return Boolean(res.writableEnded || res.destroyed || res.writableNeedDrain === undefined && res.socket?.destroyed);
}
