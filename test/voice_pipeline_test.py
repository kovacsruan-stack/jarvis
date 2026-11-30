# test/voice_pipeline_test.py
"""Testes unitários automatizados para os módulos Python da Fase 3 do JARVIS."""
import sys
import unittest
from pathlib import Path
import numpy as np

# Adiciona o diretório desktop ao sys.path
DESKTOP_DIR = Path(__file__).resolve().parents[1] / "desktop"
sys.path.insert(0, str(DESKTOP_DIR))

from audio_devices import AudioResampler, AudioDeviceConfig
from clap_detector import ClapDetector
from normalizer import ASRNormalizer
from transcriber import is_hallucination, crop_to_speech
from wake_detectors import EnergyFallbackDetector
from voice_worker import VoiceWorker


class TestAudioDevicesAndResampler(unittest.TestCase):
    def test_resampler_identity(self):
        resampler = AudioResampler(src_rate=16000, src_channels=1, target_rate=16000)
        data = np.array([0.1, 0.2, 0.3, 0.4], dtype=np.float32)
        out = resampler.resample(data)
        np.testing.assert_array_almost_equal(out, data)

    def test_resampler_48k_to_16k(self):
        resampler = AudioResampler(src_rate=48000, src_channels=1, target_rate=16000)
        # 480 amostras em 48kHz = 10ms -> deve virar 160 amostras em 16kHz
        data = np.sin(np.linspace(0, 2 * np.pi * 10, 480)).astype(np.float32)
        out = resampler.resample(data)
        self.assertEqual(len(out), 160)

    def test_resampler_stereo_downmix(self):
        resampler = AudioResampler(src_rate=16000, src_channels=2, target_rate=16000)
        stereo = np.array([[0.2, 0.4], [0.6, 0.8]], dtype=np.float32)
        out = resampler.resample(stereo)
        self.assertEqual(len(out), 2)
        self.assertAlmostEqual(out[0], 0.3, places=5)
        self.assertAlmostEqual(out[1], 0.7, places=5)


class TestClapDetector(unittest.TestCase):
    def setUp(self):
        self.detector = ClapDetector(
            min_peak=0.05,
            peak_over_floor=5.0,
            quiet_before=0.10,
            decay_to=0.35,
            decay_ms=130,
            give_up_ms=260,
            cooldown_ms=500,
        )

    def test_silent_frames_do_not_trigger_clap(self):
        silence = np.zeros(512, dtype=np.float32)
        for _ in range(15):
            self.assertFalse(self.detector.process_frame(silence))

    def test_sustained_loud_noise_does_not_trigger_clap(self):
        # Ruído contínuo alto (ex: fala ou música) não decai rapidamente
        noise = np.full(512, 0.25, dtype=np.float32)
        detected = False
        for _ in range(10):
            if self.detector.process_frame(noise):
                detected = True
        self.assertFalse(detected)

    def test_sharp_clap_transient_triggers_detection(self):
        silence = np.full(512, 0.005, dtype=np.float32)
        # Pré-condição: silêncio calmo
        for _ in range(6):
            self.detector.process_frame(silence)

        # Pico súbito (palma: ataque instantâneo)
        spike = np.full(512, 0.40, dtype=np.float32)
        self.detector.process_frame(spike)

        # Decaimento rápido para silêncio
        decay = np.full(512, 0.02, dtype=np.float32)
        detected = self.detector.process_frame(decay)
        self.assertTrue(detected)


class TestASRNormalizer(unittest.TestCase):
    def test_strip_wake_word_hey_jarvis(self):
        has_wake, cmd = ASRNormalizer.strip_wake_word("Hey Jarvis, que horas são?")
        self.assertTrue(has_wake)
        self.assertEqual(cmd, "que horas são?")

    def test_strip_wake_word_jarvis_direct(self):
        has_wake, cmd = ASRNormalizer.strip_wake_word("Jarvis abra o painel")
        self.assertTrue(has_wake)
        self.assertEqual(cmd, "abra o painel")

    def test_strip_wake_word_ei_jarvis(self):
        has_wake, cmd = ASRNormalizer.strip_wake_word("Ei Jarvis qual a previsão do tempo")
        self.assertTrue(has_wake)
        self.assertEqual(cmd, "qual a previsão do tempo")

    def test_strip_wake_word_none(self):
        has_wake, cmd = ASRNormalizer.strip_wake_word("Bom dia a todos")
        self.assertFalse(has_wake)
        self.assertEqual(cmd, "Bom dia a todos")

    def test_phonetic_replacements(self):
        res = ASRNormalizer.normalize_transcript("por favor abra o cromo e me diga que hora eh")
        self.assertIn("abra o chrome", res)
        self.assertIn("que horas são", res)


class TestHallucinationAndSpeechCrop(unittest.TestCase):
    def test_detects_cyclic_hallucination(self):
        rep = "obrigado obrigado obrigado obrigado obrigado obrigado"
        self.assertTrue(is_hallucination(rep))

    def test_normal_text_is_not_hallucination(self):
        normal = "JARVIS por favor verifique o status do sistema e me responda com brevidade"
        self.assertFalse(is_hallucination(normal))

    def test_crop_to_speech(self):
        audio = np.zeros(16000, dtype=np.float32)
        audio[4000:8000] = 0.5  # fala entre 4000 e 8000
        timestamps = [{"start": 4000, "end": 8000}]
        cropped = crop_to_speech(audio, timestamps, sample_rate=16000, padding_ms=100)
        self.assertGreater(len(cropped), 3000)
        self.assertLess(len(cropped), 16000)


