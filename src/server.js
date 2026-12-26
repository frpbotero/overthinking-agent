// HTTP service registered on the Sprite. It is restarted on every cold wake,
// reads its memory from the durable disk, and serves a tiny web UI + JSON API.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.js';
import { Store } from './store.js';
import * as agent from './agent.js';

const store = new Store(config.dataDir);
const indexHtml = () => fs.readFileSync(path.join(config.root, 'public', 'index.html'));

// Record the boot: this is what proves the Sprite woke with its memory intact.
await store.update((s) => {
  s.meta.wakeCount += 1;
  s.meta.lastWakeAt = new Date().toISOString();
});
store.log('boot');

function send(res, status, body, headers = {}) {
  const isJson = typeof body !== 'string' && !Buffer.isBuffer(body);
  res.writeHead(status, {
    'Content-Type': isJson ? 'application/json' : 'text/html; charset=utf-8',
    ...headers,
  });
  res.end(isJson ? JSON.stringify(body) : body);
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
  }
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw Object.assign(new Error('invalid JSON'), { status: 400 });
  }
}

function authorized(req, url) {
  if (!config.accessToken) return { ok: true };
  const cookie = /(?:^|;\s*)ot=([^;]+)/.exec(req.headers.cookie || '')?.[1];
  if (cookie === config.accessToken) return { ok: true };
  if (url.searchParams.get('key') === config.accessToken) {
    return { ok: true, setCookie: `ot=${config.accessToken}; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=2592000` };
  }
  return { ok: false };
}

function requireText(value, field) {
  if (typeof value !== 'string' || !value.trim()) {
    throw Object.assign(new Error(`${field} is required`), { status: 400 });
  }
  return value;
}

const routes = [
  ['GET', /^\/health$/, async () => ({ ok: true })],
  ['GET', /^\/api\/state$/, async () => agent.summary(store.load())],
  ['POST', /^\/api\/goals$/, async (_m, body) => {
    requireText(body.title, 'title');
    const goal = await store.update((s) => agent.addGoal(s, body));
    store.log('goal.added', { goalId: goal.id, title: goal.title });
    return goal;
  }],
  ['POST', /^\/api\/projects$/, async (_m, body) => {
    requireText(body.title, 'title');
    const project = await store.update((s) => agent.addProject(s, body));
    store.log('project.added', { projectId: project.id, title: project.title });
    return project;
  }],
  ['POST', /^\/api\/projects\/([\w-]+)\/next-step$/, async (m) => {
    const step = await store.update((s) => agent.planNextStep(s, agent.findProject(s, m[1])));
    store.log('step.planned', { projectId: m[1], source: step.source });
    return step;
  }],
  ['POST', /^\/api\/projects\/([\w-]+)\/touch$/, async (m, body) => {
    const project = await store.update((s) => agent.touch(s, m[1], body.note || ''));
    store.log('project.touched', { projectId: m[1] });
    return project;
  }],
  ['POST', /^\/api\/sessions\/start$/, async (_m, body) => {
    requireText(body.projectId, 'projectId');
    const session = await store.update((s) => agent.startSession(s, body.projectId));
    store.log('session.started', { projectId: session.projectId, sessionId: session.id });
    return session;
  }],
  ['POST', /^\/api\/sessions\/finish$/, async (_m, body) => {
    const result = await store.update((s) => agent.finishSession(s, { note: body.note || '' }));
    store.log('session.finished', {
      projectId: result.project.id, minutes: result.session.minutes, returned: result.welcomeBack,
    });
    return result;
  }],
  ['POST', /^\/api\/checkin$/, async () => {
    const result = await store.update((s) => agent.dailyCheckin(s));
    store.log('checkin', { trigger: 'manual', projectId: result.project?.id || null });
    return result;
  }],
  ['POST', /^\/api\/inbox\/([\w-]+)\/read$/, async (m) => store.update((s) => {
    const msg = s.inbox.find((x) => x.id === m[1]);
    if (msg) msg.read = true;
    return { ok: true };
  })],
  ['GET', /^\/api\/events$/, async () => store.recentEvents(100)],
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  const auth = authorized(req, url);
  if (!auth.ok) return send(res, 401, { error: 'unauthorized' });
  const extra = auth.setCookie ? { 'Set-Cookie': auth.setCookie } : {};

  if (req.method === 'GET' && url.pathname === '/') return send(res, 200, indexHtml(), extra);

  for (const [method, pattern, handler] of routes) {
    const m = url.pathname.match(pattern);
    if (!m || req.method !== method) continue;
    try {
      const body = method === 'POST' ? await readBody(req) : {};
      return send(res, 200, await handler(m, body), extra);
    } catch (err) {
      return send(res, err.status || 500, { error: err.message });
    }
  }
  send(res, 404, { error: 'not found' });
});

server.listen(config.port, () => {
  console.log(`overthinking-agent listening on :${config.port}, data in ${config.dataDir}`);
});

// Sprites send SIGTERM before stopping a service.
process.on('SIGTERM', () => server.close(() => process.exit(0)));
