"""Local-only Piper TTS HTTP worker for JARVIS.

Binds exclusively to loopback. Voice identifiers map to fixed model paths;
callers cannot select arbitrary files or trigger model downloads.
"""
from __future__ import annotations

import io
import json
import logging
import os
import threading
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

from piper import PiperVoice

LOGGER = logging.getLogger("jarvis.piper")
ROOT = Path(__file__).resolve().parents[1]
MODEL_DIR = ROOT / "models" / "tts" / "piper"
VOICE_MODELS = {
    "dii": MODEL_DIR / "pt_BR-dii-medium.onnx",
    "faber": MODEL_DIR / "pt_BR-faber-medium.onnx",
}
MAX_TEXT_LENGTH = 1200
MAX_AUDIO_BYTES = 20 * 1024 * 1024
DEFAULT_HOST = "127.0.0.1"
DEFAULT_PORT = 8791


class PiperTTSService:
    """Single-model cache: avoids loading two large neural models simultaneously."""

    def __init__(self, voice_loader: Any = PiperVoice.load) -> None:
        self._voice_loader = voice_loader
        self._voice: Any = None
        self._voice_id: str | None = None
        self._lock = threading.Lock()

    @staticmethod
    def available_voices() -> list[str]:
        return [name for name, path in VOICE_MODELS.items() if path.is_file()]

    def _load_voice_locked(self, voice_id: str) -> None:
        if voice_id not in VOICE_MODELS:
            raise ValueError("VOICE_NOT_ALLOWED")

        model_path = VOICE_MODELS[voice_id]
        if not model_path.is_file():
            raise FileNotFoundError("VOICE_MODEL_NOT_INSTALLED")

        if self._voice is None or self._voice_id != voice_id:
            self._voice = self._voice_loader(str(model_path))
            self._voice_id = voice_id

    def preload(self, voice_id: str = "faber") -> None:
        """Load the selected local voice before the first user turn."""
        with self._lock:
            self._load_voice_locked(voice_id)

    def synthesize(self, text: str, voice_id: str = "faber") -> tuple[bytes, str]:
        if not isinstance(text, str):
            raise TypeError("TEXT_INVALID")
        clean_text = " ".join(text.split())
        if not clean_text:
            raise ValueError("TEXT_REQUIRED")
        if len(clean_text) > MAX_TEXT_LENGTH:
            raise ValueError("TEXT_TOO_LONG")
        if voice_id not in VOICE_MODELS:
            raise ValueError("VOICE_NOT_ALLOWED")

        with self._lock:
            self._load_voice_locked(voice_id)
            buffer = io.BytesIO()
            with wave.open(buffer, "wb") as wav_file:
                self._voice.synthesize_wav(clean_text, wav_file)

            audio = buffer.getvalue()
            if len(audio) < 44 or len(audio) > MAX_AUDIO_BYTES:
                raise RuntimeError("INVALID_AUDIO_SIZE")
            return audio, voice_id


class PiperRequestHandler(BaseHTTPRequestHandler):
    service: PiperTTSService

    def log_message(self, _format: str, *_args: Any) -> None:
        LOGGER.debug("Piper HTTP request received")

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        if self.path != "/health":
            self._send_json(404, {"error": "NOT_FOUND"})
            return
        self._send_json(200, {
            "ok": True,
            "engine": "piper",
            "localOnly": True,
            "availableVoices": self.service.available_voices(),
            "loadedVoice": self.service._voice_id,
        })

    def do_POST(self) -> None:
        if self.path != "/synthesize":
            self._send_json(404, {"error": "NOT_FOUND"})
            return

        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "INVALID_CONTENT_LENGTH"})
            return
        if length <= 0 or length > 16 * 1024:
            self._send_json(413, {"error": "REQUEST_TOO_LARGE"})
            return

        try:
            payload = json.loads(self.rfile.read(length).decode("utf-8"))
            if not isinstance(payload, dict):
                raise TypeError("INVALID_PAYLOAD")
            audio, voice_id = self.service.synthesize(
                payload.get("text", ""),
                str(payload.get("voice", "faber")),
            )
        except (UnicodeDecodeError, json.JSONDecodeError, TypeError, ValueError) as exc:
            code = str(exc) if str(exc) else "INVALID_PAYLOAD"
            self._send_json(400, {"error": code})
            return
        except FileNotFoundError:
            self._send_json(503, {"error": "VOICE_MODEL_NOT_INSTALLED"})
            return
        except Exception:
            LOGGER.exception("Piper synthesis failed")
            self._send_json(500, {"error": "SYNTHESIS_FAILED"})
            return

        self.send_response(200)
        self.send_header("Content-Type", "audio/wav")
        self.send_header("Content-Length", str(len(audio)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Jarvis-TTS-Engine", "piper")
        self.send_header("X-Jarvis-TTS-Voice", voice_id)
        self.end_headers()
        self.wfile.write(audio)


def create_server(host: str = DEFAULT_HOST, port: int = DEFAULT_PORT) -> ThreadingHTTPServer:
    if host not in {"127.0.0.1", "::1", "localhost"}:
        raise ValueError("Piper TTS server must bind to loopback only")
    service = PiperTTSService()
    handler = type("BoundPiperRequestHandler", (PiperRequestHandler,), {"service": service})
    server = ThreadingHTTPServer((host, int(port)), handler)
    server.daemon_threads = True
    return server


def main() -> None:
    logging.basicConfig(level=os.environ.get("JARVIS_PIPER_LOG_LEVEL", "WARNING"))
    host = os.environ.get("JARVIS_PIPER_HOST", DEFAULT_HOST)
    port = int(os.environ.get("JARVIS_PIPER_PORT", str(DEFAULT_PORT)))
    server = create_server(host, port)
    try:
        server.RequestHandlerClass.service.preload("faber")
        LOGGER.info("Piper voice preloaded: pt_BR-faber-medium")
    except Exception:
        # Keep the server available so the renderer can fall back to system TTS.
        LOGGER.exception("Piper voice preload failed; system TTS fallback remains available")
    LOGGER.info("Piper TTS listening on %s:%s", host, port)
    try:
        server.serve_forever(poll_interval=0.5)
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