class TestEnergyFallbackDetector(unittest.TestCase):
    def test_energy_fallback_triggers_on_voice(self):
        detector = EnergyFallbackDetector(energy_threshold=0.10)
        silence = np.zeros(512, dtype=np.int16)
        self.assertFalse(detector.process_frame(silence))

        loud = np.full(512, 10000, dtype=np.int16)
        self.assertTrue(detector.process_frame(loud))



class TestVoiceWorkerWakeModes(unittest.TestCase):
    class StubWakeDetector:
        name = "stub_wake"

        def __init__(self, result=False):
            self.result = result
            self.calls = 0
            self.resets = 0

        def process_frame(self, frame):
            self.calls += 1
            return self.result

        def reset(self):
            self.resets += 1

    class StubClapDetector:
        def __init__(self, result=False):
            self.result = result
            self.calls = 0

        def process_frame(self, frame):
            self.calls += 1
            return self.result

    def make_worker(self, wake_result=False, clap_result=False):
        import collections
        worker = VoiceWorker.__new__(VoiceWorker)
        worker.mode = "waking"
        worker.config = {"engine": {"wake_word": "jarvis"}, "clap": {"enabled": True}}
        worker.wake_detector = self.StubWakeDetector(wake_result)
        worker.clap_detector = self.StubClapDetector(clap_result)
        worker.speech_buffer = []
        worker.preroll_buffer = collections.deque(maxlen=10)
        worker.speech_started = False
        worker.listening_start_time = 0.0
        worker.last_speech_time = 0.0
        worker._noise_floor = 0.002
        worker._min_speech_rms_floor = 0.005
        events = []
        worker.send_event = lambda event, **kwargs: events.append((event, kwargs))
        return worker, events

    def test_preroll_buffer_preserves_audio_before_wake(self):
        worker, events = self.make_worker(wake_result=False)
        chunk1 = np.ones(800, dtype=np.float32) * 0.01
        worker._process_audio_chunk(chunk1)
        self.assertEqual(len(worker.preroll_buffer), 1)

        # Agora detecta wake
        worker.wake_detector.result = True
        chunk2 = np.ones(800, dtype=np.float32) * 0.02
        worker._process_audio_chunk(chunk2)

        self.assertEqual(worker.mode, "listening")
        self.assertEqual(len(worker.speech_buffer), 2)
        self.assertTrue(worker.speech_started)

    def test_adaptive_vad_detects_low_voice_and_silence(self):
        worker, events = self.make_worker(wake_result=True)
        worker._process_audio_chunk(np.zeros(800, dtype=np.float32))

        # Fala baixa (RMS ~0.008) deve ser detectada acima do limiar adaptativo
        low_voice = np.ones(800, dtype=np.float32) * 0.008
        worker._process_audio_chunk(low_voice)
        self.assertTrue(worker.speech_started)

    def test_vosk_matches_phonetic_variations(self):
        from wake_detectors import VoskWakeDetector
        detector = VoskWakeDetector.__new__(VoskWakeDetector)
        detector._wake_word = "jarvis"
        self.assertTrue(detector._is_match("já visto que horas são"))
        self.assertTrue(detector._is_match("já disse que horas são"))
        self.assertTrue(detector._is_match("aves"))
        self.assertTrue(detector._is_match("ei jarvis"))
        self.assertTrue(detector._is_match("alex a que horas são"))
        self.assertFalse(detector._is_match("bom dia senhor"))

    def test_wake_word_is_checked_while_waking(self):
        worker, events = self.make_worker(wake_result=True)
        worker._process_audio_chunk(np.zeros(512, dtype=np.float32))

        self.assertEqual(worker.mode, "listening")
        self.assertEqual(worker.wake_detector.calls, 1)
        self.assertEqual(worker.clap_detector.calls, 1)
        self.assertEqual(events[0][0], "wake_detected")

    def test_clap_is_checked_in_parallel_as_wake_alternative(self):
        worker, events = self.make_worker(wake_result=False, clap_result=True)
        worker._process_audio_chunk(np.zeros(512, dtype=np.float32))

        self.assertEqual(worker.mode, "listening")
        self.assertEqual(worker.wake_detector.calls, 1)
        self.assertEqual(worker.clap_detector.calls, 1)
        self.assertEqual(events[0][0], "clap_detected")

    def test_empty_capture_rearms_wake_detector(self):
        worker, events = self.make_worker()
        worker.mode = "listening"
        worker._finish_listening_and_transcribe()

        self.assertEqual(worker.mode, "waking")
        self.assertEqual(worker.wake_detector.resets, 1)
        self.assertEqual(events[0][0], "listening_ended")

    def test_transcription_rearms_wake_detector(self):
        from types import SimpleNamespace

        worker, events = self.make_worker()
        worker.mode = "listening"
        worker.speech_buffer = [np.ones(16000, dtype=np.float32)]
        worker.transcriber = type(
            "StubTranscriber",
            (),
            {
                "transcribe": lambda _self, _audio: SimpleNamespace(
                    text="Olá",
                    command="Olá",
                    has_wake_word=False,
                    duration_sec=1.0,
                    inference_time_ms=10,
                    is_speech_detected=True,
                )
            },
        )()

        worker._finish_listening_and_transcribe()

        self.assertEqual(worker.mode, "waking")
        self.assertEqual(worker.wake_detector.resets, 1)
        self.assertTrue(any(event[0] == "transcription" for event in events))

if __name__ == "__main__":
    unittest.main()
