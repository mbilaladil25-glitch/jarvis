#!/usr/bin/env python3
"""JARVIS local adapter server (OpenAI-compatible).

Loads the promoted QLoRA adapter from training/adapters/active on top of its
base model and serves chat completions on 127.0.0.1. The Node server starts
this automatically when adapter weights are present (`JARVIS_LOCAL_ADAPTER`),
or you can point `JARVIS_ADAPTER_URL` at an already running copy.

Needs the training packages: torch, transformers, peft, accelerate, safetensors.
"""

from __future__ import annotations

import argparse
import json
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

DEFAULT_MAX_NEW_TOKENS = 256
MAX_NEW_TOKENS_LIMIT = 512
STARTED_AT = time.time()
LOCK = threading.Lock()

MODEL: Any = None
TOKENIZER: Any = None
DEVICE = "cpu"
ADAPTER_DIR = ""
BASE_MODEL = ""
MAX_NEW_TOKENS = DEFAULT_MAX_NEW_TOKENS


def log(message: str) -> None:
    print(f"[adapter] {message}", file=sys.stderr, flush=True)


def load_adapter(adapter_dir: Path, base_model: str) -> tuple[Any, Any, str]:
    import torch
    from transformers import AutoModelForCausalLM, AutoTokenizer

    try:
        from peft import PeftModel
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(f"peft is required to load the adapter ({exc}). Install it with: pip install peft") from exc

    if not (adapter_dir / "adapter_config.json").is_file():
        raise RuntimeError(f"no adapter_config.json in {adapter_dir}")
    if not base_model:
        manifest = adapter_dir / "jarvis_adapter.json"
        if manifest.is_file():
            try:
                base_model = str(json.loads(manifest.read_text(encoding="utf-8")).get("base_model") or "")
            except Exception:
                base_model = ""
    if not base_model:
        raise RuntimeError("no base model given and none in jarvis_adapter.json")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    if device == "cuda":
        dtype = torch.bfloat16 if getattr(torch.cuda, "is_bf16_supported", lambda: False)() else torch.float16
    else:
        dtype = torch.float32

    tokenizer = AutoTokenizer.from_pretrained(base_model)
    base = AutoModelForCausalLM.from_pretrained(base_model, torch_dtype=dtype)
    model = PeftModel.from_pretrained(base, str(adapter_dir))
    model.to(device)
    model.eval()
    if getattr(tokenizer, "pad_token_id", None) is None:
        tokenizer.pad_token_id = tokenizer.eos_token_id
    return model, tokenizer, device


def build_prompt(messages: list[dict[str, Any]]) -> str:
    clean = []
    for item in messages:
        if not isinstance(item, dict):
            continue
        role = str(item.get("role") or "user")
        content = item.get("content")
        if isinstance(content, list):
            content = " ".join(
                str(part.get("text") or "") for part in content if isinstance(part, dict) and part.get("type") == "text"
            )
        if role not in ("system", "user", "assistant"):
            continue
        clean.append({"role": role, "content": str(content or "")})
    if not clean:
        clean = [{"role": "user", "content": "Hello"}]
    template = getattr(TOKENIZER, "chat_template", None)
    if template:
        try:
            return TOKENIZER.apply_chat_template(clean, tokenize=False, add_generation_prompt=True)
        except Exception:
            pass
    parts = [f"{m['role'].upper()}: {m['content']}" for m in clean]
    parts.append("ASSISTANT:")
    return "\n".join(parts)


def generate(messages: list[dict[str, Any]], max_new_tokens: int, temperature: float, top_p: float) -> str:
    import torch

    prompt = build_prompt(messages)
    inputs = TOKENIZER(prompt, return_tensors="pt")
    inputs = {key: value.to(DEVICE) for key, value in inputs.items()}
    input_len = int(inputs["input_ids"].shape[1])
    sampling = temperature > 0
    kwargs: dict[str, Any] = {
        "max_new_tokens": max(1, min(max_new_tokens, MAX_NEW_TOKENS_LIMIT)),
        "do_sample": sampling,
        "pad_token_id": TOKENIZER.pad_token_id if TOKENIZER.pad_token_id is not None else TOKENIZER.eos_token_id,
    }
    if sampling:
        kwargs["temperature"] = max(0.05, min(temperature, 1.5))
        kwargs["top_p"] = max(0.1, min(top_p, 1.0))
    with LOCK, torch.no_grad():
        output = MODEL.generate(**inputs, **kwargs)
    new_tokens = output[0][input_len:]
    return TOKENIZER.decode(new_tokens, skip_special_tokens=True).strip()


