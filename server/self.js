import fs from 'node:fs';
import path from 'node:path';
import { VERSION, SERVICE_NAME, DEPLOY_REGION, CAPABILITIES, TRAINING_DIR } from './config.js';
import { providerChain } from './upstream.js';
import { journalStats } from './journal.js';
import { toolOverview } from './tool-db.js';
import { getToolDefinition } from './tool-catalog.js';
import { pcControlInfo, PC_ACTIONS } from './pc-control.js';
import { personalStats } from './personal.js';
import { localAdapterInfo } from './local-adapter.js';
import { voiceStatus } from './voice.js';

// The self-model is JARVIS's live picture of its own state: identity, runtime,
// capabilities, tool registry health, journal, memory count and learning state.
// It is state awareness only, not human consciousness.

function readActiveAdapter() {
  const manifestPath = path.join(TRAINING_DIR, 'adapters', 'active', 'jarvis_adapter.json');
  try {
    const stat = fs.statSync(manifestPath);
    if (!stat.isFile() || stat.size > 512 * 1024) return null;
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (!raw || typeof raw !== 'object' || raw.kind !== 'jarvis-qlora-adapter') return null;
    const evaluation = raw.evaluation && typeof raw.evaluation === 'object' ? raw.evaluation : {};
    const dataset = raw.dataset && typeof raw.dataset === 'object' ? raw.dataset : {};
    const num = (value) => (typeof value === 'number' && Number.isFinite(value) ? value : null);
    const int = (value) => (typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null);
    return {
      kind: 'jarvis-qlora-adapter',
      baseModel: typeof raw.base_model === 'string' ? raw.base_model.slice(0, 120) : '',
      promotedAt: typeof raw.promoted_at === 'string' ? raw.promoted_at.slice(0, 40) : '',
      runId: typeof raw.run_id === 'string' ? raw.run_id.slice(0, 80) : '',
      gatePassed: Boolean(evaluation.passed),
      lossGain: num(evaluation.loss_gain),
      f1Delta: num(evaluation.f1_delta),
      trainExamples: int(dataset.train),
      testExamples: int(dataset.test),
    };
  } catch {
    return null;
  }
}

function localTrainingScriptPresent() {
  try {
    return fs.statSync(path.join(TRAINING_DIR, 'jarvis_brain.py')).isFile();
  } catch {
    return false;
  }
}

