import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Store, emptyState } from '../src/store.js';
import * as agent from '../src/agent.js';

const DAY = 24 * 60 * 60 * 1000;
const offline = async () => null; // no connector: engine must still work
const fakeModel = async () => '{"text":"Write the README intro paragraph","minutes":40,"why":"small win"}';

test('drift levels follow days since last touch', () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const p = { lastTouchedAt: new Date(now - 0.5 * DAY).toISOString() };
  assert.equal(agent.driftLevel(p, now, 3), 'fresh');
  p.lastTouchedAt = new Date(now - 1 * DAY).toISOString();
  assert.equal(agent.driftLevel(p, now, 3), 'cooling');
  p.lastTouchedAt = new Date(now - 4 * DAY).toISOString();
  assert.equal(agent.driftLevel(p, now, 3), 'drifting');
});

test('daily check-in nudges the oldest drifting project once', async () => {
  const now = new Date('2026-12-26T12:00:00Z');
  const s = emptyState(now);
  const a = agent.addProject(s, { title: 'Thesis review' }, new Date(now - 9 * DAY));
  agent.addProject(s, { title: 'Side app' }, new Date(now - 4 * DAY));
  agent.addProject(s, { title: 'Fresh one' }, now);
  const { entry, project } = await agent.dailyCheckin(s, { now, complete: offline });
  assert.equal(project.id, a.id);
  assert.equal(entry.kind, 'nudge');
  assert.match(entry.text, /quiet for 9 days/);
  assert.equal(s.inbox.length, 1);
  assert.equal(a.nextStep.source, 'fallback');
});

test('model step is clamped to the max minutes', async () => {
  const s = emptyState();
  const p = agent.addProject(s, { title: 'X' });
  const step = await agent.planNextStep(s, p, { complete: fakeModel });
  assert.equal(step.source, 'llm');
  assert.ok(step.minutes <= 15);
});

test('finishing a session after drift counts a return and plans next step', async () => {
  const start = new Date('2026-12-26T12:00:00Z');
  const s = emptyState(start);
  const p = agent.addProject(s, { title: 'Thesis' }, new Date(start - 6 * DAY));
  agent.startSession(s, p.id, start);
  const r = await agent.finishSession(s, { note: 'reread chapter 2' }, { now: new Date(+start + 15 * 60000), complete: offline });
  assert.equal(r.welcomeBack, true);
  assert.equal(r.session.minutes, 15);
  assert.equal(p.returns, 1);
  assert.equal(p.streakDays, 1);
  assert.equal(p.lastNote, 'reread chapter 2');
  assert.equal(agent.driftLevel(p, new Date(+start + 15 * 60000)), 'fresh');
  assert.ok(r.next.text);
});

test('state survives a restart on disk', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ot-'));
  const store = new Store(dir);
  await store.update((s) => agent.addProject(s, { title: 'Persisted' }));
  store.log('test');
  const again = new Store(dir).load();
  assert.equal(again.projects[0].title, 'Persisted');
  assert.equal(new Store(dir).recentEvents().length, 1);
});
