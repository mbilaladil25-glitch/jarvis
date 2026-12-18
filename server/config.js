import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const VERSION = '1.0.0';
export const SERVICE_NAME = 'jarvis';
// Local runs default to http://localhost:5000; the Dockerfile sets PORT=10000 for Render.
const portText = String(process.env.PORT || '').trim();
const configuredPort = /^\d+$/.test(portText) ? Number(portText) : 0;
export const PORT = configuredPort > 0 && configuredPort < 65536 ? configuredPort : 5000;
export const DEPLOY_REGION = String(process.env.RENDER_REGION || '').trim();
export const REGION = DEPLOY_REGION || 'oregon';
export const UPSTREAM_BASE = (process.env.JARVIS_UPSTREAM || 'https://helix-console.pages.dev/api').replace(/\/+$/, '');
const DEFAULT_PUBLIC_URL = 'https://sstarkindustries.com';
const LEGACY_PUBLIC_HOSTS = new Set(['stark-industries.com', 'www.stark-industries.com']);
function resolvePublicUrl(raw) {
  const cleaned = String(raw || '').trim().replace(/\/+$/, '');
  if (!cleaned) return DEFAULT_PUBLIC_URL;
  try {
    const parsed = new URL(cleaned);
    if ((parsed.protocol === 'http:' || parsed.protocol === 'https:') && LEGACY_PUBLIC_HOSTS.has(parsed.hostname.toLowerCase())) return DEFAULT_PUBLIC_URL;
  } catch {}
  return cleaned;
}
// The old stark-industries.com domain points at an unrelated site; migrate stale env values to the new domain.
export const PUBLIC_URL = resolvePublicUrl(process.env.JARVIS_PUBLIC_URL);
// auto: onrender.com pages redirect only after PUBLIC_URL serves a verified HTTPS JARVIS page.
const onrenderRedirectText = String(process.env.JARVIS_ONRENDER_REDIRECT || 'auto').trim().toLowerCase();
export const ONRENDER_REDIRECT_MODE = ['on', 'true', '1', 'yes'].includes(onrenderRedirectText)
  ? 'on'
  : ['off', 'false', '0', 'no'].includes(onrenderRedirectText) ? 'off' : 'auto';
export const UPSTREAM_PROVIDER = process.env.JARVIS_UPSTREAM_PROVIDER || 'helix';
export const UPSTREAM_MODEL = process.env.JARVIS_UPSTREAM_MODEL || 'cohere/command-a';
export const MODEL_BASE = (process.env.JARVIS_MODEL_BASE || '').replace(/\/+$/, '');
export const MODEL_KEY = process.env.JARVIS_MODEL_KEY || '';
export const MODEL_NAME = process.env.JARVIS_MODEL || '';
export const JARVIS_PROVIDER = (process.env.JARVIS_PROVIDER || '').toLowerCase();
export const CAPABILITIES = Object.freeze([
  'chat', 'stream', 'vision', 'memory', 'reports', 'images', 'live-tools', 'journal', 'tool-db', 'self-model', 'pc-control',
]);

const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const TRAINING_DIR = process.env.JARVIS_TRAINING_DIR
  ? path.resolve(process.env.JARVIS_TRAINING_DIR)
  : path.join(PROJECT_ROOT, 'training');

export const DATA_DIR = process.env.JARVIS_DATA_DIR ? path.resolve(process.env.JARVIS_DATA_DIR) : path.join(process.cwd(), 'data');
export const JOURNAL_PATH = process.env.JARVIS_JOURNAL_PATH ? path.resolve(process.env.JARVIS_JOURNAL_PATH) : path.join(DATA_DIR, 'jarvis-journal.sqlite');
export const JOURNAL_ENABLED = !/^(?:0|false|off|no)$/i.test(process.env.JARVIS_JOURNAL || 'on');
export const JOURNAL_TOKEN = process.env.JARVIS_JOURNAL_TOKEN || '';
export const TOOL_DB_PATH = process.env.JARVIS_TOOL_DB_PATH ? path.resolve(process.env.JARVIS_TOOL_DB_PATH) : path.join(DATA_DIR, 'jarvis-tools.sqlite');
export const TOOL_DB_ENABLED = !/^(?:0|false|off|no)$/i.test(process.env.JARVIS_TOOL_DB || 'on');
export const PC_CONTROL_ENABLED = !/^(?:0|false|off|no)$/i.test(process.env.JARVIS_PC_CONTROL || 'on');
export const PC_CONTROL_TOKEN = String(process.env.JARVIS_PC_TOKEN || '').trim();
