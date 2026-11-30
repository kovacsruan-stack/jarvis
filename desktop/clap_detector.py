# desktop/clap_detector.py
"""Detector de palmas acústico local de alta precisão para o JARVIS Desktop."""
from __future__ import annotations

import collections
import time
import numpy as np


class ClapDetector:
    """Detecta palmas com base em transientes abruptos de subida instantânea e decaimento rápido."""

    def __init__(
        self,
        min_peak: float = 0.055,
        peak_over_floor: float = 7.0,
        quiet_before: float = 0.16,
        decay_to: float = 0.35,
        decay_ms: int = 130,
        give_up_ms: int = 260,
        cooldown_ms: int = 1200,
    ) -> None:
        self.min_peak = min_peak
        self.peak_over_floor = peak_over_floor
        self.quiet_before = quiet_before
        self.decay_to = decay_to
        self.decay_sec = decay_ms / 1000.0
        self.give_up_sec = give_up_ms / 1000.0
        self.cooldown_sec = cooldown_ms / 1000.0

        self.history: collections.deque[float] = collections.deque(maxlen=20)
        self.floor = 0.01
        self.candidate: dict[str, float] | None = None
        self.last_clap_time = 0.0

    def process_frame(self, frame_float32: np.ndarray) -> bool:
        """Processa um bloco de áudio float32 [-1.0, 1.0] (geralmente ~512 a 1024 amostras)."""
        if frame_float32.size == 0:
            return False

        now = time.monotonic()
        if now - self.last_clap_time < self.cooldown_sec:
            return False

        rms = float(np.sqrt(np.mean(frame_float32 ** 2)))

        # Atualiza média móvel lenta do ruído de fundo
        self.floor = self.floor * 0.95 + rms * 0.05
        self.history.append(rms)

        # 1. Se estamos examinando um candidato a palma
        if self.candidate is not None:
            age = now - self.candidate["at"]
            if rms <= self.candidate["peak"] * self.decay_to:
                # Decaiu rapidamente dentro do tempo limite -> Palma confirmada!
                self.candidate = None
                self.last_clap_time = now
                self.history.clear()
                return True

            if age > self.decay_sec:
                # Não decaiu rápido o suficiente (som contínuo, fala ou música)
                self.candidate = None

            return False

        # 2. Busca por candidato a início de palma
        if rms >= self.floor * self.peak_over_floor and rms >= self.min_peak:
            # Verifica se os frames anteriores estavam em silêncio relativo
            if len(self.history) >= 5:
                # Pega os 5 frames antes do salto atual
                recent = list(self.history)[-5:-1]
                quiet = max(recent) if recent else 0.0
                if quiet <= self.quiet_before:
                    self.candidate = {"at": now, "peak": rms}

        return False

    def reset(self) -> None:
        self.candidate = None
        self.history.clear()
        self.floor = 0.01
