// Language model calls go through the Sprites connector gateway.
// The Sprite never holds the API key: the gateway identifies the calling
// Sprite, checks the connector's access policy, and attaches the credential.
// If no connector is reachable (local dev, connector not set up yet), callers
// get `null` and fall back to deterministic text, so the agent still works.
import { config } from './config.js';

let cachedBase = null;

export async function discoverGateway({ fetchImpl = fetch } = {}) {
  if (config.llm.baseUrl) return config.llm.baseUrl.replace(/\/$/, '');
  if (cachedBase) return cachedBase;
  const res = await fetchImpl(config.llm.gatewayListUrl, { signal: AbortSignal.timeout(5000) });
  if (!res.ok) throw new Error(`gateway list returned ${res.status}`);
  const body = await res.json();
  const conns = body.connections || [];
  const match = conns.find((c) =>
    [c.provider, c.name, c.slug].filter(Boolean).some((v) => String(v).toLowerCase().includes(config.llm.provider)),
  );
  const base = match && (match.gateway_base_url || match.connector?.gateway_base_url);
  if (!base) throw new Error(`no connected "${config.llm.provider}" connector for this Sprite`);
  cachedBase = String(base).replace(/\/$/, '');
  return cachedBase;
}

// Returns the model's text, or null when the connector is unavailable.
export async function complete(messages, { fetchImpl = fetch, maxTokens = 400 } = {}) {
  let base;
  try {
    base = await discoverGateway({ fetchImpl });
  } catch (err) {
    console.warn(`[llm] connector unavailable: ${err.message}`);
    return null;
  }
  try {
    const res = await fetchImpl(`${base}${config.llm.chatPath}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: config.llm.model, messages, max_tokens: maxTokens }),
      signal: AbortSignal.timeout(config.llm.timeoutMs),
    });
    if (!res.ok) {
      console.warn(`[llm] gateway returned ${res.status}: ${(await res.text()).slice(0, 200)}`);
      return null;
    }
    const body = await res.json();
    return body.choices?.[0]?.message?.content?.trim() || null;
  } catch (err) {
    console.warn(`[llm] request failed: ${err.message}`);
    return null;
  }
}

// Pulls the first JSON object out of a model reply.
export function parseJson(text) {
  if (!text) return null;
  const m = text.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]);
  } catch {
    return null;
  }
}
