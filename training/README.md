# JARVIS self-developing brain — step two (local QLoRA)

`jarvis_brain.py` is the local training script. It reads a JARVIS journal export, builds QLoRA training data, trains a fresh 4-bit LoRA adapter, tests it on a small held-out set, and promotes it only when the gate passes. Nothing is promoted when training or evaluation fails.

This runs on your own computer only. It is not copied into the Docker image. When an adapter is promoted and its weights are present, the Node server loads it through `jarvis_serve.py` (see below).

## Requirements

- Python 3.10 or newer (Python 3.12 is a safe choice if a package has no wheel for 3.14).
- An NVIDIA GPU with CUDA. The defaults target a 4 GB GPU such as an RTX 2050.
- The packages in `requirements.txt`. Dataset building needs only the Python standard library.

```bash
# From the jarvis/ folder. Use a fresh Python 3.12 virtual environment.
python -m venv training/.venv
# Windows PowerShell: training\.venv\Scripts\Activate.ps1
# Windows Git Bash:  source training/.venv/Scripts/activate
# Linux / macOS:    source training/.venv/bin/activate

python -m pip install --upgrade pip
# Install a CUDA build of PyTorch for your driver. Get the exact command for your
# GPU from https://pytorch.org/get-started/locally/ -- for example, for CUDA 12.8:
pip install torch --index-url https://download.pytorch.org/whl/cu128
pip install -r training/requirements.txt
python -c "import torch; print(torch.cuda.is_available(), torch.cuda.get_device_name(0))"
```

Tested with Python 3.12, PyTorch 2.11.0+cu128, transformers 5.27.1, PEFT 0.22.0, and bitsandbytes 0.51.0 on an RTX 2050 4 GB GPU (bf16 and fp16). Compute uses bf16 when the GPU supports it, otherwise fp16 with a gradient scaler. The script turns off transformers 5 hub kernels, so Windows does not need a separate triton package.

The default base model is `Qwen/Qwen2.5-0.5B-Instruct` (Apache 2.0). The first run downloads it from Hugging Face. You can point `--base-model` at another instruction-tuned model or a local model folder.

## 1. Export the journal

```bash
curl -o jarvis-journal.jsonl http://localhost:5000/api/journal/export
```

On the hosted site, add `-H "Authorization: Bearer $JARVIS_JOURNAL_TOKEN"`. The route returns JSONL by default and `?format=json` for JSON; both are accepted.

The export keeps only good turns (`status = ok` with a non-empty reply). `limit` defaults to 1000 and caps at 10000. For larger journals, fetch pages with `?limit=10000&offset=0`, `?limit=10000&offset=10000`, and pass all files to one run:

```bash
python training/jarvis_brain.py --export page1.jsonl page2.jsonl
```

## 2. Build the data (optional inspect step)

```bash
python training/jarvis_brain.py --export jarvis-journal.jsonl --prepare-only
```

`--prepare-only` writes and splits the data without loading a model. Stop here if you want to read `train.jsonl` and `test.jsonl` first.

What the builder does:

- keeps the final assistant reply and the messages before it;
- drops rows rated `-1` (thumbs down), rows with no user/assistant messages, failed-only tool rows, and very short replies;
- removes exact duplicates (a `+1` rated copy wins);
- runs a second secret scrub for common keys, tokens, private-key blocks, webhook URLs, URL passwords, and emails;
- adds the JARVIS core persona as the system message, plus the successful live tool runs in the same `LIVE DATA` block the server uses;
- shuffles deterministically with `--seed` and holds out a small test set (default at least `--min-test 2`, fraction `--test-fraction 0.2`, at most `--test-size 8`);
- splits by prompt group, so answers to the same user question always stay on the same side, and puts one tool-grounded prompt group in the test set when it fits.

Test rows are never used for training. You need at least `--min-train` + `--min-test` unique rows (default 6), plus enough distinct prompts to fill the test set without sharing a prompt with training. A few dozen good, varied chats give a more useful adapter.

## 3. Train and gate

```bash
python training/jarvis_brain.py --export jarvis-journal.jsonl
```

The candidate is saved under `training/runs/<UTC time>/candidate`. It is trained with 4-bit NF4 quantization, LoRA adapters (default `r=16`, `alpha=32`) on the attention and MLP projections, paged AdamW 8-bit, gradient checkpointing, batch size 1, and gradient accumulation 8. A skipped fp16 optimizer step is counted in `train_log.json`; if the adapter does not improve, the gate still fails closed.

The candidate is tested on the held-out set. The base model (adapter disabled) and the candidate both get:

1. **Held-out loss** on the reference replies. Lower is better.
2. **Greedy replies** for each test prompt, checked for style and validity: non-empty, under `--max-reply-chars`, no "as an AI" boilerplate, no assistant filler ("Let me know if...", "How can I help..."), no wrong self-identity (AJAX, ChatGPT, Claude, Gemini, Cohere, Command A), and no degenerate repetition.
3. **Token F1** of each generated reply against the reference reply.

