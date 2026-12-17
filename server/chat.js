import { readJson, sendJson } from './http.js';
import { buildSystemPrompt, createStreamSanitizer, sanitizeReply } from './persona.js';
import { completeChat, openStream } from './upstream.js';

function contentToText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .map((p) => (p && typeof p === 'object' && p.type === 'text' && typeof p.text === 'string' ? p.text : ''))
    .filter(Boolean)
    .join('\n');
}

function prepareMessages(body) {
  const rawMessages = Array.isArray(body?.messages) ? body.messages : [];
  const sysParts = [];
  if (typeof body?.system === 'string') sysParts.push(body.system);
  const clean = [];
  for (const m of rawMessages) {
    if (!m || typeof m !== 'object') continue;
    if (m.role === 'system') {
      if (typeof m.content === 'string') sysParts.push(m.content);
      continue;
    }
    if (m.role !== 'user' && m.role !== 'assistant') continue;
    if (typeof m.content === 'string') {
      const text = m.content.trim();
      if (text) clean.push({ role: m.role, content: text.slice(0, 12000) });
    } else if (Array.isArray(m.content)) {
      const parts = [];
      for (const p of m.content.slice(0, 8)) {
        if (!p || typeof p !== 'object') continue;
        if (p.type === 'text' && typeof p.text === 'string' && p.text.trim()) {
          parts.push({ type: 'text', text: p.text.slice(0, 12000) });
        } else if (p.type === 'image_url' && typeof p.image_url?.url === 'string' && /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(p.image_url.url) && p.image_url.url.length < 12 * 1024 * 1024) {
          parts.push({ type: 'image_url', image_url: { url: p.image_url.url } });
        }
      }
      if (parts.length) clean.push({ role: m.role, content: parts });
    }
  }
  if (!clean.length && typeof body?.prompt === 'string' && body.prompt.trim()) {
    clean.push({ role: 'user', content: body.prompt.trim().slice(0, 12000) });
  }
  if (!clean.length && typeof body?.message === 'string' && body.message.trim()) {
    clean.push({ role: 'user', content: body.message.trim().slice(0, 12000) });
  }
  return { messages: clean.slice(-24), systemInput: sysParts.filter(Boolean).join('\n') };
}

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return contentToText(messages[i].content).trim();
  }
  return '';
}

export async function handleChat(req, res) {
  const body = await readJson(req, res);
  if (!body || typeof body !== 'object') return;
  const { messages, systemInput } = prepareMessages(body);
  const lastUser = lastUserText(messages);
  if (!messages.length || !lastUser) {
    sendJson(res, 400, { ok: false, error: 'Type a message for Jarvis.' });
    return;
  }
  const wantsStream = body.stream !== false;
  if (!wantsStream && body.system === 'ping' && lastUser.toLowerCase() === 'ping') {
    sendJson(res, 200, { ok: true, text: 'ONLINE' });
    return;
  }

  const system = buildSystemPrompt({ system: systemInput, memory: body.memory });

  if (!wantsStream) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 55000);
    const onClose = () => { if (!res.writableEnded) ac.abort(); };
    res.on('close', onClose);
    try {
      const result = await completeChat({ messages, system, signal: ac.signal });
      sendJson(res, 200, { ok: true, text: sanitizeReply(result.text), provider: result.provider, model: 'Jarvis' });
    } catch (err) {
      console.warn(`[jarvis] chat failed: ${err?.detail || err?.message || err}`);
      sendJson(res, 502, { ok: false, error: 'Jarvis could not reach the model. Please try again in a moment.' });
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
    return;
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), 38000);
  const onClose = () => { if (!res.writableEnded) ac.abort(); };
  res.on('close', onClose);

  let opened;
  try {
    opened = await openStream({ messages, system, signal: ac.signal });
  } catch (err) {
    clearTimeout(timer);
    res.off('close', onClose);
    console.warn(`[jarvis] chat stream failed to open: ${err?.detail || err?.message || err}`);
    if (!res.writableEnded && !res.destroyed) {
      sendJson(res, 502, { ok: false, error: 'Jarvis could not reach the model. Please try again in a moment.' });
    }
    return;
  }
  clearTimeout(timer);
  if (res.destroyed || res.writableEnded) {
    res.off('close', onClose);
    try { await opened.tokens.return?.(); } catch {}
    return;
  }

  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.flushHeaders?.();
  const writeEvent = (obj) => {
    if (res.writableEnded || res.destroyed) return false;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
    return true;
  };
  res.write(': jarvis-core\n\n');

  let sentAny = false;
  let errorSent = false;
  const send = (text) => {
    if (!text) return;
    if (writeEvent({ token: text })) sentAny = true;
  };
  const sanitizer = createStreamSanitizer(send);

  try {
    for await (const token of opened.tokens) sanitizer.push(token);
    sanitizer.flush();
  } catch (err) {
    try { sanitizer.flush(); } catch {}
    console.warn(`[jarvis] chat stream interrupted: ${err?.detail || err?.message || err}`);
    if (!res.destroyed) {
      errorSent = writeEvent({ error: 'The model stopped early. Please try again.' });
    }
  }

  if (!sentAny && !errorSent && !res.destroyed) {
    writeEvent({ token: "I didn't get an answer from the model, sir. Please try again." });
  }
  if (!res.destroyed && !res.writableEnded) {
    res.write('data: [DONE]\n\n');
    res.end();
  }
  res.off('close', onClose);
}
