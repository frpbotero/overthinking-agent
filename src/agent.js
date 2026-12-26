// Continuity engine. Pure-ish functions over the state object, so the same
// logic serves the web UI, the scheduled check-in and the tests.
//
// The loop the demo shows:
//   project untouched for N days -> agent notices on its daily wake
//   -> proposes one step of <= 15 minutes -> you do it in a focus session
//   -> agent records the return (no guilt) -> plans the next small step.
import { config } from './config.js';
import { newId } from './store.js';
import * as llm from './llm.js';

const DAY = 24 * 60 * 60 * 1000;

export function daysSince(iso, now = new Date()) {
  if (!iso) return Infinity;
  return Math.floor((now - new Date(iso)) / DAY);
}

// fresh: touched recently. cooling: getting quiet. drifting: past the threshold.
export function driftLevel(project, now = new Date(), abandonDays = config.abandonDays) {
  const d = daysSince(project.lastTouchedAt, now);
  if (d >= abandonDays) return 'drifting';
  if (d >= Math.max(1, Math.floor(abandonDays / 2))) return 'cooling';
  return 'fresh';
}

export function addGoal(state, { title, why = '' }, now = new Date()) {
  const goal = { id: newId('goal'), title: title.trim(), why: why.trim(), createdAt: now.toISOString() };
  state.goals.push(goal);
  return goal;
}

export function addProject(state, { title, goalId = null, note = '' }, now = new Date()) {
  const project = {
    id: newId('proj'),
    title: title.trim(),
    goalId,
    status: 'active',
    createdAt: now.toISOString(),
    lastTouchedAt: now.toISOString(),
    lastNote: note.trim(),
    nextStep: null,
    streakDays: 0,
    lastSessionDay: null,
    returns: 0,
  };
  state.projects.push(project);
  return project;
}

export function findProject(state, id) {
  const p = state.projects.find((x) => x.id === id);
  if (!p) throw Object.assign(new Error(`project ${id} not found`), { status: 404 });
  return p;
}

// Active projects that drifted, oldest touch first.
export function driftingProjects(state, now = new Date()) {
  return state.projects
    .filter((p) => p.status === 'active' && driftLevel(p, now) === 'drifting')
    .sort((a, b) => new Date(a.lastTouchedAt) - new Date(b.lastTouchedAt));
}

function fallbackStep(project) {
  const minutes = Math.min(10, config.maxStepMinutes);
  const text = project.lastNote
    ? `Reopen "${project.title}", reread your last note ("${project.lastNote.slice(0, 80)}") and write down the very next action in one line.`
    : `Open "${project.title}" and write three lines: where it stands, what is blocking it, and the smallest next action.`;
  return { text, minutes, why: 'A tiny re-entry step is enough to pick the thread back up.', source: 'fallback' };
}

// Asks the model, through the connector, for one small concrete step.
export async function proposeNextStep(state, project, { now = new Date(), complete = llm.complete } = {}) {
  const goal = state.goals.find((g) => g.id === project.goalId);
  const recent = state.sessions
    .filter((s) => s.projectId === project.id)
    .slice(-3)
    .map((s) => `- ${s.endedAt?.slice(0, 10)}: ${s.minutes} min, note: ${s.note || '(none)'}`)
    .join('\n');
  const prompt = [
    `Project: ${project.title}`,
    goal ? `Goal it serves: ${goal.title}${goal.why ? ` (why: ${goal.why})` : ''}` : null,
    `Days since last touched: ${daysSince(project.lastTouchedAt, now)}`,
    `Last note: ${project.lastNote || '(none)'}`,
    project.nextStep ? `Previously suggested step: ${project.nextStep.text}` : null,
    recent ? `Recent sessions:\n${recent}` : null,
  ]
    .filter(Boolean)
    .join('\n');

  const reply = await complete([
    {
      role: 'system',
      content:
        `You are a calm continuity coach. The person drifted away from their own project. ` +
        `Propose exactly ONE next step that takes at most ${config.maxStepMinutes} minutes, is concrete, ` +
        `starts from where they left off, and carries no guilt or lecture. Answer in ${config.language}. ` +
        `Reply only with JSON: {"text": string, "minutes": number, "why": string}.`,
    },
    { role: 'user', content: prompt },
  ]);
  const parsed = llm.parseJson(reply);
  if (!parsed?.text) return fallbackStep(project);
  return {
    text: String(parsed.text).slice(0, 400),
    minutes: Math.min(Math.max(1, Number(parsed.minutes) || 10), config.maxStepMinutes),
    why: String(parsed.why || '').slice(0, 300),
    source: 'llm',
  };
}

