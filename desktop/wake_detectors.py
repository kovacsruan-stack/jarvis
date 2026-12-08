# desktop/wake_detectors.py
"""Detectores de palavra de ativação (Wake Word) intercambiáveis para o JARVIS Desktop."""
from __future__ import annotations

import json
import logging
import time
import unicodedata
from abc import ABC, abstractmethod
from collections import deque
from difflib import SequenceMatcher
from pathlib import Path
from typing import Any, ClassVar

import numpy as np

LOGGER = logging.getLogger(__name__)


def _normalize_wake_text(text: str) -> str:
    nfkd = unicodedata.normalize("NFKD", str(text or ""))
    ascii_text = "".join(ch for ch in nfkd if not unicodedata.combining(ch))
    cleaned = "".join(ch if ch.isalnum() or ch.isspace() else " " for ch in ascii_text.casefold())
    return " ".join(cleaned.split())


class WakeWordMatcher:
    """Adaptador local de correspondência de wake word (Alexa, Jarvis, Both ou Custom).

    - 100% local (sem servidores da Amazon ou conta Alexa).
    - Redução de falsos positivos com correspondência por perfil, sensibilidade e cooldown.
    - Histórico técnico em memória sem armazenar áudio bruto.
    """

    ALEXA_PHRASES = ("ei alexa", "hey alexa", "ola alexa", "oi alexa", "ok alexa")
    ALEXA_WORDS: ClassVar[set[str]] = {"alexa", "alecsa", "aleksa", "alexia", "alessa"}
    ALEXA_FALSE_POSITIVES: ClassVar[set[str]] = {"alexandre", "alexandra", "alerta", "alegre", "alegria", "eleicao", "alergia"}

    JARVIS_PHRASES = ("hey jarvis", "ei jarvis", "ola jarvis", "oi jarvis", "ok jarvis")
    JARVIS_WORDS: ClassVar[set[str]] = {"jarvis", "jarve", "jervis", "djarvis", "iarvis", "jarviss"}
    JARVIS_FALSE_POSITIVES: ClassVar[set[str]] = {"jardim", "servico", "aves", "chaves", "arvores", "visto"}

    def __init__(
        self,
        wake_word: str = "both",
        sensitivity: float = 0.75,
        cooldown_ms: int = 1200,
        max_history: int = 50,
    ) -> None:
        self._wake_word = "both"
        self._sensitivity = 0.75
        self._cooldown_ms = max(0, int(cooldown_ms))
        self._last_trigger_monotonic = 0.0
        self._history: deque[dict[str, Any]] = deque(maxlen=max(10, int(max_history)))
        self._detections_count = 0
        self._rejected_false_positives = 0
        self.configure(wake_word=wake_word, sensitivity=sensitivity)

    @property
    def wake_word(self) -> str:
        return self._wake_word

    @property
    def sensitivity(self) -> float:
        return self._sensitivity

    def configure(self, wake_word: str | None = None, sensitivity: float | None = None) -> dict[str, Any]:
        if wake_word is not None:
            clean = _normalize_wake_text(wake_word)
            if not clean or len(clean) > 40:
                raise ValueError("wake_word deve conter de 1 a 40 caracteres válidos.")
            self._wake_word = clean
        if sensitivity is not None:
            val = float(sensitivity)
            if not 0.1 <= val <= 1.0:
                raise ValueError("sensitivity deve estar entre 0.1 e 1.0.")
            self._sensitivity = round(val, 2)
        return {"wake_word": self._wake_word, "sensitivity": self._sensitivity}

    def _fuzzy_threshold(self) -> float:
        # Sensibilidade 1.0 -> threshold 0.72 (mais permissivo); 0.1 -> 0.96 (muito estrito)
        return round(0.98 - (self._sensitivity * 0.24), 3)

    def _record_event(
        self,
        matched_text: str,
        confidence: float,
        latency_ms: float,
        accepted: bool,
        reason: str = "",
    ) -> None:
        self._history.append({
            "timestamp": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
            "wake_word": self._wake_word,
            "matched_text": matched_text[:80],
            "confidence": round(confidence, 3),
            "latency_ms": round(latency_ms, 3),
            "accepted": accepted,
            "reason": reason,
        })

    def match(self, text: str, *, respect_cooldown: bool = True) -> dict[str, Any]:
        t0 = time.perf_counter()
        norm = _normalize_wake_text(text)
        if not norm:
            return {"matched": False, "confidence": 0.0, "reason": "empty"}

        now = time.monotonic()
        if respect_cooldown and self._last_trigger_monotonic > 0:
            elapsed_ms = (now - self._last_trigger_monotonic) * 1000.0
            if elapsed_ms < self._cooldown_ms:
                return {"matched": False, "confidence": 0.0, "reason": "cooldown_active"}

        tokens = norm.split()
        mode = self._wake_word
        phrases: tuple[str, ...] = ()
        exact_words: set[str] = set()
        false_positives: set[str] = set()
        fuzzy_targets: list[str] = []

        if mode == "alexa":
            phrases = self.ALEXA_PHRASES
            exact_words = self.ALEXA_WORDS
            false_positives = self.ALEXA_FALSE_POSITIVES
            fuzzy_targets = ["alexa"]
        elif mode == "jarvis":
            phrases = self.JARVIS_PHRASES
            exact_words = self.JARVIS_WORDS
            false_positives = self.JARVIS_FALSE_POSITIVES
            fuzzy_targets = ["jarvis"]
        elif mode == "both":
            phrases = self.ALEXA_PHRASES + self.JARVIS_PHRASES
            exact_words = self.ALEXA_WORDS | self.JARVIS_WORDS
            false_positives = self.ALEXA_FALSE_POSITIVES | self.JARVIS_FALSE_POSITIVES
            fuzzy_targets = ["alexa", "jarvis"]
        else:
            phrases = (mode, f"ei {mode}", f"hey {mode}", f"ola {mode}", f"oi {mode}")
            exact_words = {mode}
            fuzzy_targets = [mode]

        # 1. Frase completa
        for phrase in phrases:
            if phrase in norm:
                latency = (time.perf_counter() - t0) * 1000.0
                self._last_trigger_monotonic = now
                self._detections_count += 1
                self._record_event(phrase, 1.0, latency, True, "phrase_match")
                return {"matched": True, "confidence": 1.0, "matched_token": phrase, "latency_ms": latency}

        # 2. Token exato (respeitando filtro de falsos positivos)
        for token in tokens:
            if token in false_positives:
                self._rejected_false_positives += 1
                continue
            if token in exact_words:
                latency = (time.perf_counter() - t0) * 1000.0
                self._last_trigger_monotonic = now
                self._detections_count += 1
                self._record_event(token, 0.96, latency, True, "exact_token")
                return {"matched": True, "confidence": 0.96, "matched_token": token, "latency_ms": latency}

        # 3. Correspondência fonética/aproximada controlada por sensibilidade
        threshold = self._fuzzy_threshold()
        best_score = 0.0
        best_token = ""
        for token in tokens:
            if len(token) < 4 or token in false_positives:
                if token in false_positives:
                    self._rejected_false_positives += 1
                continue
            for target in fuzzy_targets:
                if abs(len(token) - len(target)) > 2:
                    continue
                score = SequenceMatcher(None, token, target).ratio()
                if score > best_score:
                    best_score = score
                    best_token = token

        latency = (time.perf_counter() - t0) * 1000.0
        if best_score >= threshold:
            self._last_trigger_monotonic = now
            self._detections_count += 1
            self._record_event(best_token, best_score, latency, True, "fuzzy_match")
            return {"matched": True, "confidence": best_score, "matched_token": best_token, "latency_ms": latency}

        if best_score >= 0.55:
            self._rejected_false_positives += 1
            self._record_event(best_token, best_score, latency, False, "below_sensitivity_threshold")

        return {"matched": False, "confidence": best_score, "reason": "no_match", "latency_ms": latency}

    def get_stats(self) -> dict[str, Any]:
        return {
            "wake_word": self._wake_word,
            "sensitivity": self._sensitivity,
            "cooldown_ms": self._cooldown_ms,
            "detections_count": self._detections_count,
            "rejected_false_positives": self._rejected_false_positives,
            "recent_detections": list(self._history)[-10:],
        }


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
    """Detector de wake word usando Vosk PT-BR local com suporte a Alexa, Jarvis ou palavra personalizada."""

    def __init__(
        self,
        model_path: Path | str,
        wake_word: str = "both",
        sample_rate: int = 16000,
        sensitivity: float = 0.75,
        cooldown_ms: int = 1200,
    ) -> None:
        from vosk import KaldiRecognizer, Model, SetLogLevel

        SetLogLevel(-1)
        p = Path(model_path)
        if not p.is_dir():
            raise FileNotFoundError(f"Modelo Vosk não encontrado em: {p}")

        self._matcher = WakeWordMatcher(
            wake_word=wake_word,
            sensitivity=sensitivity,
            cooldown_ms=cooldown_ms,
        )
        self._wake_word = self._matcher.wake_word
        self._sample_rate = sample_rate
        self._model = Model(str(p))
        self._recognizer = KaldiRecognizer(self._model, sample_rate)
        LOGGER.info(
            "[VOICE] wake_detector_active: name=vosk, model=%s, wake_word=%s, sensitivity=%.2f",
            p.name,
            self._matcher.wake_word,
            self._matcher.sensitivity,
        )

    @property
    def name(self) -> str:
        return "vosk"

    def set_wake_word(self, wake_word: str, sensitivity: float | None = None) -> dict[str, Any]:
        res = self._matcher.configure(wake_word=wake_word, sensitivity=sensitivity)
        self._wake_word = self._matcher.wake_word
        self.reset()
        return res

    def get_detection_stats(self) -> dict[str, Any]:
        return self._matcher.get_stats()

    def _is_match(self, text: str) -> bool:
        return bool(self._matcher.match(text).get("matched"))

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
    """Detector ONNX local para Alexa e Hey Jarvis em inglês."""

    CHUNK_SIZE = 1280

    def __init__(self, wake_word: str = "alexa", threshold: float = 0.50,
                 model_path: Path | str | None = None, cooldown_ms: int = 1200) -> None:
        from openwakeword.model import Model
        normalized = _normalize_wake_text(wake_word)
        if not normalized:
            raise ValueError("wake_word inválida para OpenWakeWord.")
        self._wake_word = normalized
        self._model_path = Path(model_path).expanduser() if model_path else None
        if self._model_path is not None and not self._model_path.is_file():
            raise FileNotFoundError(f"Modelo OpenWakeWord não encontrado: {self._model_path}")
        self._threshold = max(0.1, min(float(threshold), 0.99))
        self._cooldown_ms = max(0, int(cooldown_ms))
        self._last_detection = 0.0
        self._buffer = np.empty(0, dtype=np.int16)
        self._detections_count = 0
        self._model = self._create_model(Model, normalized)
        self._model_keys = tuple(self._model.models) or (normalized,)
        LOGGER.info("OpenWakeWord ativo (modelos=%s).", ",".join(self._model_keys))

    def _model_names(self, wake_word: str) -> list[str]:
        if self._model_path is not None:
            return [str(self._model_path)]
        if wake_word == "both":
            return ["alexa", "hey_jarvis"]
        if wake_word == "jarvis":
            return ["hey_jarvis"]
        return [wake_word]

    def _create_model(self, model_class: Any, wake_word: str) -> Any:
        return model_class(wakeword_models=self._model_names(wake_word), inference_framework="onnx")

    @property
    def name(self) -> str:
        return "openwakeword"

    def set_wake_word(self, wake_word: str, sensitivity: float | None = None) -> dict[str, Any]:
        normalized = _normalize_wake_text(wake_word)
        if not normalized:
            raise ValueError("wake_word inválida.")
        if normalized != self._wake_word:
            from openwakeword.model import Model
            self._model = self._create_model(Model, normalized)
            self._model_keys = tuple(self._model.models) or (normalized,)
            self._wake_word = normalized
            self.reset()
        if sensitivity is not None:
            value = float(sensitivity)
            if not 0.1 <= value <= 1.0:
                raise ValueError("sensitivity deve estar entre 0.1 e 1.0.")
            self._threshold = round(max(0.1, min(0.95, 0.90 - value * 0.55)), 3)
        return {"wake_word": self._wake_word, "threshold": self._threshold}

    def get_detection_stats(self) -> dict[str, Any]:
        return {
            "wake_word": self._wake_word,
            "engine": self.name,
            "models": list(self._model_keys),
            "threshold": self._threshold,
            "cooldown_ms": self._cooldown_ms,
            "detections_count": self._detections_count,
            "buffered_samples": int(self._buffer.size),
        }

    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        if frame_pcm16.size == 0:
            return False
        frame = np.asarray(frame_pcm16, dtype=np.int16).reshape(-1)
        if frame.size > 16000:
            frame = frame[-16000:]
        combined = np.concatenate((self._buffer, frame))
        offset = 0
        detected = False
        now = time.monotonic()
        while combined.size - offset >= self.CHUNK_SIZE:
            prediction = self._model.predict(combined[offset:offset + self.CHUNK_SIZE])
            score = max((float(prediction.get(key, 0.0)) for key in self._model_keys), default=0.0)
            offset += self.CHUNK_SIZE
            if score >= self._threshold and (
                self._last_detection == 0.0
                or (now - self._last_detection) * 1000.0 >= self._cooldown_ms
            ):
                detected = True
                self._last_detection = now
                self._detections_count += 1
        self._buffer = combined[offset:].copy()
        return detected

    def reset(self) -> None:
        self._buffer = np.empty(0, dtype=np.int16)
        try:
            self._model.reset()
        except Exception:
            LOGGER.debug("OpenWakeWord reset indisponível.", exc_info=True)


