# JARVIS

J.A.R.V.I.S — Just A Rather Very Intelligent System. A calm, precise AI console built on the AJAX console UI.

## What is here

- `public/` — the AJAX console UI (orb, chat, panels, F1 page), rebranded for JARVIS.
- `server/` — a small Node 22 server with no npm dependencies.
- `Dockerfile` — runs the app on Render.

Everything from the old Python Jarvis app is gone. The UI is the only thing kept from AJAX. The new local QLoRA training loop lives in `training/` and runs only on your computer.

## Run locally

```bash
npm start
```

Open `http://127.0.0.1:10000` (or set `PORT`).

Run the server checks (tool database, health, self-model, and chat prompt with a fake model):

```bash
npm test
```

## The AI

`POST /api/chat` streams answers from the JARVIS core. It fixes the persona in code, so old browser prompts cannot turn Jarvis back into AJAX. It reads:

- the current UTC date and time,
- a live self-model of its own state (identity, tools, journal, memory count and learning status),
- facts saved in the console Memory panel,
- the last 24 turns of the conversation.

It supports text, images attached in the console, SSE streaming, and a plain JSON reply for connection tests.

JARVIS uses a direct, uncensored house style. It does not add moral lectures, safety disclaimers, or refusal boilerplate, and it stays in the calm, dry JARVIS character. The only hard limits are sexual content involving minors and credible or actionable real-world violence. The upstream model may still refuse some requests on its own.

### Live tools

JARVIS can fetch fresh facts before it answers. The host runs the tool, shows a short notice in the chat, and answers from the live result. Weather replies come straight from the data; the other tools pass the fresh result to the model as live context. Tools run only on the latest user message.

| Tool | Example | Source |
| --- | --- | --- |
| Weather | `/weather London`, "What's the weather in Tokyo?" | Open-Meteo |
| News | `/news AI`, "latest news on SpaceX" | Google News RSS (Bing RSS fallback) |
| Search | `/search quantum computing`, "search for ..." | Wikipedia + Google News |
| Read link | `/read https://example.com/article`, or paste a link with "summarize" | Public web pages (private IPs and unsafe redirects are blocked) |
| Calculator | `/calc (12 * 7) + 3`, "what is 15% of 240" | Safe in-house parser |
| Time | `/time Tokyo`, "what time is it in Cairo?" | Open-Meteo geocoding + IANA timezone |

If a live source fails, JARVIS says so plainly instead of inventing data. `GET /api/health` lists the active `tools` and `capabilities`.

### Tool handling database

JARVIS keeps its tool enabled state and tool-call history in its own SQLite file, `data/jarvis-tools.sqlite`, separate from the journal. Node 22 includes SQLite (`node:sqlite`), so there is no npm package to install.

The tool definitions and code stay in `server/tool-catalog.js` and `server/tools.js`. The database owns the live state:

- one registry row per tool: name, enabled flag and timestamps; catalog rows are added at startup, and your enabled/disabled choices survive restarts
- one compact record per call: time, tool, redacted arguments, ok/failed, error, result excerpt and length, notice, duration and redaction count
- full tool results stay in the journal; the tool database keeps only a short excerpt for stats and self-awareness

Every tool run in `/api/chat` first checks the registry. If a tool is switched off, JARVIS says so and does not call the live source. If the database is off or unavailable, the static catalog still works and the self-model reports the database as off or unavailable.

| Route | What it does |
| --- | --- |
| `GET /api/tools` | Tool registry, enabled state and call stats (public summary) |
| `GET /api/tools/runs?limit=20&offset=0&tool=calc` | Recent call records (local or bearer token) |
| `POST /api/tools/toggle` | Switch a tool on or off: `{ "name": "calc", "enabled": false }` (local or bearer token) |

```bash
curl http://127.0.0.1:10000/api/tools
curl "http://127.0.0.1:10000/api/tools/runs?limit=10&tool=calc"
curl -X POST http://127.0.0.1:10000/api/tools/toggle \
  -H 'content-type: application/json' -d '{"name":"calc","enabled":false}'
```

