// All runtime settings come from environment variables, so the same code runs
// on a laptop and inside a Sprite. No secrets live here: the LLM key is held by
// the Sprites connector, outside the VM.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function num(name, fallback) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? v : fallback;
}

export const config = {
  root,
  port: num('PORT', 8080),
  // Durable root disk of the Sprite. Survives sleep, warm and cold stops.
  dataDir: process.env.DATA_DIR || path.join(root, 'data'),
  // Days without touching a project before the agent treats it as drifting.
  abandonDays: num('ABANDON_DAYS', 3),
  // Upper bound for a suggested next step, in minutes.
  maxStepMinutes: num('MAX_STEP_MINUTES', 15),
  timezone: process.env.AGENT_TIMEZONE || 'America/Manaus',
  language: process.env.AGENT_LANGUAGE || 'English',
  // Optional shared secret for the web UI when the Sprite URL is public.
  accessToken: process.env.ACCESS_TOKEN || '',
  llm: {
    // Sprites 2 gateway, reachable only from inside a running Sprite.
    gatewayListUrl: process.env.GATEWAY_LIST_URL || 'http://sprite.internal/v1/gateway/list',
    provider: process.env.LLM_PROVIDER || 'openrouter',
    // Set this to skip discovery, e.g. the connector's gateway_base_url.
    baseUrl: process.env.LLM_GATEWAY_BASE_URL || '',
    // Path appended to the gateway base URL. Check `npm run doctor`.
    chatPath: process.env.LLM_CHAT_PATH || '/api/v1/chat/completions',
    model: process.env.LLM_MODEL || 'openrouter/auto',
    timeoutMs: num('LLM_TIMEOUT_MS', 30000),
  },
};