def sse_chunks(text: str, size: int = 28) -> list[str]:
    return [text[i:i + size] for i in range(0, len(text), size)] or [""]


class Handler(BaseHTTPRequestHandler):
    server_version = "JarvisAdapter/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        return

    def send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path.split("?")[0] == "/health":
            self.send_json(200, {
                "ok": True,
                "ready": MODEL is not None,
                "adapter": "active",
                "baseModel": BASE_MODEL,
                "device": DEVICE,
                "uptimeSeconds": round(time.time() - STARTED_AT, 1),
            })
            return
        self.send_json(404, {"ok": False, "error": "Not found."})

    def do_POST(self) -> None:  # noqa: N802
        path = self.path.split("?")[0]
        if path not in ("/v1/chat/completions", "/chat/completions"):
            self.send_json(404, {"ok": False, "error": "Not found."})
            return
        try:
            length = int(self.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > 2 * 1024 * 1024:
            self.send_json(400, {"ok": False, "error": "Request body is empty or too large."})
            return
        try:
            body = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self.send_json(400, {"ok": False, "error": "Invalid JSON."})
            return
        messages = body.get("messages") if isinstance(body, dict) else None
        if not isinstance(messages, list):
            self.send_json(400, {"ok": False, "error": "messages must be a list."})
            return
        try:
            max_tokens = int(body.get("max_tokens") or MAX_NEW_TOKENS)
            temperature = float(body.get("temperature") if body.get("temperature") is not None else 0)
            top_p = float(body.get("top_p") if body.get("top_p") is not None else 0.95)
        except (TypeError, ValueError):
            max_tokens, temperature, top_p = MAX_NEW_TOKENS, 0.0, 0.95
        try:
            text = generate(messages, max_tokens, temperature, top_p)
        except Exception as exc:  # noqa: BLE001
            log(f"generation failed: {exc}")
            self.send_json(500, {"error": {"message": "Local adapter generation failed."}})
            return
        model_name = str(body.get("model") or "jarvis-adapter")
        if body.get("stream"):
            self.send_response(200)
            self.send_header("content-type", "text/event-stream; charset=utf-8")
            self.send_header("cache-control", "no-cache")
            self.end_headers()
            for chunk in sse_chunks(text):
                payload = {
                    "id": f"chatcmpl-local-{int(time.time() * 1000)}",
                    "object": "chat.completion.chunk",
                    "model": model_name,
                    "choices": [{"index": 0, "delta": {"content": chunk}, "finish_reason": None}],
                }
                self.wfile.write(f"data: {json.dumps(payload)}\n\n".encode("utf-8"))
            self.wfile.write(b"data: [DONE]\n\n")
            return
        self.send_json(200, {
            "id": f"chatcmpl-local-{int(time.time() * 1000)}",
            "object": "chat.completion",
            "model": model_name,
            "choices": [{"index": 0, "message": {"role": "assistant", "content": text}, "finish_reason": "stop"}],
        })


def main() -> int:
    global MODEL, TOKENIZER, DEVICE, ADAPTER_DIR, BASE_MODEL, MAX_NEW_TOKENS
    here = Path(__file__).resolve().parent
    parser = argparse.ArgumentParser(description="JARVIS local adapter server")
    parser.add_argument("--adapter", default=str(here / "adapters" / "active"))
    parser.add_argument("--base-model", default="")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--max-new-tokens", type=int, default=DEFAULT_MAX_NEW_TOKENS)
    args = parser.parse_args()
    MAX_NEW_TOKENS = max(16, min(args.max_new_tokens, MAX_NEW_TOKENS_LIMIT))
    adapter_dir = Path(args.adapter)
    try:
        MODEL, TOKENIZER, DEVICE = load_adapter(adapter_dir, args.base_model)
    except Exception as exc:  # noqa: BLE001
        log(f"could not load adapter: {exc}")
        return 1
    ADAPTER_DIR = adapter_dir.name
    try:
        BASE_MODEL = str(getattr(MODEL, "config", None)._name_or_path or args.base_model)
    except Exception:
        BASE_MODEL = args.base_model
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    log(f"serving adapter on {args.host}:{args.port} ({DEVICE})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
