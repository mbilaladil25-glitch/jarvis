# JARVIS

J.A.R.V.I.S — Just A Rather Very Intelligent System. A calm, precise AI console built on the AJAX console UI.

## What is here

- `public/` — the AJAX console UI (orb, chat, panels, F1 page), rebranded for JARVIS.
- `server/` — a small Node 22 server. Its only npm dependency is the prebuilt Windows PC control library; the hosted server does not use it.
- `Dockerfile` — runs the app on Render.

Everything from the old Python Jarvis app is gone. The UI is the only thing kept from AJAX. The new local QLoRA training loop lives in `training/` and runs only on your computer.

## Run locally

```bash
npm start
```

Open `http://localhost:5000` (or set `PORT`).

Run the server checks (tool database, health, self-model, chat prompt with a fake model, and local PC control):

```bash
npm test
```

On Windows, set `JARVIS_PC_LIVE=1` to also test the clipboard round-trip, a temporary Calculator window minimize, restore and close, and window-targeted ASCII, Unicode and long typing plus keys in a temporary Notepad window. The live tests skip if Calculator or Notepad is already open, or if the clipboard holds non-text data.

## The AI

`POST /api/chat` streams answers from the JARVIS core. It fixes the persona in code, so old browser prompts cannot turn Jarvis back into AJAX. It reads:

