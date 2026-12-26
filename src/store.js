// State on disk. Two files in DATA_DIR:
//   state.json   - current picture: goals, projects, open session, inbox
//   events.jsonl - append-only history: every touch, session, check-in, wake
// Writes go to a temp file and are renamed into place, so a Sprite that is
// suspended or stopped mid-write never leaves a half-written state.json.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function newId(prefix) {
  return `${prefix}_${crypto.randomBytes(5).toString('hex')}`;
}

export function emptyState(now = new Date()) {
  return {
    version: 1,
    createdAt: now.toISOString(),
    goals: [],
    projects: [],
    sessions: [],
    openSession: null,
    inbox: [],
    meta: { wakeCount: 0, lastWakeAt: null, lastCheckinAt: null },
  };
}

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.statePath = path.join(dataDir, 'state.json');
    this.eventsPath = path.join(dataDir, 'events.jsonl');
    fs.mkdirSync(dataDir, { recursive: true });
  }

  load() {
    if (!fs.existsSync(this.statePath)) return emptyState();
    return JSON.parse(fs.readFileSync(this.statePath, 'utf8'));
  }

  save(state) {
    const tmp = `${this.statePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, this.statePath);
  }

  log(type, data = {}, now = new Date()) {
    const line = JSON.stringify({ at: now.toISOString(), type, ...data });
    fs.appendFileSync(this.eventsPath, `${line}\n`);
  }

  // Load, change, save, in one step. `fn` may be async.
  async update(fn) {
    const state = this.load();
    const result = await fn(state);
    this.save(state);
    return result;
  }

  recentEvents(limit = 50) {
    if (!fs.existsSync(this.eventsPath)) return [];
    const lines = fs.readFileSync(this.eventsPath, 'utf8').trim().split('\n').filter(Boolean);
    return lines.slice(-limit).map((l) => JSON.parse(l));
  }
}