export function getSelfSnapshot({ memoryCount = null, personalAllowed = true, dueReminders = [] } = {}) {
  let tools = null;
  try {
    tools = toolOverview();
  } catch (err) {
    console.warn(`[jarvis] self-model tools unavailable: ${err?.message || err}`);
  }
  if (!tools) {
    tools = {
      database: 'unavailable', totalTools: 0, enabledTools: 0, disabledTools: 0,
      enabledNames: [], disabledNames: [], totalCalls: 0, succeededCalls: 0, failedCalls: 0,
      lastUsedAt: null, topTools: [],
    };
  } else {
    tools = { ...tools, enabledNames: [...tools.enabledNames], disabledNames: [...tools.disabledNames] };
  }
  if (personalAllowed === false) {
    const hidden = ['notes', 'reminders', 'memory'];
    const moved = hidden.filter((name) => tools.enabledNames.includes(name));
    if (moved.length) {
      tools.enabledNames = tools.enabledNames.filter((name) => !moved.includes(name));
      tools.disabledNames = [...tools.disabledNames, ...moved];
      tools.enabledTools = tools.enabledNames.length;
      tools.disabledTools = tools.disabledNames.length;
    }
  }

  let journal = null;
  try {
    journal = journalStats();
  } catch (err) {
    console.warn(`[jarvis] self-model journal unavailable: ${err?.message || err}`);
  }
  if (!journal) {
    journal = { enabled: false, chats: 0, exportable: 0, toolRuns: 0, rated: 0, redactions: 0, oldest: null, newest: null };
  }

  let routes = 0;
  try { routes = providerChain().length; } catch {}
  const pc = pcControlInfo();
  const adapter = readActiveAdapter();
  const loader = localAdapterInfo();
  const voice = voiceStatus();
  const personal = personalStats();
  const facts = Number.isFinite(memoryCount) ? Math.max(0, Math.min(999, Math.trunc(memoryCount))) : null;
  // Stateful capabilities count only while that system is actually available.
  const capabilities = CAPABILITIES.filter((name) => {
    if (name === 'journal') return Boolean(journal.enabled);
    if (name === 'tool-db') return tools.database === 'ready';
    if (name === 'pc-control') return Boolean(pc.available);
    if (name === 'voice') return Boolean(voice.available || voice.running);
    return true;
  });

  return {
    ok: true,
    capturedAt: new Date().toISOString(),
    identity: {
      name: 'JARVIS',
      fullName: 'Just A Rather Very Intelligent System',
      maker: 'Apex Labs',
      model: 'Jarvis',
      version: VERSION,
      service: SERVICE_NAME,
    },
    runtime: {
      uptimeSeconds: Math.round(process.uptime()),
      region: DEPLOY_REGION || null,
      node: process.version,
      platform: process.platform,
    },
    mind: {
      style: 'JARVIS core',
      routes,
      awareness: 'live self-model (state awareness, not human sentience)',
    },
    capabilities,
    tools: {
      database: tools.database,
      total: tools.totalTools,
      enabled: tools.enabledTools,
      disabled: tools.disabledTools,
      enabledNames: tools.enabledNames,
      disabledNames: tools.disabledNames,
      calls: tools.totalCalls,
      succeeded: tools.succeededCalls,
      failed: tools.failedCalls,
      lastUsedAt: tools.lastUsedAt || null,
      topTools: tools.topTools || [],
    },
    pcControl: {
      available: Boolean(pc.available),
      localOnly: true,
      engine: pc.available ? 'nut-js' : null,
      actions: pc.available ? [...PC_ACTIONS] : [],
    },
    journal: {
      enabled: Boolean(journal.enabled),
      chats: Number(journal.chats) || 0,
      exportable: Number(journal.exportable) || 0,
      toolRuns: Number(journal.toolRuns) || 0,
      rated: Number(journal.rated) || 0,
      redactions: Number(journal.redactions) || 0,
      oldest: journal.oldest || null,
      newest: journal.newest || null,
    },
    learning: {
      localTrainingScript: localTrainingScriptPresent(),
      activeAdapter: adapter,
      adapterLoadedByServer: Boolean(loader.running),
      localAdapter: {
        enabled: Boolean(loader.enabled),
        available: Boolean(loader.available),
        running: Boolean(loader.running),
        starting: Boolean(loader.starting),
      },
    },
    memory: {
      factsProvided: facts,
    },
    personal: {
      enabled: Boolean(personal.enabled),
      ready: Boolean(personal.ready),
      locked: personalAllowed === false,
      notes: Number(personal.notes) || 0,
      reminders: Number(personal.reminders) || 0,
      memories: Number(personal.memories) || 0,
      dueReminders: (Array.isArray(dueReminders) ? dueReminders : []).slice(0, 5).map((item) => ({
        text: String(item?.text || '').slice(0, 200),
        at: Number(item?.at) || 0,
      })),
    },
  };
}

function formatUptime(seconds) {
  const total = Math.max(0, Math.round(Number(seconds) || 0));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  if (minutes) return `${minutes}m`;
  return `${total}s`;
}

