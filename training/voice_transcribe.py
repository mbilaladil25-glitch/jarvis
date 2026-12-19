#!/usr/bin/env python3
"""JARVIS local speech-to-text sidecar (faster-whisper).

Listens on 127.0.0.1 and transcribes 16 kHz mono WAV clips posted by the
JARVIS server for push-to-talk voice input. Local use only; the hosted server
never starts it.

Install once in the Python you use for JARVIS:
    pip install faster-whisper
"""

from __future__ import annotations

import argparse
import io
import json
import sys
import threading
import time
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any

MAX_AUDIO_BYTES = 12 * 1024 * 1024
STARTED_AT = time.time()
LOCK = threading.Lock()
MODEL: Any = None
MODEL_NAME = "base.en"
DEVICE = "cpu"
COMPUTE_TYPE = "int8"
LANGUAGE: str | None = "en"


def log(message: str) -> None:
    print(f"[voice] {message}", file=sys.stderr, flush=True)


def silent_wav(seconds: float = 0.2) -> bytes:
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(b"\x00\x00" * int(16000 * seconds))
    return out.getvalue()


def warm_up(model: Any) -> None:
    # Run one tiny decode so a broken CUDA runtime fails at load time, not on the first request.
    segments, _info = model.transcribe(io.BytesIO(silent_wav()), language="en", beam_size=1, vad_filter=False)
    for _segment in segments:
        pass


def load_model(name: str, device: str, compute_type: str) -> tuple[Any, str, str]:
    from faster_whisper import WhisperModel  # imported here so /health errors are clear

    try:
        import ctranslate2

        if device == "auto":
            device = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    except Exception:
        device = "cpu"
    if compute_type == "auto":
        compute_type = "float16" if device == "cuda" else "int8"
    if device == "cuda":
        try:
            model = WhisperModel(name, device=device, compute_type=compute_type)
            warm_up(model)
            return model, device, compute_type
        except Exception as exc:
            log(f"CUDA is not usable ({exc}); falling back to CPU")
            return WhisperModel(name, device="cpu", compute_type="int8"), "cpu", "int8"
    model = WhisperModel(name, device=device, compute_type=compute_type)
    return model, device, compute_type


def transcribe(wav_bytes: bytes, fast: bool) -> dict[str, Any]:
    if MODEL is None:
        return {"ok": False, "error": "The voice model is not loaded."}
    audio = io.BytesIO(wav_bytes)
    with LOCK:
        segments, info = MODEL.transcribe(
            audio,
            language=LANGUAGE,
            beam_size=1 if fast else 3,
            best_of=1 if fast else 3,
            vad_filter=False,
            condition_on_previous_text=False,
        )
        parts = [segment.text.strip() for segment in segments if getattr(segment, "text", "").strip()]
    text = " ".join(parts).strip()
    duration = float(getattr(info, "duration", 0.0) or 0.0)
    return {"ok": True, "text": text, "duration": round(duration, 2)}


class Handler(BaseHTTPRequestHandler):
    server_version = "JarvisVoice/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:  # keep the console quiet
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
                "model": MODEL_NAME,
                "device": DEVICE,
                "computeType": COMPUTE_TYPE,
                "uptimeSeconds": round(time.time() - STARTED_AT, 1),
            })
            return
        self.send_json(404, {"ok": False, "error": "Not found."})

    def do_POST(self) -> None:  # noqa: N802
        path, _, query = self.path.partition("?")
        if path != "/transcribe":
            self.send_json(404, {"ok": False, "error": "Not found."})
            return
        try:
            length = int(self.headers.get("content-length") or "0")
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_AUDIO_BYTES:
            self.send_json(400, {"ok": False, "error": "Audio clip is empty or too large."})
            return
        wav_bytes = self.rfile.read(length)
        fast = "fast=0" not in query
        try:
            result = transcribe(wav_bytes, fast)
        except Exception as exc:  # noqa: BLE001
            log(f"transcribe failed: {exc}")
            self.send_json(500, {"ok": False, "error": "Transcription failed."})
            return
        self.send_json(200, result)


def main() -> int:
    global MODEL, MODEL_NAME, DEVICE, COMPUTE_TYPE, LANGUAGE
    parser = argparse.ArgumentParser(description="JARVIS local voice transcription sidecar")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--model", default="base.en")
    parser.add_argument("--device", default="auto")
    parser.add_argument("--compute-type", default="auto")
    parser.add_argument("--language", default="")
    args = parser.parse_args()
    MODEL_NAME = args.model
    LANGUAGE = args.language or ("en" if args.model.endswith(".en") else None)
    try:
        MODEL, DEVICE, COMPUTE_TYPE = load_model(args.model, args.device, args.compute_type)
    except Exception as exc:  # noqa: BLE001
        log(f"could not load model {args.model}: {exc}")
        return 1
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    log(f"listening on {args.host}:{args.port} with {args.model} ({DEVICE}/{COMPUTE_TYPE})")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
