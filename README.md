# JARVIS

J.A.R.V.I.S — Just A Rather Very Intelligent System. A calm, precise AI console built on the AJAX console UI.

## What is here

- `public/` — the AJAX console UI (orb, chat, panels, F1 page), rebranded for JARVIS.
- `server/` — a small Node 22 server with no npm dependencies.
- `Dockerfile` — runs the app on Render.

Everything from the old Python Jarvis app is gone. The UI is the only thing kept from AJAX.

## Run locally

```bash
npm start
```

Open `http://127.0.0.1:10000` (or set `PORT`).

## The AI

`POST /api/chat` streams answers from the JARVIS core. It fixes the persona in code, so old browser prompts cannot turn Jarvis back into AJAX. It reads:

- the current UTC date and time,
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
| `GET /api/journal/stats` | Counts, redactions, oldest and newest entry |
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
| `JARVIS_JOURNAL_TOKEN` | Bearer token for remote journal access on a hosted site |

Never commit real keys. If a provider call fails, JARVIS falls back to the hosted core.

## Deploy

Render service: `jarvis` → `https://jarvis-o2lv.onrender.com`. Push to `main`; Render deploys the Dockerfile automatically.