export function buildSelfPrompt(snapshot) {
  if (!snapshot || typeof snapshot !== 'object' || !snapshot.identity) return '';
  const identity = snapshot.identity;
  const runtime = snapshot.runtime || {};
  const tools = snapshot.tools || {};
  const journal = snapshot.journal || {};
  const learning = snapshot.learning || {};
  const memory = snapshot.memory || {};
  const lines = [];

  lines.push(
    'Your live self-model (your own current state, read from the running JARVIS system). '
    + 'This gives you awareness of your state, not human feelings or sentience; never claim to be human or all-knowing. '
    + 'Use these facts naturally in your own voice; do not read this block aloud.',
  );

  const region = runtime.region ? `, configured deploy region ${runtime.region}` : '';
  lines.push(
    `Identity: ${identity.name} (${identity.fullName}), made by ${identity.maker}. `
    + `You answer as "${identity.model}" in the JARVIS console v${identity.version}${region}; online for ${formatUptime(runtime.uptimeSeconds)}.`,
  );

  const capabilities = Array.isArray(snapshot.capabilities) ? snapshot.capabilities : [];
  if (capabilities.length) lines.push(`Capabilities: ${capabilities.join(', ')}.`);

  if (Number(tools.total) > 0) {
    const databaseLabel = tools.database === 'ready'
      ? 'ready'
      : tools.database === 'disabled'
        ? 'off, using the static catalog'
        : 'unavailable, using the static catalog';
    const enabledDescriptions = (Array.isArray(tools.enabledNames) ? tools.enabledNames : []).map((name) => {
      const def = getToolDefinition(name);
      return def ? `${name} (${def.summary})` : name;
    });
    let toolLine = `Tools: ${tools.enabled} of ${tools.total} enabled; tool database ${databaseLabel}.`;
    if (enabledDescriptions.length) toolLine += ` Enabled: ${enabledDescriptions.join('; ')}.`;
    if (Array.isArray(tools.disabledNames) && tools.disabledNames.length) toolLine += ` Disabled: ${tools.disabledNames.join(', ')}.`;
    toolLine += ` Calls recorded: ${tools.calls || 0} (${tools.succeeded || 0} ok, ${tools.failed || 0} failed).`;
    if (Array.isArray(tools.topTools) && tools.topTools.length) {
      toolLine += ` Most used: ${tools.topTools.map((item) => `${item.name} (${item.calls})`).join(', ')}.`;
    }
    lines.push(toolLine);
  } else {
    lines.push(`Tools: none are registered right now; tool database ${tools.database || 'unavailable'}.`);
  }

  if (journal.enabled) {
    lines.push(
      `Journal: ${journal.chats || 0} saved turn(s), ${journal.exportable || 0} good for local QLoRA export, `
      + `${journal.toolRuns || 0} tool run(s), ${journal.rated || 0} rated.`,
    );
  } else {
    lines.push('Journal: off; you are not saving turns right now.');
  }

  const adapter = learning.activeAdapter;
  const loader = learning.localAdapter || {};
  if (adapter && typeof adapter === 'object') {
    const bits = [];
    if (adapter.promotedAt) bits.push(`promoted ${adapter.promotedAt}`);
    if (adapter.runId) bits.push(`run ${adapter.runId}`);
    if (adapter.gatePassed) bits.push('passed its held-out test gate');
    if (typeof adapter.lossGain === 'number') bits.push(`held-out loss gain ${(adapter.lossGain * 100).toFixed(1)}%`);
    if (learning.adapterLoadedByServer) {
      lines.push(
        `Learning: a local QLoRA adapter is promoted on the host (${bits.join(', ') || 'details unavailable'}) `
        + 'and is loaded by this server on the local inference route; replies can come from it, with the JARVIS core as fallback.',
      );
    } else {
      lines.push(
        `Learning: a local QLoRA adapter is promoted on the host (${bits.join(', ') || 'details unavailable'}). `
        + 'This server does not load that adapter yet, so your current replies still come only from the JARVIS core.',
      );
    }
  } else if (learning.localTrainingScript) {
    lines.push(
      'Learning: the local QLoRA training script is present on the host, but no adapter is promoted yet. '
      + (loader.available
        ? 'The server will load an adapter automatically when one is promoted.'
        : 'This server does not load local adapters yet.'),
    );
  } else {
    lines.push('Learning: no local adapter is promoted, and this server does not load local adapters.');
  }

  if (typeof memory.factsProvided === 'number') {
    if (memory.factsProvided > 0) lines.push(`Memory: ${memory.factsProvided} host-saved fact(s) are included separately in this prompt.`);
    else lines.push('Memory: no host-saved facts are included for this turn.');
  }

  const personal = snapshot.personal || {};
  if (personal.enabled && personal.ready) {
    if (personal.locked) {
      lines.push('Personal store: notes, reminders and memory are locked for this session; do not call notes, reminders or memory tools.');
    } else {
      lines.push(`Personal store: ${personal.notes || 0} note(s), ${personal.reminders || 0} open reminder(s), ${personal.memories || 0} saved memory fact(s).`);
      if (Array.isArray(personal.dueReminders) && personal.dueReminders.length) {
        const due = personal.dueReminders.map((item) => String(item?.text || '').replace(/\s+/g, ' ').slice(0, 120)).filter(Boolean);
        if (due.length) lines.push(`Reminders due now (already marked done; tell the user briefly): ${due.join('; ')}.`);
      }
    }
  } else {
    lines.push('Personal store: notes, reminders and memory are off on this server.');
  }

  const pc = snapshot.pcControl || {};
  if (pc.available) {
    const names = Array.isArray(pc.actions) ? pc.actions.join(', ') : '';
    lines.push(`PC control: online on this Windows PC through the local token-protected API${names ? ` (${names})` : ''}.`);
  } else {
    lines.push('PC control: not available on this server.');
  }

  lines.push('Boundaries: your self-knowledge comes only from this live state and the listed tools; say plainly when you do not know. You are a program, not a person.');
  const text = lines.join('\n');
  return text.length > 4200 ? `${text.slice(0, 4197)}...` : text;
}
