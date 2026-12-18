import { readJson, sendJson } from './http.js';
import { buildSystemPrompt, countMemoryFacts, createStreamSanitizer, readModeContext, resolveHonorific, sanitizeReply } from './persona.js';
import { completeChat, openStream } from './upstream.js';
import { detectToolIntent, formatToolContext, runTool, toolNotice } from './tools.js';
import { recordExchange } from './journal.js';
import { buildSelfPrompt, getSelfSnapshot } from './self.js';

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
  const clean = [];
  for (const m of rawMessages) {
    if (!m || typeof m !== 'object') continue;
    // System-role messages and body.system are ignored: the server locks the persona.
    if (m.role === 'system') continue;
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
  return { messages: clean.slice(-24) };
}

function lastUserText(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role === 'user') return contentToText(messages[i].content).trim();
  }
  return '';
}

function lastUserHasImage(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i].role !== 'user') continue;
    const content = messages[i].content;
    return Array.isArray(content) && content.some((p) => p?.type === 'image_url');
  }
  return false;
}

function getSessionId(req, body) {
  const raw = req.headers?.['x-jarvis-session'] ?? body?.sessionId ?? '';
  const value = (Array.isArray(raw) ? raw[0] : raw) || '';
  const session = typeof value === 'string' ? value.trim().slice(0, 80) : '';
  return /^[A-Za-z0-9._:-]{1,80}$/.test(session) ? session : null;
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
  const { messages } = prepareMessages(body);
  const honorific = resolveHonorific(body.honorific);
  // Operational modes are allowlisted server-side overlays. Client system prompts stay ignored.
  const modes = readModeContext(body);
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

  let selfPrompt = '';
  try {
    selfPrompt = buildSelfPrompt(getSelfSnapshot({ memoryCount: countMemoryFacts(body.memory) }));
  } catch (err) {
    console.warn(`[jarvis] self-model unavailable: ${err?.message || err}`);
  }
  const buildSystem = (live) => buildSystemPrompt({ memory: body.memory, live, selfModel: selfPrompt, honorific, modes });
  let system = buildSystem();
  const intent = isPing ? null : detectToolIntent(lastUser);
  const startedAt = Date.now();
  const sessionId = getSessionId(req, body);
  const hasImage = lastUserHasImage(messages);
  const toolRuns = [];
  let exchangeSaved = false;

  const saveExchange = (fields = {}) => {
    if (exchangeSaved) return;
    exchangeSaved = true;
    recordExchange({
      userText: lastUser,
      assistantText: fields.assistantText ?? '',
      provider: fields.provider || '',
      model: 'Jarvis',
      toolName: fields.toolName ?? (intent?.name || null),
      status: fields.status || 'ok',
      error: fields.error || '',
      durationMs: Date.now() - startedAt,
      sessionId,
      hasImage,
      toolRuns,
    });
  };

  const runToolForExchange = async (activeIntent) => {
    const toolStarted = Date.now();
    const result = await runTool(activeIntent);
    toolRuns.push({
      name: activeIntent.name,
      args: activeIntent.args,
      ok: Boolean(result.ok),
      result: result.text || result.reply || result.error || '',
      durationMs: Date.now() - toolStarted,
    });
    return result;
  };

  if (!wantsStream) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 55000);
    const onClose = () => { if (!res.writableEnded) ac.abort(); };
    res.on('close', onClose);
    try {
      if (intent) {
        const toolResult = await runToolForExchange(intent);
        if (res.writableEnded || res.destroyed) {
          saveExchange({ status: 'error', error: 'client disconnected', toolName: intent.name });
          return;
        }
        if (!toolResult.ok) {
          const text = sanitizeReply(toolResult.error, honorific);
          saveExchange({ assistantText: text, provider: 'jarvis-tools', toolName: intent.name, status: 'error', error: toolResult.error });
          sendJson(res, 200, { ok: true, text, provider: 'jarvis-tools', model: 'Jarvis', tool: intent.name });
          return;
        }
        if (toolResult.reply) {
          const text = sanitizeReply(toolResult.reply, honorific);
          saveExchange({ assistantText: text, provider: 'jarvis-tools', toolName: intent.name, status: 'ok' });
          sendJson(res, 200, { ok: true, text, provider: 'jarvis-tools', model: 'Jarvis', tool: intent.name });
          return;
        }
        const ctx = formatToolContext(intent, toolResult);
        if (ctx) system = buildSystem(ctx);
      }
      const result = await completeChat({ messages, system, signal: ac.signal });
      if (res.writableEnded || res.destroyed) {
        saveExchange({ status: 'error', error: 'client disconnected' });
        return;
      }
      const text = sanitizeReply(result.text, honorific);
      saveExchange({ assistantText: text, provider: result.provider, status: 'ok' });
      sendJson(res, 200, { ok: true, text, provider: result.provider, model: 'Jarvis', ...(intent ? { tool: intent.name } : {}) });
    } catch (err) {
      const detail = err?.detail || err?.message || String(err);
      console.warn(`[jarvis] chat failed: ${detail}`);
      saveExchange({ status: 'error', error: detail });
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

  let assistantText = '';
  let sentAny = false;
  let errorSent = false;
  let finalProvider = '';
  const send = (text) => {
    if (!text) return;
    assistantText += text;
    if (writeEvent({ token: text })) sentAny = true;
  };
  const sanitizer = createStreamSanitizer(send, honorific);
  const finish = (extraEvent, info = {}) => {
    if (extraEvent) errorSent = writeEvent(extraEvent) || errorSent;
    const hadContent = Boolean(assistantText);
    if (!sentAny && !errorSent && !res.destroyed) {
      writeEvent({ token: `I didn't get an answer from the model, ${honorific}. Please try again.` });
    }
    if (!res.destroyed && !res.writableEnded) {
      res.write('data: [DONE]\n\n');
      res.end();
    }
    res.off('close', onClose);
    let status = info.status || (extraEvent ? 'error' : hadContent ? 'ok' : 'error');
    let error = info.error || extraEvent?.error || (status === 'error' && !hadContent ? 'empty reply' : '');
    if (status === 'ok' && !hadContent) {
      status = 'error';
      error = error || 'empty reply';
    }
    saveExchange({
      assistantText,
      provider: info.provider ?? finalProvider,
      toolName: info.toolName ?? (intent?.name || null),
      status,
      error,
    });
  };

  if (intent) {
    const notice = toolNotice(intent);
    if (notice) writeEvent({ notice });
    const toolResult = await runToolForExchange(intent);
    if (res.destroyed || res.writableEnded) {
      saveExchange({ assistantText, provider: '', toolName: intent.name, status: 'error', error: 'client disconnected' });
      res.off('close', onClose);
      return;
    }
    if (!toolResult.ok) {
      const text = sanitizeReply(toolResult.error, honorific);
      send(text);
      finish(null, { status: 'error', error: text, provider: 'jarvis-tools', toolName: intent.name });
      return;
    }
    if (toolResult.reply) {
      send(sanitizeReply(toolResult.reply, honorific));
      finish(null, { status: 'ok', provider: 'jarvis-tools', toolName: intent.name });
      return;
    }
    const ctx = formatToolContext(intent, toolResult);
    if (ctx) system = buildSystem(ctx);
  }

  if (ac.signal.aborted || res.destroyed) {
    saveExchange({ assistantText, provider: '', toolName: intent?.name || null, status: 'error', error: 'client disconnected' });
    res.off('close', onClose);
    return;
  }

  const openTimer = setTimeout(() => ac.abort(), 38000);
  let opened;
  try {
    opened = await openStream({ messages, system, signal: ac.signal });
  } catch (err) {
    clearTimeout(openTimer);
    const detail = err?.detail || err?.message || String(err);
    if (!res.destroyed && !res.writableEnded) {
      if (!ac.signal.aborted) console.warn(`[jarvis] chat stream failed to open: ${detail}`);
      finish({ error: 'Jarvis could not reach the model. Please try again in a moment.' }, { status: 'error', error: detail });
    } else {
      saveExchange({ assistantText, provider: '', toolName: intent?.name || null, status: 'error', error: `client disconnected (${detail})` });
      res.off('close', onClose);
    }
    return;
  }
  clearTimeout(openTimer);
  if (res.destroyed || res.writableEnded) {
    res.off('close', onClose);
    try { await opened.tokens.return?.(); } catch {}
    saveExchange({ assistantText, provider: opened.provider, toolName: intent?.name || null, status: 'error', error: 'client disconnected' });
    return;
  }
  finalProvider = opened.provider;

  try {
    for await (const token of opened.tokens) sanitizer.push(token);
    sanitizer.flush();
  } catch (err) {
    try { sanitizer.flush(); } catch {}
    const detail = err?.detail || err?.message || String(err);
    if (res.destroyed) {
      if (!ac.signal.aborted) console.warn(`[jarvis] chat stream interrupted: ${detail}`);
      saveExchange({
        assistantText,
        provider: finalProvider,
        toolName: intent?.name || null,
        status: assistantText ? 'partial' : 'error',
        error: 'client disconnected',
      });
      res.off('close', onClose);
      return;
    }
    console.warn(`[jarvis] chat stream interrupted: ${detail}`);
    finish({ error: 'The model stopped early. Please try again.' }, { status: 'error', error: detail, provider: finalProvider });
    return;
  }

  finish(null, { status: 'ok', provider: finalProvider });
}
