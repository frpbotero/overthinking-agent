// Entry point for the scheduled Sprite automation.
// The automation wakes the sleeping Sprite, runs this script, and lets the
// Sprite sleep again (`--after sleep_if_woken`). Nobody has to have the page open.
import { config } from './config.js';
import { Store } from './store.js';
import { dailyCheckin } from './agent.js';

const store = new Store(config.dataDir);
const result = await store.update((s) => dailyCheckin(s));
store.log('checkin', { trigger: 'automation', projectId: result.project?.id || null });
console.log(`[checkin] ${result.entry.text}`);
