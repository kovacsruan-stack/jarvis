from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
DESKTOP_DIR = ROOT / "desktop"
if str(DESKTOP_DIR) not in sys.path:
    sys.path.insert(0, str(DESKTOP_DIR))

import voice_worker  # noqa: E402


def _worker_with_detector(detector):
    worker = voice_worker.VoiceWorker.__new__(voice_worker.VoiceWorker)
    worker.config = {
        "engine": {
            "wake_detector": getattr(detector, "name", "vosk"),
            "wake_word": "alexa",
            "wake_word_sensitivity": 0.75,
            "openwakeword_threshold": 0.5,
        }
    }
    worker.wake_detector = detector
    worker.events = []
    worker.send_event = lambda event, **payload: worker.events.append((event, payload))
    return worker


def test_voice_worker_persists_openwakeword_threshold(monkeypatch) -> None:
    class FakeOpenWakeWord:
        name = "openwakeword"

        def set_wake_word(self, wake_word, sensitivity):
            return {"wake_word": wake_word, "sensitivity": sensitivity, "threshold": 0.46}

    saved = []
    monkeypatch.setattr(voice_worker, "save_voice_config", lambda config: saved.append(dict(config["engine"])))
    worker = _worker_with_detector(FakeOpenWakeWord())

    worker.handle_command({"action": "set_wake_word", "wake_word": "alexa", "sensitivity": 0.8})

    assert worker.config["engine"]["openwakeword_threshold"] == 0.46
    assert worker.config["engine"]["wake_word_sensitivity"] == 0.8
    assert saved[-1]["openwakeword_threshold"] == 0.46
    assert worker.events[-1][0] == "wake_word_changed"


def test_voice_worker_switches_to_vosk_for_both_when_openwakeword_lacks_jarvis(monkeypatch) -> None:
    class FakeOpenWakeWord:
        name = "openwakeword"

        def set_wake_word(self, _wake_word, _sensitivity):
            raise ValueError("OpenWakeWord only supports Alexa")

    class FakeVosk:
        name = "vosk"

    replacement = FakeVosk()
    saved = []
    monkeypatch.setattr(voice_worker, "create_wake_detector", lambda config: replacement)
    monkeypatch.setattr(voice_worker, "save_voice_config", lambda config: saved.append(dict(config["engine"])))
    worker = _worker_with_detector(FakeOpenWakeWord())

    worker.handle_command({"action": "set_wake_word", "wake_word": "both", "sensitivity": 0.8})

    assert worker.wake_detector is replacement
    assert worker.config["engine"]["wake_detector"] == "vosk"
    assert worker.config["engine"]["wake_word"] == "both"
    assert saved[-1]["wake_detector"] == "vosk"
    assert worker.events[-1] == ("wake_word_changed", {
        "wake_word": "both",
        "sensitivity": 0.8,
        "engine": "vosk",
    })


def test_voice_worker_does_not_switch_if_vosk_is_unavailable(monkeypatch) -> None:
    class FakeOpenWakeWord:
        name = "openwakeword"

        def set_wake_word(self, _wake_word, _sensitivity):
            raise ValueError("OpenWakeWord only supports Alexa")

    class FakeFallback:
        name = "energy_fallback"

    saved = []
    monkeypatch.setattr(voice_worker, "create_wake_detector", lambda _config: FakeFallback())
    monkeypatch.setattr(voice_worker, "save_voice_config", lambda config: saved.append(config))
    worker = _worker_with_detector(FakeOpenWakeWord())

    worker.handle_command({"action": "set_wake_word", "wake_word": "jarvis"})

    assert worker.config["engine"]["wake_detector"] == "openwakeword"
    assert worker.wake_detector.name == "openwakeword"
    assert saved == []
    assert worker.events[-1][0] == "error"

class _FakeWakeDetector:
    name = "fake"

    def __init__(self, hit=False):
        self.hit = hit

    def process_frame(self, _frame):
        return self.hit


