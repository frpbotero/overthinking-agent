# Overthinking Agent

A personal continuity agent that lives on a [Fly.io Sprite](https://fly.io/sprites/). It remembers your goals and projects, notices when you drift away from one, and walks you back with **one small, concrete, guilt-free next step**.

It is not a to-do list. It is a daily presence that keeps the thread.

Built for [Fly.io Hack-mas 2026](https://fly.io/hackmas/) (Dec 26, 2026 to Jan 1, 2027). Conceptual inspiration: the author's earlier "Overthinking" project; all code in this repository was written during the Hack-mas window.

> Demo: _GIF / video goes here (Dec 31)._

## The problem

People who juggle studies, a job and side projects rarely fail for lack of a plan. They lose the thread: a project goes quiet for a few days, coming back feels heavy, and the gap grows. Reminders and task lists add guilt, not momentum.

## What the agent does

1. **Remembers.** Goals, projects, last notes, focus sessions and streaks live on the Sprite's durable disk.
2. **Notices.** Every morning a Sprite automation wakes the sleeping Sprite and runs a check-in. Projects untouched for `ABANDON_DAYS` (default 3) are marked as drifting.
3. **Proposes one step.** For the oldest drifting project, the agent asks a language model, through a Sprites connector, for a single step of at most 15 minutes that starts from where you left off.
4. **Runs a short focus session.** You start it, do the step, and leave a one-line note.
5. **Welcomes you back.** The return is counted, not judged, and the next small step is planned from your note.

## Architecture

```
            daily cron (Sprite automation, America/Manaus)
                         │ wakes Sprite, runs src/checkin.js, sleeps again
                         ▼
┌──────────────────────── Fly.io Sprite "overthink" ───────────────────────┐
│                                                                          │
│  src/server.js  (Sprite service on :8080, restarts on cold wake)         │
│    ├─ public/index.html   web UI: inbox, projects, focus session         │
│    └─ JSON API            /api/state, /api/projects, /api/sessions/...   │
│                                                                          │
│  src/agent.js   continuity engine: drift, next step, sessions, returns   │
│  src/store.js   durable disk: $DATA_DIR/state.json + events.jsonl        │
│  src/llm.js     calls the model via http://sprite.internal/v1/gateway    │
│                                                                          │
└───────────────────────────────┬──────────────────────────────────────────┘
                                │ no API key inside the VM
                                ▼
                 Sprites connector gateway (OpenRouter connector)
                                │ gateway attaches the stored credential
                                ▼
                              OpenRouter → language model
```

- **Runtime:** Node.js (preinstalled on Sprites), zero npm dependencies.
- **State:** `state.json` (current picture, written atomically) and `events.jsonl` (append-only history: boots, check-ins, sessions). Both sit on the durable root disk, which survives sleep, warm stops and cold stops.
- **Proof of memory:** every cold boot increments `meta.wakeCount`; the UI shows it next to the last check-in, so the demo can show the Sprite waking with its memory intact.
- **Connector:** the language model is reached only through the Sprites gateway. The key is stored by Fly.io in the connector, never in the Sprite, its environment or this repo. If the connector is unreachable, the agent falls back to a deterministic step, so it never breaks.

## Repository layout

```
src/config.js      environment settings
src/store.js       disk state (atomic writes + event log)
src/agent.js       continuity engine
src/llm.js         Sprites gateway client (connector discovery + chat call)
src/server.js      HTTP service + API
src/checkin.js     entry point for the scheduled automation
src/doctor.js      checks the connector from inside the Sprite
public/index.html  minimal web UI
scripts/setup-sprite.sh  registers the service inside the Sprite
test/              node:test suite
```

## Run locally

```sh
npm test
npm start            # http://localhost:8080, data in ./data
npm run checkin      # run one check-in by hand
```

Without a Sprite the connector is unreachable, so steps come from the fallback.

## Run it on a Sprite

Requires a Fly.io account and `flyctl` v0.5.34 or later.

```sh
# 1. On your machine
curl -L https://fly.io/install.sh | sh
fly auth login
fly sprites create --skip-console overthink

# 2. In the Fly.io dashboard: Connectors > Add connection > OpenRouter,
#    and grant Sprite access to "overthink".

# 3. Inside the Sprite
fly sprites console -s overthink
git clone https://github.com/frpbotero/overthinking-agent && cd overthinking-agent
npm run doctor                 # shows the connector and sends one test prompt
sh scripts/setup-sprite.sh     # registers the web service on :8080

# 4. Back on your machine: the daily check-in, 9:00 Manaus time
fly sprites automations create overthink daily-checkin \
  --cron '0 9 * * *' --timezone America/Manaus \
  --exec --after sleep_if_woken --timeout 5m \
  -- /bin/sh -c 'cd /home/sprite/overthinking-agent && DATA_DIR=/home/sprite/overthink-data node src/checkin.js'
fly sprites automations run overthink daily-checkin   # try it once now
```

Add `-o <org>` to the `fly sprites` commands if you have more than one organization. If `npm run doctor` shows a different request path in the connector's usage line, set `LLM_CHAT_PATH` accordingly. The Sprite URL is private by default; if you make it public, set `ACCESS_TOKEN` and open the URL once with `?key=<token>`.

## Configuration

| Variable | Default | Meaning |
| --- | --- | --- |
| `DATA_DIR` | `./data` | Where state lives (use the durable disk on a Sprite) |
| `ABANDON_DAYS` | `3` | Days without a touch before a project is drifting |
| `MAX_STEP_MINUTES` | `15` | Upper bound for a suggested step |
| `AGENT_TIMEZONE` | `America/Manaus` | Day boundaries for streaks |
| `AGENT_LANGUAGE` | `English` | Language the model answers in |
| `LLM_PROVIDER` | `openrouter` | Connector to discover in the gateway list |
| `LLM_GATEWAY_BASE_URL` | discovered | Skip discovery and use this gateway base |
| `LLM_CHAT_PATH` | `/api/v1/chat/completions` | Path appended to the gateway base |
| `LLM_MODEL` | `openrouter/auto` | Any OpenRouter model id |
| `ACCESS_TOKEN` | empty | Shared secret for the web UI when the URL is public |

## Roadmap for the week

- Dec 26: Sprite up, skeleton, connector working.
- Dec 27–28: goals and projects memory, daily check-in, drift detection.
- Dec 29–30: next step, focus session, guilt-free return, interface.
- Dec 31: polish, README, demo recording.
- Jan 1: post the demo tagging @flydotio and submit.

## License

MIT