export async function planNextStep(state, project, opts = {}) {
  const step = await proposeNextStep(state, project, opts);
  project.nextStep = { ...step, createdAt: (opts.now || new Date()).toISOString() };
  return project.nextStep;
}

export function startSession(state, projectId, now = new Date()) {
  const project = findProject(state, projectId);
  if (state.openSession) throw Object.assign(new Error('a focus session is already open'), { status: 409 });
  state.openSession = {
    id: newId('sess'),
    projectId: project.id,
    startedAt: now.toISOString(),
    step: project.nextStep?.text || null,
    plannedMinutes: project.nextStep?.minutes || config.maxStepMinutes,
    wasDrifting: driftLevel(project, now) === 'drifting',
  };
  return state.openSession;
}

function dayKey(date) {
  return date.toLocaleDateString('en-CA', { timeZone: config.timezone });
}

// Closes the open session and records the return. Plans the next step after.
export async function finishSession(state, { note = '' } = {}, opts = {}) {
  const now = opts.now || new Date();
  const open = state.openSession;
  if (!open) throw Object.assign(new Error('no open focus session'), { status: 409 });
  const project = findProject(state, open.projectId);
  const minutes = Math.max(1, Math.round((now - new Date(open.startedAt)) / 60000));
  const session = { ...open, endedAt: now.toISOString(), minutes, note: note.trim() };
  state.sessions.push(session);
  state.openSession = null;

  const today = dayKey(now);
  const yesterday = dayKey(new Date(now - DAY));
  if (project.lastSessionDay !== today) {
    project.streakDays = project.lastSessionDay === yesterday ? project.streakDays + 1 : 1;
    project.lastSessionDay = today;
  }
  if (open.wasDrifting) project.returns += 1;
  project.lastTouchedAt = now.toISOString();
  if (session.note) project.lastNote = session.note;

  const next = await planNextStep(state, project, opts);
  return { session, project, next, welcomeBack: open.wasDrifting };
}

// Marks a project as touched without a session ("I worked on it elsewhere").
export function touch(state, projectId, note = '', now = new Date()) {
  const project = findProject(state, projectId);
  project.lastTouchedAt = now.toISOString();
  if (note.trim()) project.lastNote = note.trim();
  return project;
}

// The scheduled run: wake, look at every project, leave one nudge in the inbox.
// One nudge, not a list: the point is a single thread to pull, not a backlog.
export async function dailyCheckin(state, opts = {}) {
  const now = opts.now || new Date();
  state.meta.lastCheckinAt = now.toISOString();
  const drifting = driftingProjects(state, now);
  if (drifting.length === 0) {
    const entry = { id: newId('msg'), at: now.toISOString(), kind: 'checkin', projectId: null, read: false,
      text: 'Nothing has drifted. Keep going at your own pace.' };
    state.inbox.push(entry);
    return { entry, project: null };
  }
  const project = drifting[0];
  const step = await planNextStep(state, project, opts);
  const days = daysSince(project.lastTouchedAt, now);
  const entry = {
    id: newId('msg'),
    at: now.toISOString(),
    kind: 'nudge',
    projectId: project.id,
    read: false,
    text: `"${project.title}" has been quiet for ${days} days. That's fine. One ${step.minutes}-minute step to pick the thread back up: ${step.text}`,
  };
  state.inbox.push(entry);
  state.inbox = state.inbox.slice(-100);
  return { entry, project };
}

export function summary(state, now = new Date()) {
  return {
    goals: state.goals,
    projects: state.projects.map((p) => ({
      ...p,
      daysSince: daysSince(p.lastTouchedAt, now),
      drift: driftLevel(p, now),
    })),
    openSession: state.openSession,
    inbox: state.inbox.slice(-20).reverse(),
    meta: state.meta,
  };
}
