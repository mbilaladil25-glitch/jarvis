import { readJson, sendJson } from './http.js';
import { buildSystemPrompt, createStreamSanitizer, sanitizeReply } from './persona.js';
import { completeChat, openStream } from './upstream.js';
import { detectToolIntent, formatToolContext, runTool, toolNotice } from './tools.js';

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

const SSE_HEADERS = {
  'content-type': 'text/event-stream; charset=utf-8',
  'cache-control': 'no-cache, no-transform',
  connection: 'keep-alive',
  'x-accel-buffering': 'no',
};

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
  const isPing = body.system === 'ping' && lastUser.toLowerCase() === 'ping';
  if (!wantsStream && isPing) {
    sendJson(res, 200, { ok: true, text: 'ONLINE' });
    return;
  }

  let system = buildSystemPrompt({ system: systemInput, memory: body.memory });
  const intent = isPing ? null : detectToolIntent(lastUser);

  if (!wantsStream) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 55000);
    const onClose = () => { if (!res.writableEnded) ac.abort(); };
    res.on('close', onClose);
    try {
      if (intent) {
        const toolResult = await runTool(intent);
        if (res.writableEnded || res.destroyed) return;
        if (!toolResult.ok) {
          sendJson(res, 200, { ok: true, text: sanitizeReply(toolResult.error), provider: 'jarvis-tools', model: 'Jarvis', tool: intent.name });
          return;
        }
        if (toolResult.reply) {
          sendJson(res, 200, { ok: true, text: sanitizeReply(toolResult.reply), provider: 'jarvis-tools', model: 'Jarvis', tool: intent.name });
          return;
        }
        const ctx = formatToolContext(intent, toolResult);
        if (ctx) system = buildSystemPrompt({ system: systemInput, memory: body.memory, live: ctx });
      }
      const result = await completeChat({ messages, system, signal: ac.signal });
      if (res.writableEnded || res.destroyed) return;
      sendJson(res, 200, { ok: true, text: sanitizeReply(result.text), provider: result.provider, model: 'Jarvis', ...(intent ? { tool: intent.name } : {}) });
    } catch (err) {
      console.warn(`[jarvis] chat failed: ${err?.detail || err?.message || err}`);
      if (!res.writableEnded && !res.destroyed) {
        sendJson(res, 502, { ok: false, error: 'Jarvis could not reach the model. Please try again in a moment.' });
      }
    } finally {
      clearTimeout(timer);
      res.off('close', onClose);
    }
    return;
  }

  const ac = new AbortController();
  const onClose = () => { if (!res.writableEnded) ac.abort(); };
  res.on('close', onClose);

  res.writeHead(200, SSE_HEADERS);
  res.flushHeaders?.();
  res.write(': jarvis-core\n\n');

  const writeEvent = (obj) => {
    if (res.writableEnded || res.destroyed) return false;
    res.write(`data: ${JSON.stringify(obj)}\n\n`);
    return true;
  };

  let sentAny = false;
  let errorSent = false;
  const send = (text) => {
    if (!text) return;
    if (writeEvent({ token: text })) sentAny = true;
  };
  const sanitizer = createStreamSanitizer(send);
  const finish = (extraEvent) => {
    if (extraEvent) errorSent = writeEvent(extraEvent) || errorSent;
    if (!sentAny && !errorSent && !res.destroyed) {
      writeEvent({ token: "I didn't get an answer from the model, sir. Please try again." });
    }
    if (!res.destroyed && !res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
    res.off('close', onClose);
  };

  if (intent) {
    const notice = toolNotice(intent);
    if (notice) writeEvent({ notice });
    const toolResult = await runTool(intent);
    if (res.destroyed || res.writableEnded) {
      res.off('close', onClose);
      return;
    }
    if (!toolResult.ok) {
      send(sanitizeReply(toolResult.error));
      finish();
      return;
    }
    if (toolResult.reply) {
      send(sanitizeReply(toolResult.reply));
      finish();
      return;
    }
    const ctx = formatToolContext(intent, toolResult);
    if (ctx) system = buildSystemPrompt({ system: systemInput, memory: body.memory, live: ctx });
  }

  if (ac.signal.aborted || res.destroyed) {
    res.off('close', onClose);
    return;
  }

  const openTimer = setTimeout(() => ac.abort(), 38000);
  let opened;
  try {
    opened = await openStream({ messages, system, signal: ac.signal });
  } catch (err) {
    clearTimeout(openTimer);
    if (!res.destroyed && !res.writableEnded) {
      if (!ac.signal.aborted) console.warn(`[jarvis] chat stream failed to open: ${err?.detail || err?.message || err}`);
      finish({ error: 'Jarvis could not reach the model. Please try again in a moment.' });
    } else {
      res.off('close', onClose);
    }
    return;
  }
  clearTimeout(openTimer);
  if (res.destroyed || res.writableEnded) {
    res.off('close', onClose);
    try { await opened.tokens.return?.(); } catch {}
    return;
  }

  try {
    for await (const token of opened.tokens) sanitizer.push(token);
    sanitizer.flush();
  } catch (err) {
    try { sanitizer.flush(); } catch {}
    console.warn(`[jarvis] chat stream interrupted: ${err?.detail || err?.message || err}`);
    finish({ error: 'The model stopped early. Please try again.' });
    return;
  }

  finish();
}