The tool database uses the same lock as the journal: localhost is open, and a hosted site needs `Authorization: Bearer $JARVIS_JOURNAL_TOKEN` for run history and toggles.

### Self-model (awareness of its own state)

At the start of each `/api/chat` request, JARVIS reads a live self-model and adds it to the system prompt. It knows:

- who it is: JARVIS, made by Apex Labs, answering as Jarvis on console version `1.0.0`, plus uptime and the deploy region when `RENDER_REGION` is set
- what it can do: its active capability list (`journal` and `tool-db` are left out when those systems are off or unavailable)
- its tool database: ready, off or unavailable; enabled and disabled tools; call, success and failure counts; most-used tools
- its journal: saved turns, good turns for training, tool runs and ratings
- its learning state: whether the local training script exists and whether a QLoRA adapter is promoted in `training/adapters/active/jarvis_adapter.json`
- how many host-saved memory facts are included in the current prompt

This is state awareness, not human consciousness or sentience. The prompt tells JARVIS to answer plainly about its limits and never to invent state. It can now answer questions such as "what tools do you have?", "are you learning?" and "what do you remember?" from live data. The server still does not load a promoted adapter, and the self-model says so.

`GET /api/self` returns the raw self-model as JSON. It contains no prompts, raw tool results or local file paths.

**Storage note:** `data/jarvis-tools.sqlite` holds stats and tool switches. On Render's free service the disk is temporary, so it resets on restart along with the journal. Set `JARVIS_TOOL_DB_PATH` to a persistent disk path if you need to keep it.

### Journal (step one of the learning loop)

Every chat turn and every live tool run can be saved to a local SQLite journal for later scoring and QLoRA training. The default file is `data/jarvis-journal.sqlite`. Node 22 includes SQLite (`node:sqlite`), so there is no npm package to install.

What is saved for each turn:

- user message, assistant answer, provider, status, duration, optional rating
- tool runs: tool name, arguments, result, ok/failed, duration
- redaction count; image bytes are never stored (only a `has_image` flag)

Secrets are removed **before** the row is written: API keys and tokens (Groq, OpenAI/Anthropic/OpenRouter, Google, xAI, Hugging Face, Render, GitHub, GitLab, Slack, Stripe, AWS, JWTs, Telegram bots), private key blocks (RSA, OpenSSH, PGP), Slack and Discord webhook URLs, `Authorization`/`Bearer`/`Basic` headers, `KEY=value` and `password: value` pairs, natural phrases such as `my password is ...`, URL passwords, and email addresses. Ordinary phrases such as `password is required` stay unchanged. The Settings ping probe is not journaled.

Journal routes are open from localhost only. On a hosted site, they need `Authorization: Bearer $JARVIS_JOURNAL_TOKEN`. Set the token in Render's Environment page.

| Route | What it does |
| --- | --- |
| `GET /api/journal/stats` | Counts (including good turns for export), redactions, oldest and newest entry |
| `GET /api/journal?limit=20&offset=0` | Newest entries with their tool runs |
| `GET /api/journal/export` | JSONL export of good turns for training (`?format=json` for JSON) |
| `POST /api/journal/rate` | Set a rating: `{ "id": 1, "rating": 1 }` (`1`, `-1`, or `0` to clear) |

```bash
curl http://127.0.0.1:10000/api/journal/stats
curl "http://127.0.0.1:10000/api/journal?limit=20"
curl -o jarvis-journal.jsonl http://127.0.0.1:10000/api/journal/export
curl -X POST http://127.0.0.1:10000/api/journal/rate \
  -H 'content-type: application/json' -d '{"id":1,"rating":1}'
```

Export lines contain `messages` (user + assistant), `provider`, `tool`, `rating`, and the redacted `tools` runs. Rows with status `error` or `partial` are left out of the export. Send the `x-jarvis-session` header or a `sessionId` field in the chat body to group entries. The journal covers `/api/chat` turns and their tool runs; `/api/report` and `/api/image` are not journaled yet.