The gate passes only when all three checks pass:

| Check | Default | Flag |
| --- | --- | --- |
| Held-out loss drops against the base model | at least 1% | `--min-loss-gain` |
| Test replies pass the style/validity check | at least 80% | `--min-pass-rate` |
| Token F1 does not fall against the base model | at most 0.05 drop | `--max-f1-drop` |

The thresholds can be tuned only inside safe ranges, so the gate cannot be switched off: `--min-loss-gain` must be 0.001–1 (0.1%–100%), `--min-pass-rate` 0.5–1, and `--max-f1-drop` 0–0.25.

On failure, the script exits with code `2`, writes `eval_report.json` and `result.json`, keeps the candidate for inspection, and leaves the active adapter untouched. There is no skip-gate switch; all three checks always run.

On success, the adapter is copied into `training/adapters/active/` together with `jarvis_adapter.json` (base model, dataset hash, training settings, and test metrics). The previous active adapter is kept in `training/adapters/active-previous/` for one-step rollback.

## Outputs

```
training/runs/<UTC time>/
  dataset/train.jsonl, test.jsonl, manifest.json
  candidate/                 # adapter_config.json + adapter_model.safetensors
  train_log.json
  eval_report.json           # per-test-example loss, replies, F1, failure reasons
  result.json                # promotion decision and paths
training/adapters/
  active/                    # the only folder loaded as the current adapter
  active-previous/           # last good adapter before the current one
```

`training/runs/`, `training/adapters/`, exports, and virtual environments are ignored by Git.

To roll back manually, close any process using the adapter, remove or rename `active`, then rename `active-previous` to `active`. If a promotion was interrupted, a `.active.old-*` folder next to `active` may hold the previous adapter.

## Serve the active adapter (`jarvis_serve.py`)

`jarvis_serve.py` is a small OpenAI-compatible server (Python standard library only) that loads the base model and the active QLoRA adapter. The JARVIS server starts it automatically on a free loopback port when `training/adapters/active/` holds `adapter_config.json` and `adapter_model.safetensors` (or `adapter_model.bin`). That Python (`JARVIS_PYTHON` or `training/.venv`) needs `torch`, `transformers`, `peft`, `accelerate` and `safetensors`. JARVIS checks that Python can import these packages before it reports the adapter as available or starts the sidecar. It loads the base model in `bfloat16` or `float16` on CUDA when available and in `float32` on CPU.

```bash
python training/jarvis_serve.py --adapter training/adapters/active --host 127.0.0.1 --port 8010
# Optional: --base-model <id or folder> overrides the base model in jarvis_adapter.json
```

Routes: `GET /health` and `POST /v1/chat/completions` (OpenAI chat format, streaming and non-streaming). To use an adapter server you started yourself, set `JARVIS_ADAPTER_URL=http://127.0.0.1:8010`. Set `JARVIS_LOCAL_ADAPTER=off` to stop the Node server from loading any adapter; it then uses the normal provider chain only.

## Local speech-to-text (`voice_transcribe.py`)

`voice_transcribe.py` is a small faster-whisper server for push-to-talk and voice input. Install the package in the Python that JARVIS uses:

```bash
pip install faster-whisper
python training/voice_transcribe.py --host 127.0.0.1 --port 8011 --model base.en
```

Routes: `GET /health` and `POST /transcribe?fast=1` with a 16 kHz mono 16-bit WAV body; the reply is `{ "ok": true, "text": "..." }`. The first run downloads the model from Hugging Face. The Node server starts this script on the first `/api/voice/transcribe` request when the script and Python are present and Python can import `faster_whisper`. `JARVIS_VOICE=off` turns it off and `JARVIS_VOICE_MODEL` changes the model.

## Useful flags for a 4 GB GPU

- Out of memory: lower `--max-seq-len 512` and `--max-new-tokens 64`. Keep `--batch-size 1` and gradient checkpointing on.
- Quick smoke test: `--epochs 1 --max-steps 4 --min-train 1 --min-test 1`.
- Larger base model: install/quantize it only if it fits; `Qwen2.5-0.5B-Instruct` is the safe default for 4 GB.

Exports and generated artifacts are local. Review a few `test.jsonl` examples before training: the gate checks style and fit, not whether every fact is correct.

## Local checks

Run the standard-library unit tests (fake engine, no GPU needed):

```bash
python -m unittest discover -s training -p "test_*.py"
```

## What this step does not do

- It does not serve the adapter itself: `jarvis_brain.py` trains and promotes, and `jarvis_serve.py` (started by the Node server) loads the promoted adapter. Chat falls back to the normal providers when it is not running.
- It does not train on `/api/report` or `/api/image` (those routes are not journaled).
- It does not skip the checks. If data is too small, losses do not improve on held-out rows, or replies fail the style checks, the active adapter stays as it was.