- the current UTC date and time (and the host's local time from the `x-jarvis-timezone` header or `timezone` body field),
- a live self-model of its own state (identity, tools, journal, memory and personal-store counts, learning status),
- facts saved in the console Memory panel and in the server-side memory store,
- the last 24 turns of the conversation.

It supports text, images attached in the console, SSE streaming, and a plain JSON reply for connection tests.

The persona is locked to `JARVIS_PROMPT` in `server/persona.js`. Client `system` fields, system-role messages, saved browser prompts and persona editors are ignored, so the hosted prompt cannot be overridden from the browser. The only per-user choice is the honorific: send `"honorific": "sir"` or `"honorific": "ma'am"` (any other value defaults to `"sir"`). In the console, open **Settings → Persona & address** and slide between **Male (Sir)** and **Female (Ma'am)**; the choice is saved in this browser and sent with each chat turn. Server-side prompt text, tool replies and local quick replies use the chosen title.

**Developer mode**, **Deep Code mode** and **multi-agent** do not replace the locked prompt from the browser. The server builds the full operational overlays in `server/persona.js` (the Developer Mode and Deep Code Mode prompts, Architect/Engineer/Reviewer stages, specialist profile, developer profile and MCP tool protocol) and appends them after the locked prompt when the client sends explicit allowlisted flags (`developerMode`, `codeMode`), an explicit code stage (`architect`, `engineer` or `reviewer`), or structured multi-agent context (`agent` with name/role/instructions, and `tools` metadata). The bundled console passes these flags from its live settings, strips `system`, and sends no client-owned prompt text for the pipeline or agents. Unrecognized flags, invalid stage names and client `system` text are ignored. Agent instructions are capped at 24,000 characters, tools at 28 (48 in developer mode) and 12,000 total characters, and fixed overlays follow the chosen honorific. The locked prompt takes precedence over specialist data.

Multi-agent tool transport uses `/api/mcp`, which this server marks local-only and answers with `501`. Hosted agents therefore answer from their specialist prompt without MCP tools; the console shows the MCP server warning and continues.

### Live tools

JARVIS can fetch fresh facts and use its host tools before it answers. Slash commands and a few clear phrases take a fast path; the host runs the tool, shows a short notice in the chat, and answers from the result. Weather replies come straight from the data; the other tools pass the fresh result to the model as live context. Tools run only on the latest user message.

| Tool | Example | Source |
| --- | --- | --- |
| Weather | `/weather London`, "What's the weather in Tokyo?" | Open-Meteo |
| News | `/news AI`, "latest news on SpaceX" | Google News RSS (Bing RSS fallback) |
| Search | `/search quantum computing`, "search for ..." | Wikipedia + Google News |
| Read link | `/read https://example.com/article`, or paste a link with "summarize" | Public web pages (private IPs and unsafe redirects are blocked) |
| Calculator | `/calc (12 * 7) + 3`, "what is 15% of 240" | Safe in-house parser |
| Time | `/time Tokyo`, "what time is it in Cairo?" | Open-Meteo geocoding + IANA timezone |
| Notes | `/note Buy milk`, `/notes`, "add a note: call the lab" | Server-side notes store |
| Reminders | `/reminders`, "remind me to call the lab in 20 minutes" | Server-side reminder store |
| Memory | `/remember I prefer tea`, `/memory`, "remember that I prefer tea" | Long-term memory store |

If a live source fails, JARVIS says so plainly instead of inventing data. `GET /api/health` lists the active `tools` and `capabilities`.

**Model-driven tool loop.** For ordinary requests, JARVIS lists the tools above in the system prompt (plus the `pc` tool on Windows) and lets the model call one with a single fenced JSON block, `{"tool":"notes","arguments":{"action":"list"}}`. The host runs the call, records it, shows a notice, and sends the result back. A reply allows up to four rounds and six calls; the final round has no tools, so the model must answer in prose. Personal tools are left out of the prompt when the personal store is locked or off.

**Safety gate.** High-risk actions pause and ask for a clear `yes` first: deleting notes or reminders, removing or clearing memory, and the PC `run`, `terminal`, `power`, `close` and window-close actions. The model's reply becomes `Confirm: I will ... Say "yes" to proceed, sir, or "no" to cancel.` The pending action is kept per chat session (`x-jarvis-session` header or `sessionId` body field) for 120 seconds, works once, and is dropped by `no` or `cancel`. A small denylist also blocks catastrophic shell commands such as `format`, `diskpart` or recursive deletion of a drive root.

### Personal store (notes, reminders, memory)

`data/jarvis-personal.sqlite` holds notes, timed reminders and long-term memory facts. The chat tools and the console Notes, Reminders and Memory panels share the same routes. Text is scrubbed with the same secret redactor as the journal before it is saved. Local requests are open; remote requests need `Authorization: Bearer $JARVIS_JOURNAL_TOKEN` (the same lock as the journal), and cross-origin changes are rejected.

| Route | What it does |
| --- | --- |
| `GET /api/notes`, `POST /api/notes/add` | List notes; add `{ "text": "..." }` |
| `POST /api/notes/delete` | Delete one note: `{ "id": "..." }` or `{ "query": "..." }` |
| `GET /api/reminders`, `POST /api/reminders/add` | List reminders; add `{ "text": "...", "at": "in 20 minutes" }`. `at` takes epoch ms, ISO date-time, "in N minutes/hours/days", "tomorrow at 07:30" or "at 18:00". Send `x-jarvis-timezone` or `timezone` for local times |
| `POST /api/reminders/done`, `POST /api/reminders/delete` | Mark one done or delete it: `{ "id": "..." }` |
| `POST /api/reminders/due` | Return reminders that are due and not yet announced (used by the console poller; GET is rejected) |
| `GET /api/memory/list`, `POST /api/memory` | List saved facts; `POST /api/memory` with `{}` returns the plain array the Memory panel expects |
| `POST /api/memory/add`, `POST /api/memory/remove`, `POST /api/memory/clear` | Save `{ "fact": "..." }`, forget `{ "text": "..." }`, or clear all facts |

When a reminder comes due, the next chat turn mentions it briefly and marks it done. The open console page checks `POST /api/reminders/due` every 20 seconds and shows a browser notification, a toast and (when hands-free is on) a spoken line, then marks it done.

### Hands-free voice

`public/hands-free.js` adds a **Voice off / Voice on** button on every page. Turn it on, allow the microphone, then say **"Jarvis"** and your command. The browser speech recognizer (`SpeechRecognition` / `webkitSpeechRecognition`) listens continuously, ignores audio while JARVIS is speaking, and types the command into the chat box. Commands go through the same server chat and tool loop as typed text. If the console's own Spoken replies voice does not start, the hands-free script speaks the settled reply itself. Browsers without speech recognition keep the button off.

Push-to-talk speech-to-text now runs on the local computer through `training/voice_transcribe.py` (faster-whisper, model `base.en` by default). The browser posts 16 kHz mono samples to `POST /api/voice/transcribe` as `{ "samples": [...], "fast": true }` and gets `{ "ok": true, "text": "..." }`. The server starts the sidecar on the first request and waits for it; `GET /api/voice/status` reports whether local transcription is available. Voice is reported as available only when Python can import `faster_whisper`; the server caches that check and refreshes it in the background. Hosted servers report voice transcription as unavailable and keep browser voice.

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
curl http://localhost:5000/api/tools
curl "http://localhost:5000/api/tools/runs?limit=10&tool=calc"
curl -X POST http://localhost:5000/api/tools/toggle \
  -H 'content-type: application/json' -d '{"name":"calc","enabled":false}'
```

The tool database uses the same lock as the journal: localhost is open, and a hosted site needs `Authorization: Bearer $JARVIS_JOURNAL_TOKEN` for run history and toggles.

### Self-model (awareness of its own state)

At the start of each `/api/chat` request, JARVIS reads a live self-model and adds it to the system prompt. It knows:

- who it is: JARVIS, made by Apex Labs, answering as Jarvis on console version `1.0.0`, plus uptime and the deploy region when `RENDER_REGION` is set
- what it can do: its active capability list (`journal` and `tool-db` are left out when those systems are off or unavailable)
- its tool database: ready, off or unavailable; enabled and disabled tools; call, success and failure counts; most-used tools
- its journal: saved turns, good turns for training, tool runs and ratings
- its learning state: whether the local training script exists, whether a QLoRA adapter is promoted in `training/adapters/active/jarvis_adapter.json`, and whether this server has loaded it
- how many host-saved memory facts are included in the current prompt
- its personal store: notes, open reminders, saved memory facts, reminders due now, and whether the store is locked for this session

This is state awareness, not human consciousness or sentience. The prompt tells JARVIS to answer plainly about its limits and never to invent state. It can answer questions such as "what tools do you have?", "are you learning?" and "what do you remember?" from live data. When the adapter weights are present, the server loads the promoted adapter in a local sidecar (see below); the self-model reports whether the adapter is loaded or only promoted.

`GET /api/self` returns the raw self-model as JSON. It contains no prompts, raw tool results or local file paths.

**Storage note:** `data/jarvis-tools.sqlite` holds stats and tool switches. On Render's free service the disk is temporary, so it resets on restart along with the journal. Set `JARVIS_TOOL_DB_PATH` to a persistent disk path if you need to keep it.

### PC control API (local Windows only)

JARVIS can control its own Windows PC through a local, token-protected API. The existing **PC Control** panel and chat commands work with it when the console runs on that PC. Native input and screen work uses the prebuilt [`@nut-tree-fork/nut-js`](https://www.npmjs.com/package/@nut-tree-fork/nut-js) library (mouse, keyboard, screenshots, window focus, list, move and resize). Windows built-ins handle the clipboard, apps, window and app closing, shell commands and power actions. No compiler is needed; the library ships prebuilt binaries.

Setup on the Windows PC:

1. Run `npm install` once, then `npm start`.
2. Open `http://localhost:5000` (or your `PORT`) in Brave.
3. Open **PC Control**. On that same computer the panel connects to its PC controls by itself. If it does not, click **Connect** and paste the local link `http://localhost:5000/api` and the token. The token is `JARVIS_PC_TOKEN` if you set it (minimum 16 characters). If it is unset, JARVIS creates a random token on first use in `data/jarvis-pc-token.txt`.
4. After that the panel tabs and chat commands (`pc status`, `type ...`, `type into Notepad: hello`, `type hello into Notepad`, `open notepad`, `click 400 300`, `browser go to ...`) use the PC. In the panel, pick a **Target window** to type, press keys, click, scroll and send shortcuts into another app; JARVIS focuses that window first, so clicking the panel does not steal your text. In chat, `open app <name>` always launches a PC app; plain `open <name>` opens a JARVIS panel when the name matches one (for example `open settings` or `open browser`).

Use the same host name in the page and the link (`localhost` with `localhost`, or `127.0.0.1` with `127.0.0.1`) so the browser treats the call as same-origin. Set `JARVIS_PC_CONTROL=off` to disable PC control.

Security rules:

- Only Windows supports PC control. On Linux, Render, or when the prebuilt library is not installed, the API reports unavailable and does nothing.
- Requests must arrive on the loopback interface (`127.0.0.1` or `::1`) with a loopback `Host` header. Proxy headers (`X-Forwarded-For`, `Forwarded`, `Via`, Cloudflare headers) are rejected, so a reverse proxy cannot expose it.
- Every action needs the token (`X-Arck-Token` for the existing panel, or `X-Jarvis-Token` / `Authorization: Bearer` for scripts). `/api/pc/pair` only answers a local loopback request and is never available through a proxy.
- Cross-origin browser requests are rejected. Remote tunnels are disabled (`POST /api/pc/tunnel` returns 403). The hosted Render console has no PC control.

Custom API quick reference (`http://localhost:5000/api/pc`):

All actions are `POST /api/pc` with JSON `{ "action": "...", ... }` and the token header. `GET /api/pc` returns status. `GET /api/pc/pair` returns the local link and token to the PC itself only.

| Action | Body fields | What it does |
| --- | --- | --- |
| `status` | — | Active window, window count, screen size, host name, actions |
| `window` | `windowAction`: `list`, `focus`, `minimize`, `maximize`, `restore`, `close`, `move`, `resize`; `title` or `hwnd`; `x`, `y`, `width`, `height` for move/resize | List or control windows. `close` fails with 409 if a save or confirmation dialog blocks the close |
| `apps` | — | Start Menu apps (`name`, `appId`) |
| `app` | `name` (e.g. `brave`, `notepad`, `terminal`, `vscode`), optional `args` | Open an app |
| `close` | `name` (process or window title), optional `force: true` | Close all matching app windows gracefully and check that they closed. If a save or confirmation dialog blocks it, the call returns an error; `force: true` kills the app's processes, but never shared Windows host processes |
| `type` | `text`, optional `submit: true`, `clear: true`, `title`, `hwnd` or `window` | Type into the focused window, or focus the named window first. `clear: true` replaces the current field text (Ctrl+A, Backspace). Text is pasted through the clipboard so every character arrives exactly, including Unicode and long text, then the old clipboard text is restored. If the clipboard holds binary data such as an image or files, JARVIS leaves it alone and types the keys instead |
| `keys` | `keys` (e.g. `ctrl+l`, `alt+tab`, `ctrl+c,ctrl+v`, `win+up`), optional `title`, `hwnd` or `window` | Press keys or hotkeys, in the focused window or the named window |
| `mouse` | `mouseAction`: `position`, `move`, `click`, `left_click`, `right_click`, `middle_click`, `double_click`, `down`, `up`, `scroll`, `drag`; `x`, `y`, optional `button`, `direction`, `amount`, `x2`, `y2`, `title`, `hwnd` or `window` | Mouse control. With `title`/`hwnd`/`window`, JARVIS focuses that window first, `x`/`y` (and drag `x2`/`y2`) are measured from the window's top-left corner, and missing `x`/`y` use the centre of the window |
| `browser` | `browserAction`: `navigate` (with `target`), `new_tab`, `close_tab`, `reopen_tab`, `reload`, `hard_reload`, `back`, `forward`, `find`, `new_window`, `incognito`, `downloads`, `history`, `zoom_in`, `zoom_out`, `zoom_reset`, `scroll_down`, `scroll_up`, `fullscreen`; optional `browser`: `default`, `brave`, `chrome`, `edge`, `firefox` | Control the open browser window; opens Brave first if no browser window is open |
| `url` | `url`, optional `browser` | Open a link in the default browser or a named browser |
| `research` | `researchAction`: `open` (`url`), `search` (`query`), `read`, `close` | Read pages or search the web in the research tab |
| `clipboard` | `clipboardAction`: `get`, `set` (`text`), `clear` | Read or write clipboard text |
| `screenshot` | optional `format`: `png` (default) or `jpeg` | Screenshot of the main display; `GET /api/pc/screenshot?format=png` returns image bytes, add `?json=1` or use the action for base64 JSON |
| `run` | `command`, optional `cwd`, `timeoutMs` | Run a shell command in PowerShell and return stdout/stderr/exit code |
| `terminal` | optional `command`, `cwd` | Open Windows Terminal (or PowerShell) with a command |
| `power` | `powerAction`: `lock`, `sleep`, `hibernate`, `restart`, `shutdown`, `signout`; `confirm: true` is required for restart, shutdown and signout | Power actions |

```bash
TOKEN=$(cat data/jarvis-pc-token.txt)
curl http://localhost:5000/api/pc -H "Authorization: Bearer $TOKEN"
curl -X POST http://localhost:5000/api/pc -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"action":"window","windowAction":"list"}'
curl -X POST http://localhost:5000/api/pc -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"action":"browser","browserAction":"navigate","target":"https://example.com"}'
curl -X POST http://localhost:5000/api/pc -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"action":"mouse","mouseAction":"click","x":400,"y":300}'
curl -o shot.png http://localhost:5000/api/pc/screenshot -H "Authorization: Bearer $TOKEN"
```

Chat and voice commands for the PC:

- `type <text>` or `type <text> and press enter` types into the focused window.
- `type into <window>: <text>`, `type "<text>" into <window>` or `type <text> into <window>` focuses that window, then types (add `and press enter` at the end to submit). If the named window does not exist, the plain `type <text> into <window>` form types the whole sentence into the focused window instead.
- `press <keys>` and `press <keys> in <window>` send a shortcut or key.
- `click`, `click <x> <y>`, `click in <window>`, `click in <window> at <x> <y>`, `double click`, `right click`, `scroll up`, `scroll down` drive the mouse. With no window and no coordinates, `click` and `scroll` act at the current mouse position.
- `open app <app>` always launches a PC app; `open <app>` also launches PC apps but keeps JARVIS panels for panel names such as `settings` or `browser`. `close app <name>` closes an app.
- `focus <window>`, `maximize <window>`, `minimize <window>` and `restore <window>` manage windows.
- `browser go to <url>`, `lock pc`, `sleep pc` and `pc status` cover browsing, power and status.

The API controls this PC only. The hosted Render URL cannot reach your computer.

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
curl http://localhost:5000/api/journal/stats
curl "http://localhost:5000/api/journal?limit=20"
curl -o jarvis-journal.jsonl http://localhost:5000/api/journal/export
curl -X POST http://localhost:5000/api/journal/rate \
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
curl -o jarvis-journal.jsonl http://localhost:5000/api/journal/export
python training/jarvis_brain.py --export jarvis-journal.jsonl
```

The builder drops thumbs-down rows and duplicates, scrubs secrets again, adds the JARVIS persona and live tool context, and holds out a small prompt-grouped test set (one tool-grounded group is included when it fits). The gate compares the candidate with the base model on held-out loss, reply checks, and token F1 against the reference replies. A pass writes the adapter to `training/adapters/active` (with the old one kept in `active-previous`); a failure exits with code `2` and leaves the active adapter alone.

This step needs a CUDA GPU and the optional packages in `training/requirements.txt`; `--prepare-only` builds and splits the data without a model. See [`training/README.md`](training/README.md) for setup, flags for a 4 GB GPU, outputs, and rollback.

### Loading the promoted adapter

`training/jarvis_serve.py` is a small OpenAI-compatible server that loads the base model with the active QLoRA adapter. When `training/adapters/active/` holds the adapter weights, `server/local-adapter.js` starts the sidecar on a free loopback port (Python from `JARVIS_PYTHON` or `training/.venv`) and adds `local-adapter` as the first route in the provider chain. If it is still loading, fails, or is not installed, chat falls back to the normal providers. Hosted servers skip it. Set `JARVIS_LOCAL_ADAPTER=off` to disable loading, or `JARVIS_ADAPTER_URL=http://127.0.0.1:8010` to use an adapter server you started yourself. `GET /api/self` shows `learning.adapterLoadedByServer` and `learning.localAdapter`.

The sidecar needs `torch`, `transformers`, `peft`, `accelerate` and `safetensors` in that Python. The server checks that Python can import those packages before it reports the local adapter as available in `/api/health` and `/api/self` or starts the sidecar. The sidecar loads the base model in `bfloat16` or `float16` on CUDA when available and in `float32` on CPU.

## Configuration

No keys are needed to run JARVIS. The default model route is the hosted core (`https://helix-console.pages.dev/api`).

Optional environment variables:

| Name | Use |
| --- | --- |
| `JARVIS_UPSTREAM` | Base URL of the hosted JARVIS core (default above) |
| `JARVIS_PUBLIC_URL` | Public site URL used for canonical page redirects and user-agent contact text (default `https://sstarkindustries.com`) |
| `JARVIS_ONRENDER_REDIRECT` | `auto` (default: redirect onrender.com pages only after `JARVIS_PUBLIC_URL` serves a verified HTTPS JARVIS page), `on`, or `off` |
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
| `JARVIS_PC_CONTROL=off` | Disable the local Windows PC control API (default on where supported) |
| `JARVIS_PC_TOKEN` | Token for the local PC control API (default: generated in `data/jarvis-pc-token.txt`) |
| `JARVIS_PERSONAL=off` | Disable the server-side notes, reminders and memory store |
| `JARVIS_PERSONAL_DB_PATH` | Full path to the personal store file (default `data/jarvis-personal.sqlite`) |
| `JARVIS_LOCAL_ADAPTER` | `auto` (default: load the promoted adapter when its weights exist), `on`, or `off` |
| `JARVIS_ADAPTER_URL` | Use an adapter server you started yourself instead of launching `jarvis_serve.py` |
| `JARVIS_VOICE=off` | Disable local speech-to-text (faster-whisper sidecar) |
| `JARVIS_VOICE_MODEL` | faster-whisper model for local transcription (default `base.en`) |
| `JARVIS_PYTHON` | Python executable for the adapter and voice sidecars (default: `training/.venv`, then `python`) |

Never commit real keys. If a provider call fails, JARVIS falls back to the hosted core.

## Deploy

Render service: `jarvis` → canonical public URL `https://sstarkindustries.com`. Push to `main`; Render deploys the Dockerfile automatically.

Custom domains `sstarkindustries.com` and `www.sstarkindustries.com` are declared in `render.yaml` and work on Render's free plan. To make `https://sstarkindustries.com` the live JARVIS address:

1. In the Render Dashboard, open the JARVIS web service. In **Environment → Environment Variables**, confirm `JARVIS_PUBLIC_URL` = `https://sstarkindustries.com` (add it if missing; if you change it, choose **Save, rebuild, and deploy**).
2. Go to **Settings → Custom Domains → + Add Custom Domain**. Add `sstarkindustries.com`. Add `www.sstarkindustries.com` too if you want the second free custom domain; it redirects to the apex domain.
3. At your DNS provider, remove old `A` and `AAAA` records for the apex and `www` hosts. For the apex `sstarkindustries.com`, add an `A` record to `216.24.57.1` (or an `ALIAS`/`ANAME`/flattened `CNAME` to the target Render shows in Custom Domains). For `www`, add a `CNAME` to the target Render shows. That DNS target is only for DNS; the public URL stays `https://sstarkindustries.com`.
4. Click **Verify** in Render Custom Domains. Render issues the HTTPS certificate automatically through Let's Encrypt.
5. After `https://sstarkindustries.com` loads JARVIS with a valid certificate, remove the `onrender.com` address from public use: **Settings → Custom Domains → Render Subdomain → Disabled**. Requests to the old `onrender.com` host then return 404. For a Blueprint-managed service, uncomment `renderSubdomainPolicy: disabled` in `render.yaml` instead.

The server redirects page visits on `www.sstarkindustries.com` to `https://sstarkindustries.com`. Page visits on any `onrender.com` host (including `https://jarvis-o2lv.onrender.com`) keep serving JARVIS until `https://sstarkindustries.com/` serves a valid HTTPS JARVIS page (certificate valid, status 200, HTML with JARVIS build meta). After that they redirect to `https://sstarkindustries.com`. The check runs in the background, so onrender requests never wait for it; failed checks are retried after 30 seconds and successful checks are rechecked after 60 seconds. Set `JARVIS_ONRENDER_REDIRECT=off` to keep serving on Render, or `on` to always redirect. API health checks always answer on a Render host for Render's probe. The HTML pages declare `https://sstarkindustries.com/` as their canonical URL.

**Render free plan wake-up:** Render sleeps a free web service after 15 minutes without requests, and the first visit then waits about 30-60 seconds on Render's wake-up screen. The `.github/workflows/keep-alive.yml` workflow pings `https://sstarkindustries.com/api/health` every 5 minutes from the public GitHub repository and falls back to `https://jarvis-o2lv.onrender.com/api/health` while the custom domain is not live. This keeps the service awake and uses about 720-744 of the 750 free instance hours per month. After the workflow is on `main`, run it once from the GitHub **Actions** tab with **Run workflow**. GitHub pauses scheduled workflows after 60 days without repository commits. For always-on hosting with no pinger, use a paid Render instance or run JARVIS on your own PC.