**Storage note:** on Render's free service, the disk is temporary. The journal survives normal use, but it resets when the service restarts or redeploys. Export the JSONL before a deploy, or attach a persistent disk and point `JARVIS_JOURNAL_PATH` at it. On your own computer, `data/` persists.

Other live routes:

| Route | What it does |
| --- | --- |
| `GET /api/health` | Service and model status for the console |
| `GET /api/version` | Release feed for the update check |
| `GET /api/time` | Server time |
| `POST /api/image` | Image generation for the Image Studio |
| `POST /api/report` | Source-backed research report using live Wikipedia context |
| `POST /api/tts/play` | Tells the UI to use the browser voice (no server audio) |

### Self-developing brain (step two: local QLoRA)

`training/jarvis_brain.py` is a local Python script that reads an export from `GET /api/journal/export`, builds QLoRA training data, trains a candidate adapter, and promotes it only if it passes a small held-out test set. It never changes the active adapter when training or evaluation fails.

```bash
curl -o jarvis-journal.jsonl http://127.0.0.1:10000/api/journal/export
python training/jarvis_brain.py --export jarvis-journal.jsonl
```

The builder drops thumbs-down rows and duplicates, scrubs secrets again, adds the JARVIS persona and live tool context, and holds out a small prompt-grouped test set (one tool-grounded group is included when it fits). The gate compares the candidate with the base model on held-out loss, reply checks, and token F1 against the reference replies. A pass writes the adapter to `training/adapters/active` (with the old one kept in `active-previous`); a failure exits with code `2` and leaves the active adapter alone.

This step needs a CUDA GPU and the optional packages in `training/requirements.txt`; `--prepare-only` builds and splits the data without a model. See [`training/README.md`](training/README.md) for setup, flags for a 4 GB GPU, outputs, and rollback. The Node server does not use the promoted adapter yet. The self-model reads the active adapter manifest and reports it as promoted but not loaded.

## Configuration

No keys are needed to run JARVIS. The default model route is the hosted core (`https://helix-console.pages.dev/api`).

Optional environment variables:

| Name | Use |
| --- | --- |
| `JARVIS_UPSTREAM` | Base URL of the hosted JARVIS core (default above) |
| `JARVIS_PROVIDER=groq` + `GROQ_API_KEY` + `JARVIS_MODEL` | Use Groq directly |
| `JARVIS_PROVIDER=gemini` + `GEMINI_API_KEY` + `JARVIS_MODEL` | Use Gemini directly |
| `JARVIS_PROVIDER=openrouter` + `OPENROUTER_API_KEY` + `JARVIS_MODEL` | Use OpenRouter directly |
| `JARVIS_PROVIDER=openai` + `OPENAI_API_KEY` + `JARVIS_MODEL` | Use OpenAI directly |
| `JARVIS_MODEL_BASE` + `JARVIS_MODEL_KEY` + `JARVIS_MODEL` | Use any OpenAI-compatible endpoint |
| `JARVIS_JOURNAL=off` | Disable the SQLite journal |
| `JARVIS_DATA_DIR` | Folder for data files (default `./data`) |
| `JARVIS_JOURNAL_PATH` | Full path to the journal file (default `data/jarvis-journal.sqlite`) |
| `JARVIS_JOURNAL_TOKEN` | Bearer token for remote journal and tool-history access on a hosted site |
| `JARVIS_TOOL_DB=off` | Disable the tool handling database (static catalog still works) |
| `JARVIS_TOOL_DB_PATH` | Full path to the tool database file (default `data/jarvis-tools.sqlite`) |
| `JARVIS_TRAINING_DIR` | Folder with local training files for the self-model (default `./training`) |

Never commit real keys. If a provider call fails, JARVIS falls back to the hosted core.

## Deploy

Render service: `jarvis` → `https://jarvis-o2lv.onrender.com`. Push to `main`; Render deploys the Dockerfile automatically.
