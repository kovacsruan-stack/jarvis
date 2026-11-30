# desktop/wake_detectors.py
"""Detectores de palavra de ativação (Wake Word) intercambiáveis para o JARVIS Desktop."""
from __future__ import annotations

import json
import logging
from abc import ABC, abstractmethod
from pathlib import Path

import numpy as np

LOGGER = logging.getLogger(__name__)


class WakeDetectorBase(ABC):
    """Interface abstrata padronizada para detectores de wake word."""

    @property
    @abstractmethod
    def name(self) -> str:
        """Identificador do motor."""

    @abstractmethod
    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        """Processa um bloco PCM 16kHz mono int16 e retorna True se a wake word for detectada."""

    @abstractmethod
    def reset(self) -> None:
        """Limpa estados internos e buffers."""


class VoskWakeDetector(WakeDetectorBase):
    """Detector de wake word usando Vosk PT-BR local com suporte a variações fonéticas."""

    CANDIDATE_PHRASES = (
        "já visto",
        "já vi",
        "já disse",
        "hey jarvis",
        "ei jarvis",
        "olá jarvis",
        "ola jarvis",
        "oi jarvis",
        "ei alexa",
        "hey alexa",
    )
    CANDIDATE_WORDS = {
        "jarvis",
        "jarve",
        "jervis",
        "djarvis",
        "iárvis",
        "iaves",
        "aves",
        "chaves",
        "árvores",
        "jardim",
        "visto",
        "serviço",
        "servis",
        "iavis",
        "alexa",
        "alex",
        "alessa",
        "alexia",
    }

    def __init__(
        self,
        model_path: Path | str,
        wake_word: str = "jarvis",
        sample_rate: int = 16000,
    ) -> None:
        from vosk import KaldiRecognizer, Model, SetLogLevel

        SetLogLevel(-1)
        p = Path(model_path)
        if not p.is_dir():
            raise FileNotFoundError(f"Modelo Vosk não encontrado em: {p}")

        self._wake_word = wake_word.strip().casefold()
        self._sample_rate = sample_rate
        self._model = Model(str(p))
        self._recognizer = KaldiRecognizer(self._model, sample_rate)
        LOGGER.info("[VOICE] wake_detector_active: name=vosk, model=%s, wake_word=%s", p.name, self._wake_word)

    @property
    def name(self) -> str:
        return "vosk"

    def _is_match(self, text: str) -> bool:
        clean = text.strip().casefold()
        if not clean:
            return False
        for phrase in self.CANDIDATE_PHRASES:
            if phrase in clean:
                return True
        tokens = clean.split()
        for t in tokens:
            if t in self.CANDIDATE_WORDS or self._wake_word in t:
                return True
        return False

    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        if frame_pcm16.size == 0:
            return False

        raw_bytes = frame_pcm16.tobytes()
        if self._recognizer.AcceptWaveform(raw_bytes):
            res = json.loads(self._recognizer.Result() or "{}")
            text = res.get("text", "")
            if self._is_match(text):
                self.reset()
                return True
        else:
            partial = json.loads(self._recognizer.PartialResult() or "{}")
            text = partial.get("partial", "")
            if self._is_match(text):
                self.reset()
                return True

        return False

    def reset(self) -> None:
        self._recognizer.Reset()


class OpenWakeWordDetector(WakeDetectorBase):
    """Detector de wake word de alta precisão baseado em openWakeWord ONNX."""

    def __init__(
        self,
        wake_word: str = "alexa",
        threshold: float = 0.50,
        model_path: Path | str | None = None,
    ) -> None:
        from openwakeword.model import Model

        self._wake_word = wake_word.strip().casefold()
        self._threshold = max(0.1, min(float(threshold), 0.99))
        self._buffer: list[int] = []

        models = [str(model_path)] if model_path else [self._wake_word]
        self._model = Model(wakeword_models=models, inference_framework="onnx")
        self._model_key = list(self._model.models.keys())[0] if self._model.models else self._wake_word
        LOGGER.info("OpenWakeWord Detector inicializado (modelo=%s, threshold=%.2f).", self._model_key, self._threshold)

    @property
    def name(self) -> str:
        return "openwakeword"

    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        if frame_pcm16.size == 0:
            return False

        self._buffer.extend(frame_pcm16.tolist())
        CHUNK_SIZE = 1280
        detected = False

        while len(self._buffer) >= CHUNK_SIZE:
            chunk = np.array(self._buffer[:CHUNK_SIZE], dtype=np.int16)
            self._buffer = self._buffer[CHUNK_SIZE:]
            prediction = self._model.predict(chunk)
            score = prediction.get(self._model_key, 0.0)
            if score >= self._threshold:
                detected = True

        return detected

    def reset(self) -> None:
        self._buffer.clear()
        try:
            self._model.reset()
        except Exception:
            pass


class EnergyFallbackDetector(WakeDetectorBase):
    """Detector de fallback baseado em energia vocal súbita para ambientes sem modelos instalados."""

    def __init__(self, energy_threshold: float = 0.15) -> None:
        self._threshold = energy_threshold

    @property
    def name(self) -> str:
        return "energy_fallback"

    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        if frame_pcm16.size == 0:
            return False
        float_data = frame_pcm16.astype(np.float32) / 32768.0
        rms = float(np.sqrt(np.mean(float_data ** 2)))
        return rms >= self._threshold

    def reset(self) -> None:
        pass


def create_wake_detector(config: dict) -> WakeDetectorBase:
    """Instancia o detector de wake word com base na configuração com fallback seguro."""
    engine_cfg = config.get("engine", {})
    preferred = engine_cfg.get("wake_detector", "vosk").lower()

    if preferred == "vosk":
        vosk_path = engine_cfg.get("vosk_model_path")
        if vosk_path and Path(vosk_path).is_dir():
            try:
                return VoskWakeDetector(
                    model_path=vosk_path,
                    wake_word=engine_cfg.get("wake_word", "jarvis")
                )
            except Exception as e:
                LOGGER.warning("Falha ao inicializar Vosk (%s). Tentando OpenWakeWord...", e)

    if preferred in ("openwakeword", "vosk"):
        try:
            return OpenWakeWordDetector(wake_word=engine_cfg.get("wake_word", "alexa"))
        except Exception as e:
            LOGGER.warning("Falha ao inicializar OpenWakeWord (%s). Ativando fallback...", e)

    LOGGER.info("Usando EnergyFallbackDetector.")
    return EnergyFallbackDetector()
