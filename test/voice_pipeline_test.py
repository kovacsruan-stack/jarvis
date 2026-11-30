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


if __name__ == "__main__":
    unittest.main()
