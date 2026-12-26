// Run inside the Sprite to check the connector before anything else:
//   npm run doctor
// Prints what the Sprites gateway sees for this Sprite, then sends one tiny
// test prompt through the LLM connector. No key is read or printed.
import { config } from './config.js';
import { complete, discoverGateway } from './llm.js';

console.log(`gateway list: ${config.llm.gatewayListUrl}`);
try {
  const res = await fetch(config.llm.gatewayListUrl, { signal: AbortSignal.timeout(5000) });
  const body = await res.json();
  for (const kind of ['connections', 'restricted', 'available']) {
    for (const c of body[kind] || []) {
      console.log(`  [${kind}] ${c.provider || c.name}: ${c.gateway_base_url || ''}`);
      if (c.usage_snippet) console.log(`    usage: ${String(c.usage_snippet).split('\n')[0]}`);
    }
  }
} catch (err) {
  console.log(`  could not read gateway list (${err.message}). Are you inside a Sprite?`);
}

try {
  console.log(`\n${config.llm.provider} base: ${await discoverGateway()}`);
  console.log(`chat path: ${config.llm.chatPath}  model: ${config.llm.model}`);
  const reply = await complete([{ role: 'user', content: 'Reply with the single word: ready' }], { maxTokens: 5 });
  console.log(reply ? `model replied: ${reply}` : 'no reply. Check LLM_CHAT_PATH against the usage line above.');
} catch (err) {
  console.log(`connector not ready: ${err.message}`);
}
