from __future__ import annotations

import io
import json
import sys
import threading
import wave
from http.server import ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import pytest

ROOT = Path(__file__).resolve().parents[3]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from desktop.piper_tts_server import PiperRequestHandler, PiperTTSService  # noqa: E402


class FakeVoice:
    def synthesize_wav(self, text: str, wav_file: wave.Wave_write) -> None:
        wav_file.setnchannels(1)
        wav_file.setsampwidth(2)
        wav_file.setframerate(22050)
        wav_file.writeframes(b"\x00\x00" * 2205)


def test_piper_service_caches_only_requested_voice() -> None:
    loads: list[str] = []
    service = PiperTTSService(voice_loader=lambda path: loads.append(path) or FakeVoice())
    service.synthesize("Olá, JARVIS", "faber")
    service.synthesize("Tudo bem?", "faber")
    assert len(loads) == 1
    assert service._voice_id == "faber"


def test_piper_service_rejects_untrusted_voice_and_empty_text() -> None:
    service = PiperTTSService(voice_loader=lambda _path: FakeVoice())
    with pytest.raises(ValueError, match="VOICE_NOT_ALLOWED"):
        service.synthesize("Olá", "..\\secrets")
    with pytest.raises(ValueError, match="TEXT_REQUIRED"):
        service.synthesize("   ", "faber")
    with pytest.raises(TypeError, match="TEXT_INVALID"):
        service.synthesize(123, "faber")


def test_piper_service_rejects_oversized_text() -> None:
    service = PiperTTSService(voice_loader=lambda _path: FakeVoice())
    with pytest.raises(ValueError, match="TEXT_TOO_LONG"):
        service.synthesize("x" * 1201, "faber")


def test_piper_service_generates_valid_wav() -> None:
    service = PiperTTSService(voice_loader=lambda _path: FakeVoice())
    audio, voice = service.synthesize("Teste de voz local", "faber")
    with wave.open(io.BytesIO(audio), "rb") as wav_file:
        assert wav_file.getnchannels() == 1
        assert wav_file.getframerate() == 22050
        assert wav_file.getnframes() == 2205
    assert voice == "faber"


def test_piper_http_server_returns_audio_and_rejects_bad_routes() -> None:
    service = PiperTTSService(voice_loader=lambda _path: FakeVoice())
    handler = type("TestHandler", (PiperRequestHandler,), {"service": service})
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    base_url = f"http://127.0.0.1:{server.server_port}"
    try:
        payload = json.dumps({"text": "Olá", "voice": "faber"}).encode()
        request = Request(base_url + "/synthesize", data=payload, headers={"Content-Type": "application/json"})
        with urlopen(request, timeout=3) as response:
            assert response.status == 200
            assert response.headers["Content-Type"] == "audio/wav"
            assert response.read().startswith(b"RIFF")

        bad = Request(
            base_url + "/synthesize",
            data=json.dumps({"text": "Olá", "voice": "unknown"}).encode(),
            headers={"Content-Type": "application/json"},
        )
        with pytest.raises(HTTPError) as error:
            urlopen(bad, timeout=3)
        assert error.value.code == 400
        assert json.loads(error.value.read())["error"] == "VOICE_NOT_ALLOWED"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_piper_service_preloads_default_voice_once_before_first_synthesis() -> None:
    loads: list[str] = []
    service = PiperTTSService(voice_loader=lambda path: loads.append(path) or FakeVoice())

    service.preload("faber")
    service.synthesize("Primeira resposta", "faber")
    service.synthesize("Segunda resposta", "faber")

    assert len(loads) == 1
    assert service._voice_id == "faber"
