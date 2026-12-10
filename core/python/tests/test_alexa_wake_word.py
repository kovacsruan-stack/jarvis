"""Testes unitários e de desempenho para o adaptador local de wake word (Alexa / Jarvis / Custom)."""
from __future__ import annotations

import statistics
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DESKTOP_DIR = ROOT / "desktop"
if str(DESKTOP_DIR) not in sys.path:
    sys.path.insert(0, str(DESKTOP_DIR))

from wake_detectors import WakeWordMatcher  # noqa: E402


def test_alexa_wake_word_detection_and_ptbr_variants() -> None:
    matcher = WakeWordMatcher(wake_word="alexa", sensitivity=0.75, cooldown_ms=0)
    phrases = ("Alexa", "Ei Alexa", "Hey Alexa, que horas são?", "Olá Alexa", "alecsa", "aleksa")

    # Warm up exact and fuzzy paths so cold-start scheduling noise does not
    # make a single shared-runner sample fail the functional test.
    matcher.match("Alexa", respect_cooldown=False)
    matcher.match("alecsa", respect_cooldown=False)

    latencies: list[float] = []
    for _ in range(5):
        for phrase in phrases:
            result = matcher.match(phrase, respect_cooldown=False)
            assert result["matched"] is True, f"Deveria detectar: {phrase}"
            latency = result["latency_ms"]
            assert isinstance(latency, (int, float)) and latency >= 0.0
            latencies.append(float(latency))

    ordered = sorted(latencies)
    p95_index = min(len(ordered) - 1, int(len(ordered) * 0.95))
    assert statistics.median(ordered) < 15.0
    assert ordered[p95_index] < 50.0


def test_alexa_rejects_false_positives_in_portuguese() -> None:
    matcher = WakeWordMatcher(wake_word="alexa", sensitivity=0.75, cooldown_ms=0)

    for noise in (
        "O Alexandre chegou na reunião",
        "Emitir alerta de bateria",
        "Fiquei muito alegre hoje",
        "Resultado da eleição municipal",
        "Bom dia, como vai o trabalho?",
    ):
        res = matcher.match(noise, respect_cooldown=False)
        assert res["matched"] is False, f"Falso positivo indevido para: {noise}"

    stats = matcher.get_stats()
    assert stats["rejected_false_positives"] >= 3


def test_switching_between_alexa_jarvis_both_and_custom() -> None:
    matcher = WakeWordMatcher(wake_word="both", sensitivity=0.75, cooldown_ms=0)
    assert matcher.match("Alexa", respect_cooldown=False)["matched"] is True
    assert matcher.match("Hey Jarvis", respect_cooldown=False)["matched"] is True

    matcher.configure(wake_word="jarvis")
    assert matcher.match("Alexa", respect_cooldown=False)["matched"] is False
    assert matcher.match("Olá Jarvis", respect_cooldown=False)["matched"] is True

    matcher.configure(wake_word="computador", sensitivity=0.80)
    assert matcher.match("Hey Jarvis", respect_cooldown=False)["matched"] is False
    assert matcher.match("Ei computador", respect_cooldown=False)["matched"] is True


def test_cooldown_and_telemetry_without_raw_audio() -> None:
    matcher = WakeWordMatcher(wake_word="alexa", sensitivity=0.75, cooldown_ms=500)
    first = matcher.match("Alexa", respect_cooldown=True)
    second = matcher.match("Alexa", respect_cooldown=True)
    assert first["matched"] is True
    assert second["matched"] is False
    assert second["reason"] == "cooldown_active"

    stats = matcher.get_stats()
    assert stats["detections_count"] == 1
    assert len(stats["recent_detections"]) == 1
    assert "audio" not in stats["recent_detections"][0]


