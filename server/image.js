import { readJson, sendJson } from './http.js';

function clampSize(raw, fallback) {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(256, Math.min(1280, Math.round(n / 8) * 8));
}

function readSize(size) {
  const m = /^(\d{2,4})\s*x\s*(\d{2,4})$/i.exec(String(size || '').trim());
  if (!m) return { width: 1024, height: 1024 };
  return { width: clampSize(m[1], 1024), height: clampSize(m[2], 1024) };
}

export async function handleImage(req, res) {
  const body = await readJson(req, res, 2 * 1024 * 1024);
  if (!body || typeof body !== 'object') return;
  const prompt = typeof body.prompt === 'string' ? body.prompt.replace(/\s+/g, ' ').trim().slice(0, 1500) : '';
  if (!prompt) {
    sendJson(res, 400, { ok: false, error: 'Describe the image you want.' });
    return;
  }
  const { width, height } = readSize(body.size);
  const seed = Math.floor(Math.random() * 1e9);
  const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(prompt)}?width=${width}&height=${height}&nologo=true&seed=${seed}`;
  try {
    const upstream = await fetch(url, {
      headers: { accept: 'image/*', 'user-agent': 'JarvisAI/1.0' },
      signal: AbortSignal.timeout(80000),
      redirect: 'follow',
    });
    const type = (upstream.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!upstream.ok || !type.startsWith('image/')) {
      throw new Error(`image service HTTP ${upstream.status} (${type || 'no type'})`);
    }
    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.length < 500 || buf.length > 9 * 1024 * 1024) throw new Error(`unexpected image size ${buf.length}`);
    sendJson(res, 200, {
      ok: true,
      provider: 'jarvis',
      images: [`data:${type};base64,${buf.toString('base64')}`],
    });
  } catch (err) {
    console.warn(`[jarvis] image failed: ${err?.message || err}`);
    sendJson(res, 502, { ok: false, error: 'The image studio is busy. Please try again in a moment.' });
  }
}