def _speaking_worker(detector, energy_enabled=False):
    import collections
    import numpy as np

    worker = _worker_with_detector(detector)
    worker.mode = "speaking"
    worker.barge_in_enabled = True
    worker.barge_in_energy_enabled = energy_enabled
    worker.barge_in_rms_multiplier = 3.2
    worker.barge_in_min_rms = 0.025
    worker._noise_floor = 0.0025
    worker._barge_in_streak = 0
    worker.barge_in_count = 0
    worker.preroll_buffer = collections.deque([np.zeros(800, dtype=np.float32)], maxlen=10)
    worker.speech_buffer = []
    worker.speech_started = False
    worker.listening_start_time = 0.0
    worker.last_speech_time = 0.0
    worker.follow_up_deadline = 0.0
    worker.last_rms = 0.0
    worker.max_rms = 0.0
    worker.chunks_processed = 0
    worker.last_wake_latency_ms = 0.0
    return worker


def test_voice_worker_does_not_treat_speaker_energy_as_barge_in_by_default():
    import numpy as np

    worker = _speaking_worker(_FakeWakeDetector(hit=False))
    worker._process_audio_chunk(np.full(800, 0.5, dtype=np.float32))

    assert worker.mode == "speaking"
    assert worker.barge_in_count == 0
    assert worker._barge_in_streak == 0
    assert not any(event == "barge_in" for event, _ in worker.events)


def test_voice_worker_allows_wake_word_barge_in_while_speaking():
    import numpy as np

    worker = _speaking_worker(_FakeWakeDetector(hit=True))
    worker._process_audio_chunk(np.full(800, 0.01, dtype=np.float32))

    assert worker.mode == "listening"
    assert worker.barge_in_count == 1
    assert worker.events[-1][0] == "barge_in"
    assert worker.events[-1][1]["reason"] == "wake_word"
    assert len(worker.speech_buffer) == 2
    assert np.array_equal(worker.speech_buffer[-1], np.full(800, 0.01, dtype=np.float32))


def test_voice_worker_can_enable_energy_barge_in_explicitly():
    import numpy as np

    worker = _speaking_worker(_FakeWakeDetector(hit=False), energy_enabled=True)
    worker._process_audio_chunk(np.full(800, 0.5, dtype=np.float32))
    worker._process_audio_chunk(np.full(800, 0.5, dtype=np.float32))

    assert worker.mode == "listening"
    assert worker.barge_in_count == 1
    assert worker.events[-1][1]["reason"] == "voice_energy"


def test_voice_worker_keeps_listening_when_only_the_wake_word_was_spoken():
    import collections
    import numpy as np
    from types import SimpleNamespace

    class FakeWakeDetector:
        def reset(self):
            pass

    class FakeTranscriber:
        def transcribe(self, _audio):
            return SimpleNamespace(
                text="Alexa",
                command="",
                has_wake_word=True,
                raw_text="Alexa",
                duration_sec=0.4,
                inference_time_ms=10,
                is_speech_detected=True,
            )

    worker = _worker_with_detector(FakeWakeDetector())
    worker.mode = "transcribing"
    worker.transcriber = FakeTranscriber()
    worker.speech_buffer = [np.zeros(8000, dtype=np.float32)]
    worker.speech_started = True
    worker.listening_start_time = 0.0
    worker.last_speech_time = 0.0
    worker.follow_up_deadline = 0.0
    worker.follow_up_window_sec = 6.0
    worker.follow_up_enabled = True
    worker.preroll_buffer = collections.deque(maxlen=10)
    worker.current_corr_id = "wake-only-test"
    worker.last_transcription = ""

    worker._finish_listening_and_transcribe()

    assert worker.mode == "listening"
    assert worker.speech_started is False
    assert worker.speech_buffer == []
    assert worker.follow_up_deadline > 0
    assert any(event == "wake_word_only" for event, _ in worker.events)
    assert not any(event == "transcription" for event, _ in worker.events)

def test_audio_callback_drops_oldest_chunk_to_keep_queue_fresh():
    import queue
    import numpy as np

    worker = voice_worker.VoiceWorker.__new__(voice_worker.VoiceWorker)
    worker.audio_queue = queue.Queue(maxsize=2)
    worker.audio_queue.put((np.array([1], dtype=np.float32), 1.0))
    worker.audio_queue.put((np.array([2], dtype=np.float32), 2.0))
    worker.chunks_dropped = 0

    incoming = np.array([3], dtype=np.float32)
    worker._enqueue_audio_chunk(incoming)

    assert worker.audio_queue.get_nowait()[0].tolist() == [2.0]
    assert worker.audio_queue.get_nowait()[0].tolist() == [3.0]
    assert worker.chunks_dropped == 1