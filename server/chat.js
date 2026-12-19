import { readJson, sendJson } from './http.js';
import { buildSystemPrompt, countMemoryFacts, createStreamSanitizer, readModeContext, readTimezone, resolveHonorific, sanitizeReply } from './persona.js';
import { detectToolIntent, formatToolContext, toolNotice } from './tools.js';
import { recordExchange } from './journal.js';
import { buildSelfPrompt, getSelfSnapshot } from './self.js';
import { listMemories, markRemindersDone, personalAllowed, takeDueReminders } from './personal.js';
import { availableTools, buildToolPrompt, formatAgentResult, noticeFor, runAgentTool, runToolLoop } from './agent.js';
import { isCancelText, isConfirmText, takePending } from './confirm.js';
import { pcControlAvailable } from './pc-control.js';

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

  const startedAt = Date.now();
  const sessionId = getSessionId(req, body);
  const sessionKey = sessionId || `anon:${req.socket?.remoteAddress || 'local'}`;
  const headerTz = req.headers?.['x-jarvis-timezone'];
  const timezone = readTimezone(body.timezone || (Array.isArray(headerTz) ? headerTz[0] : headerTz));
  const hasImage = lastUserHasImage(messages);
  const canPersonal = !isPing && personalAllowed(req);
  const pcAvailable = !isPing && pcControlAvailable();
  const toolRuns = [];
  let exchangeSaved = false;
  let activeToolName = null;

  // Due reminders are announced once. They are marked done only after a reply succeeds,
  // so a failed model call or a closed tab does not swallow the reminder.
  let dueReminders = [];
  let dueMarked = false;
  if (canPersonal) {
    try { dueReminders = takeDueReminders({ markDone: false, markNotified: false }); } catch (err) { console.warn(`[jarvis] reminders unavailable: ${err?.message || err}`); }
  }
  const markDueDone = () => {
    if (dueMarked || !dueReminders.length) return;
    dueMarked = true;
    try { markRemindersDone(dueReminders.map((r) => r.id)); } catch (err) { console.warn(`[jarvis] reminder update failed: ${err?.message || err}`); }
  };
  const dueSuffix = () => (dueReminders.length
    ? `\n\nReminder${dueReminders.length > 1 ? 's' : ''}: ${dueReminders.slice(0, 5).map((r) => String(r.text || '').replace(/\s+/g, ' ').trim()).filter(Boolean).join('; ')}.`
    : '');
  let mergedMemory = Array.isArray(body.memory) ? body.memory.slice() : [];
  if (canPersonal) {
    try { mergedMemory = [...listMemories(25).map((m) => ({ text: m.text })), ...mergedMemory]; } catch {}
  }

  let selfPrompt = '';
  try {
    selfPrompt = buildSelfPrompt(getSelfSnapshot({
      memoryCount: countMemoryFacts(mergedMemory),
      personalAllowed: canPersonal,
      dueReminders: dueReminders.map((r) => ({ text: r.text, at: r.at })),
    }));
  } catch (err) {
    console.warn(`[jarvis] self-model unavailable: ${err?.message || err}`);
  }
  const buildSystem = (live) => buildSystemPrompt({ memory: mergedMemory, live, selfModel: selfPrompt, honorific, modes, timezone });
  let liveContext = '';
  if (dueReminders.length) {
    liveContext = [
      'Reminders due now (already marked done; mention each briefly and naturally in your reply):',
      ...dueReminders.slice(0, 5).map((r) => `- ${r.text}`),
    ].join('\n');
  }

  const tools = isPing ? [] : availableTools({ personal: canPersonal, pc: pcAvailable });
  const toolPrompt = buildToolPrompt(tools);

  const saveExchange = (fields = {}) => {
    if (exchangeSaved) return;
    exchangeSaved = true;
    recordExchange({
      userText: lastUser,
      assistantText: fields.assistantText ?? '',
      provider: fields.provider || '',
      model: 'Jarvis',
      toolName: fields.toolName ?? activeToolName,
      status: fields.status || 'ok',
      error: fields.error || '',
      durationMs: Date.now() - startedAt,
      sessionId,
      hasImage,
      toolRuns,
    });
  };

  const runToolForExchange = async (intent, { confirmed = false } = {}) => {
    const toolStarted = Date.now();
    const result = await runAgentTool(intent, { personalAllowed: canPersonal, pcAllowed: pcAvailable, timezone, confirmed });
    activeToolName = intent.name;
    toolRuns.push({
      name: intent.name,
      args: intent.args,
      ok: Boolean(result.ok),
      result: result.ok ? (result.text || result.reply || '') : (result.error || ''),
      durationMs: Date.now() - toolStarted,
    });
    return result;
  };

  // Safety gate: was a high-risk action waiting for this reply?
  let gateIntent = null;
  let cancelledReply = '';
  let fastIntent = null;
  if (!isPing) {
    const pending = takePending(sessionKey);
    if (pending) {
      if (isConfirmText(lastUser)) gateIntent = pending.intent;
      else if (isCancelText(lastUser)) cancelledReply = `Cancelled, ${honorific}.`;
    }
    if (!gateIntent && !cancelledReply) fastIntent = detectToolIntent(lastUser);
  }

  const pushToolRun = (run) => {
    if (run?.name) activeToolName = run.name;
    toolRuns.push(run);
  };

  if (!wantsStream) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 120000);
    const onClose = () => { if (!res.writableEnded) ac.abort(); };
    res.on('close', onClose);
    try {
      if (cancelledReply) {
        const text = sanitizeReply(cancelledReply, honorific);
        saveExchange({ assistantText: text, provider: 'jarvis-tools', status: 'ok' });
        sendJson(res, 200, { ok: true, text, provider: 'jarvis-tools', model: 'Jarvis' });
        return;
      }
      if (gateIntent) {
        const result = await runToolForExchange(gateIntent, { confirmed: true });
        if (res.writableEnded || res.destroyed) {
          saveExchange({ status: 'error', error: 'client disconnected', toolName: gateIntent.name });
          return;
        }
        liveContext = [liveContext, formatAgentResult(gateIntent, result, { moreTools: true })].filter(Boolean).join('\n\n');
      } else if (fastIntent) {
        const toolResult = await runToolForExchange(fastIntent);
        if (res.writableEnded || res.destroyed) {
          saveExchange({ status: 'error', error: 'client disconnected', toolName: fastIntent.name });
          return;
        }
        if (!toolResult.ok) {
          const text = sanitizeReply(toolResult.error, honorific);
          saveExchange({ assistantText: text, provider: 'jarvis-tools', toolName: fastIntent.name, status: 'error', error: toolResult.error });
          sendJson(res, 200, { ok: true, text, provider: 'jarvis-tools', model: 'Jarvis', tool: fastIntent.name });
          return;
        }
        if (toolResult.reply) {
          const text = sanitizeReply(toolResult.reply + dueSuffix(), honorific);
          markDueDone();
          saveExchange({ assistantText: text, provider: 'jarvis-tools', toolName: fastIntent.name, status: 'ok' });
          sendJson(res, 200, { ok: true, text, provider: 'jarvis-tools', model: 'Jarvis', tool: fastIntent.name });
          return;
        }
        const ctx = formatToolContext(fastIntent, toolResult);
        if (ctx) liveContext = [liveContext, ctx].filter(Boolean).join('\n\n');
      }
      const loop = await runToolLoop({
        messages,
        system: buildSystem(liveContext),
        honorific,
        tools,
        toolPrompt,
        stream: false,
        ac,
        onTool: pushToolRun,
        sessionKey,
        personalAllowed: canPersonal,
        pcAllowed: pcAvailable,
        timezone,
      });
      if (res.writableEnded || res.destroyed) {
        saveExchange({ assistantText: loop.text, provider: loop.provider, toolName: loop.toolName, status: 'error', error: 'client disconnected' });
        return;
      }
      const toolName = loop.toolName || activeToolName || fastIntent?.name || null;
      const status = loop.status === 'error' ? 'error' : 'ok';
      if (status === 'ok') markDueDone();
      saveExchange({ assistantText: loop.text, provider: loop.provider, toolName, status, error: status === 'error' ? loop.error : '' });
      sendJson(res, 200, {
        ok: true,
        text: loop.text,
        provider: loop.provider,
        model: 'Jarvis',
        ...(toolName ? { tool: toolName } : {}),
      });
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
  let lastToolName = activeToolName || null;
  const send = (text) => {
    if (!text) return;
    assistantText += text;
    if (writeEvent({ token: text })) sentAny = true;
  };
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
    if (status === 'ok' && !info.keepDue) markDueDone();
    saveExchange({
      assistantText,
      provider: info.provider ?? finalProvider,
      toolName: info.toolName ?? lastToolName,
      status,
      error,
    });
  };

  try {
    if (cancelledReply) {
      send(sanitizeReply(cancelledReply, honorific));
      finish(null, { status: 'ok', keepDue: true, provider: 'jarvis-tools', toolName: lastToolName });
      return;
    }
    if (gateIntent) {
      const notice = noticeFor(gateIntent);
      if (notice) writeEvent({ notice });
      const result = await runToolForExchange(gateIntent, { confirmed: true });
      lastToolName = gateIntent.name;
      if (res.destroyed || res.writableEnded) {
        saveExchange({ assistantText, provider: '', toolName: lastToolName, status: 'error', error: 'client disconnected' });
        res.off('close', onClose);
        return;
      }
      liveContext = [liveContext, formatAgentResult(gateIntent, result, { moreTools: true })].filter(Boolean).join('\n\n');
    } else if (fastIntent) {
      const notice = toolNotice(fastIntent) || noticeFor(fastIntent);
      if (notice) writeEvent({ notice });
      const toolResult = await runToolForExchange(fastIntent);
      lastToolName = fastIntent.name;
      if (res.destroyed || res.writableEnded) {
        saveExchange({ assistantText, provider: '', toolName: fastIntent.name, status: 'error', error: 'client disconnected' });
        res.off('close', onClose);
        return;
      }
      if (!toolResult.ok) {
        const text = sanitizeReply(toolResult.error, honorific);
        send(text);
        finish(null, { status: 'error', error: text, provider: 'jarvis-tools', toolName: fastIntent.name });
        return;
      }
      if (toolResult.reply) {
        send(sanitizeReply(toolResult.reply + dueSuffix(), honorific));
        finish(null, { status: 'ok', provider: 'jarvis-tools', toolName: fastIntent.name });
        return;
      }
      const ctx = formatToolContext(fastIntent, toolResult);
      if (ctx) liveContext = [liveContext, ctx].filter(Boolean).join('\n\n');
    }

    if (ac.signal.aborted || res.destroyed) {
      saveExchange({ assistantText, provider: '', toolName: lastToolName, status: 'error', error: 'client disconnected' });
      res.off('close', onClose);
      return;
    }

    const loop = await runToolLoop({
      messages,
      system: buildSystem(liveContext),
      honorific,
      tools,
      toolPrompt,
      stream: true,
      ac,
      onToken: send,
      onNotice: (notice) => { if (notice) writeEvent({ notice }); },
      onTool: (run) => {
        if (run?.name) lastToolName = run.name;
        toolRuns.push(run);
      },
      sessionKey,
      personalAllowed: canPersonal,
      pcAllowed: pcAvailable,
      timezone,
    });
    finalProvider = loop.provider || finalProvider;
    if (loop.toolName) lastToolName = loop.toolName;
    finish(null, {
      status: loop.status === 'error' ? 'error' : 'ok',
      provider: finalProvider,
      toolName: lastToolName,
      error: loop.error || '',
    });
  } catch (err) {
    const detail = err?.detail || err?.message || String(err);
    if (res.destroyed) {
      if (!ac.signal.aborted) console.warn(`[jarvis] chat stream interrupted: ${detail}`);
      saveExchange({
        assistantText,
        provider: finalProvider,
        toolName: lastToolName,
        status: assistantText ? 'partial' : 'error',
        error: 'client disconnected',
      });
      res.off('close', onClose);
      return;
    }
    console.warn(`[jarvis] chat stream failed: ${detail}`);
    const message = assistantText
      ? 'The model stopped early. Please try again.'
      : 'Jarvis could not reach the model. Please try again in a moment.';
    finish({ error: message }, { status: 'error', error: detail, provider: finalProvider, toolName: lastToolName });
  }
}
