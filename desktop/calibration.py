# desktop/calibration.py
"""Módulo de calibração acústica para o microfone do JARVIS Desktop."""
from __future__ import annotations

import logging
import time
from typing import Any

import numpy as np
import sounddevice as sd

from audio_devices import AudioDeviceConfig, AudioResampler, select_best_input_device

LOGGER = logging.getLogger(__name__)


class AcousticCalibrator:
    """Mede ruído de fundo, pico de energia e calibra sensibilidade acústica."""

    def __init__(self, device_index: int | None = None) -> None:
        self.device_cfg: AudioDeviceConfig = select_best_input_device(device_index)
        self.sample_rate = self.device_cfg.sample_rate
        self.channels = self.device_cfg.channels
        self.resampler = AudioResampler(
            src_rate=self.sample_rate,
            src_channels=self.channels,
            target_rate=16000,
        )

    def record_samples(self, duration_sec: float = 2.0) -> np.ndarray:
        """Grava áudio nativo e converte para 16kHz mono float32 [-1.0, 1.0]."""
        if self.device_cfg.index < 0:
            return np.zeros(int(duration_sec * 16000), dtype=np.float32)

        frames = int(duration_sec * self.sample_rate)
        try:
            raw = sd.rec(
                frames,
                samplerate=self.sample_rate,
                channels=self.channels,
                dtype="int16",
                device=self.device_cfg.index,
                blocking=True,
            )
            return self.resampler.resample(raw)
        except Exception as e:
            LOGGER.warning("Falha ao gravar durante calibração: %s", e)
            return np.zeros(int(duration_sec * 16000), dtype=np.float32)

    def measure_noise_floor(self, duration_sec: float = 1.5) -> dict[str, Any]:
        """Mede o nível médio de ruído ambiente e calcula limiar de sensibilidade recomendado."""
        audio = self.record_samples(duration_sec)
        if len(audio) == 0:
            return {
                "noise_rms": 0.01,
                "noise_peak": 0.02,
                "recommended_clap_peak": 0.06,
                "recommended_vad_threshold": 0.30,
            }

        rms = float(np.sqrt(np.mean(audio ** 2)))
        peak = float(np.max(np.abs(audio)))

        # Limiar de palmas: pelo menos 6x o ruído ambiente ou mínimo 0.05
        recommended_clap = max(0.05, min(0.35, rms * 7.0))
        # Limiar de VAD
        recommended_vad = max(0.20, min(0.50, rms * 5.0 + 0.15))

        return {
            "noise_rms": round(rms, 5),
            "noise_peak": round(peak, 5),
            "recommended_clap_peak": round(recommended_clap, 4),
            "recommended_vad_threshold": round(recommended_vad, 3),
            "device": self.device_cfg.name,
        }