class HybridWakeDetector(WakeDetectorBase):
    """Combina Vosk PT-BR e OpenWakeWord EN, mantendo tudo local."""

    def __init__(self, vosk_model_path: Path | str, wake_word: str = "both",
                 sensitivity: float = 0.75, threshold: float = 0.50,
                 cooldown_ms: int = 1200) -> None:
        self._vosk = VoskWakeDetector(
            model_path=vosk_model_path,
            wake_word=wake_word,
            sensitivity=sensitivity,
            cooldown_ms=cooldown_ms,
        )
        self._english = OpenWakeWordDetector(wake_word, threshold, cooldown_ms=cooldown_ms)

    @property
    def name(self) -> str:
        return "hybrid_vosk_openwakeword"

    def process_frame(self, frame_pcm16: np.ndarray) -> bool:
        return self._english.process_frame(frame_pcm16) or self._vosk.process_frame(frame_pcm16)

    def reset(self) -> None:
        self._english.reset()
        self._vosk.reset()

    def set_wake_word(self, wake_word: str, sensitivity: float | None = None) -> dict[str, Any]:
        result = self._vosk.set_wake_word(wake_word, sensitivity)
        self._english.set_wake_word(wake_word, sensitivity)
        return result

    def get_detection_stats(self) -> dict[str, Any]:
        return {
            "wake_word": self._vosk._wake_word,
            "vosk": self._vosk.get_detection_stats(),
            "openwakeword": self._english.get_detection_stats(),
        }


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
    """Seleciona o detector local sem trocar silenciosamente o modo Alexa/JARVIS."""
    engine_cfg = config.get("engine", {})
    preferred = str(engine_cfg.get("wake_detector", "vosk")).lower()
    wake_word = str(engine_cfg.get("wake_word", "both")).lower()
    sensitivity = float(engine_cfg.get("wake_word_sensitivity", 0.75))
    cooldown_ms = int(engine_cfg.get("wake_word_cooldown_ms", 1200))

    if preferred == "hybrid":
        vosk_path = engine_cfg.get("vosk_model_path")
        if vosk_path and Path(vosk_path).is_dir():
            try:
                return HybridWakeDetector(
                    vosk_model_path=vosk_path,
                    wake_word=wake_word,
                    sensitivity=sensitivity,
                    threshold=float(engine_cfg.get("openwakeword_threshold", 0.50)),
                    cooldown_ms=cooldown_ms,
                )
            except (ImportError, OSError, RuntimeError, ValueError) as exc:
                LOGGER.warning("Falha ao inicializar detector híbrido (%s); avaliando Vosk.", exc)

    if preferred == "openwakeword":
        model_path = engine_cfg.get("openwakeword_model_path")
        if wake_word == "alexa" or model_path:
            try:
                return OpenWakeWordDetector(
                    wake_word=wake_word,
                    threshold=float(engine_cfg.get("openwakeword_threshold", 0.50)),
                    model_path=model_path,
                    cooldown_ms=cooldown_ms,
                )
            except (ImportError, OSError, RuntimeError, ValueError) as exc:
                LOGGER.warning("Falha ao inicializar OpenWakeWord (%s); avaliando Vosk.", exc)
        else:
            LOGGER.info("OpenWakeWord sem modelo JARVIS: mantendo reconhecimento Alexa/JARVIS com Vosk.")

    if preferred in ("vosk", "openwakeword"):
        vosk_path = engine_cfg.get("vosk_model_path")
        if vosk_path and Path(vosk_path).is_dir():
            try:
                return VoskWakeDetector(
                    model_path=vosk_path,
                    wake_word=wake_word,
                    sensitivity=sensitivity,
                    cooldown_ms=cooldown_ms,
                )
            except (ImportError, OSError, RuntimeError, ValueError) as exc:
                LOGGER.warning("Falha ao inicializar Vosk (%s).", exc)

    LOGGER.info("Usando EnergyFallbackDetector.")
    return EnergyFallbackDetector()