def test_wake_word_matcher_low_cpu_latency_benchmark() -> None:
    matcher = WakeWordMatcher(wake_word="both", sensitivity=0.75, cooldown_ms=0)
    t0 = time.perf_counter()
    for _ in range(500):
        matcher.match("Frase comum de conversa em portugues sem ativacao", respect_cooldown=False)
    elapsed_ms = (time.perf_counter() - t0) * 1000.0
    # 500 avaliações devem levar bem menos que 250ms (<0.5ms por avaliação)
    assert elapsed_ms < 250.0


def test_openwakeword_uses_bounded_pcm_buffer_and_cooldown(monkeypatch) -> None:
    import types
    import numpy as np

    class FakeModel:
        def __init__(self, wakeword_models, inference_framework):
            self.models = {str(wakeword_models[0]): object()}
            self.calls = 0

        def predict(self, _chunk):
            self.calls += 1
            return {next(iter(self.models)): 0.95}

        def reset(self):
            self.calls = 0

    package = types.ModuleType("openwakeword")
    model_module = types.ModuleType("openwakeword.model")
    model_module.Model = FakeModel
    package.model = model_module
    monkeypatch.setitem(sys.modules, "openwakeword", package)
    monkeypatch.setitem(sys.modules, "openwakeword.model", model_module)

    from wake_detectors import OpenWakeWordDetector

    detector = OpenWakeWordDetector(wake_word="alexa", threshold=0.5, cooldown_ms=1000)
    assert detector.process_frame(np.ones(640, dtype=np.int16)) is False
    assert detector.get_detection_stats()["buffered_samples"] == 640
    assert detector.process_frame(np.ones(640, dtype=np.int16)) is True
    assert detector.process_frame(np.ones(1280, dtype=np.int16)) is False
    assert detector.get_detection_stats()["detections_count"] == 1
    detector.reset()
    assert detector.get_detection_stats()["buffered_samples"] == 0


def test_openwakeword_supports_both_english_wake_words(monkeypatch) -> None:
    import types

    class FakeModel:
        def __init__(self, wakeword_models, inference_framework):
            self.models = {str(name): object() for name in wakeword_models}

        def predict(self, _chunk):
            return {"alexa": 0.0, "hey_jarvis": 0.0}

        def reset(self):
            pass

    package = types.ModuleType("openwakeword")
    model_module = types.ModuleType("openwakeword.model")
    model_module.Model = FakeModel
    package.model = model_module
    monkeypatch.setitem(sys.modules, "openwakeword", package)
    monkeypatch.setitem(sys.modules, "openwakeword.model", model_module)

    from wake_detectors import OpenWakeWordDetector

    detector = OpenWakeWordDetector(wake_word="both")
    assert set(detector._model_keys) == {"alexa", "hey_jarvis"}
    detector.set_wake_word("jarvis")
    assert set(detector._model_keys) == {"hey_jarvis"}


def test_openwakeword_factory_keeps_vosk_for_both_mode(monkeypatch, tmp_path) -> None:
    import wake_detectors

    class FakeVosk:
        def __init__(self, model_path, wake_word, sensitivity, cooldown_ms):
            self.name = "vosk"
            self.wake_word = wake_word
            self.model_path = model_path

    monkeypatch.setattr(wake_detectors, "VoskWakeDetector", FakeVosk)
    detector = wake_detectors.create_wake_detector({
        "engine": {
            "wake_detector": "openwakeword",
            "wake_word": "both",
            "vosk_model_path": str(tmp_path),
            "wake_word_sensitivity": 0.75,
            "wake_word_cooldown_ms": 1200,
        },
    })
    assert detector.name == "vosk"
    assert detector.wake_word == "both"


def test_asr_normalizer_strips_alexa_phonetic_variants() -> None:
    from normalizer import ASRNormalizer

    for phrase in (
        "Alexa, que horas são?",
        "Alecsa, que horas são?",
        "Aleksa, que horas são?",
        "Alexia, que horas são?",
        "Alessa, que horas são?",
    ):
        has_wake, command = ASRNormalizer.strip_wake_word(phrase)
        assert has_wake is True, phrase
        assert command == "que horas são?"
