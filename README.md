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
| `JARVIS_MODEL_BASE` + `JARVIS_MODEL_KEY` + `JARVIS_MODEL` | Use any OpenAI-compatible endpoint |

Never commit real keys. If a provider call fails, JARVIS falls back to the hosted core.

## Deploy

Render service: `jarvis` → `https://jarvis-o2lv.onrender.com`. Push to `main`; Render deploys the Dockerfile automatically.
