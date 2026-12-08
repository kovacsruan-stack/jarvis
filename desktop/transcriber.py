# desktop/transcriber.py
"""Pipeline de transcrição local Faster-Whisper otimizado para o JARVIS Desktop."""
from __future__ import annotations

import logging
import time
from collections import Counter
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np
from faster_whisper import WhisperModel
from faster_whisper.vad import VadOptions, get_speech_timestamps

from normalizer import ASRNormalizer

LOGGER = logging.getLogger(__name__)


def crop_to_speech(
    audio: np.ndarray,
    timestamps: list[dict[str, int]],
    sample_rate: int = 16000,
    padding_ms: int = 280,
) -> np.ndarray:
    """Mantém apenas as regiões de voz detectadas com margem de contexto."""
    if audio.size == 0 or not timestamps:
        return audio
    padding = max(0, int(sample_rate * padding_ms / 1000))
    start = min(max(0, int(item.get("start", 0))) for item in timestamps)
    end = max(min(len(audio), int(item.get("end", len(audio)))) for item in timestamps)
    start = max(0, start - padding)
    end = min(len(audio), end + padding)
    if end <= start:
        return audio
    return np.ascontiguousarray(audio[start:end], dtype=np.float32)


def is_hallucination(text: str) -> bool:
    """Detecta padrões degenerativos de repetição cíclica gerados pelo Whisper sob ruído ou silêncio."""
    if not text:
        return False
    tokens = text.lower().split()
    if len(tokens) >= 4:
        for n in (1, 2, 3, 4):
            ngrams = [tuple(tokens[i : i + n]) for i in range(len(tokens) - n + 1)]
            if ngrams:
                _, count = Counter(ngrams).most_common(1)[0]
                if count >= 4:
                    return True
    return False


@dataclass
class TranscriptionResult:
    text: str
    command: str
    has_wake_word: bool
    raw_text: str
    duration_sec: float
    inference_time_ms: int
    is_speech_detected: bool
    detected_language: str = "unknown"


class LocalTranscriber:
    """Transcritor Faster-Whisper com pós-processamento e extração de comandos."""

    # Idioma fixo: o JARVIS opera exclusivamente em português brasileiro.
    DEFAULT_PROMPT = (
        "JARVIS, Jarvis, Alexa. Assistente pessoal em portugues brasileiro. "
        "Comandos comuns: que horas sao, abra o Google Chrome, abra a calculadora, "
        "abra o bloco de notas, abrir arquivos. Transcreva somente em portugues brasileiro."
    )

    def __init__(
        self,
        model_path: Path | str,
        device: str = "cpu",
        compute_type: str = "int8",
        cpu_threads: int = 4,
    ) -> None:
        p = Path(model_path)
        if not p.is_dir():
            raise FileNotFoundError(f"Modelo Faster-Whisper não encontrado em: {p}")

        self._model = WhisperModel(
            str(p),
            device=device,
            compute_type=compute_type,
            cpu_threads=max(1, min(cpu_threads, 8)),
        )
        self._vad_options = VadOptions(threshold=0.25, min_speech_duration_ms=140)
        self._normalizer = ASRNormalizer()
        LOGGER.info("Faster-Whisper inicializado: %s (device=%s, compute=%s)", p.name, device, compute_type)

    def transcribe(self, audio_16k: np.ndarray) -> TranscriptionResult:
        """Executa VAD, corte de silêncio e decodificação Whisper otimizada."""
        t0 = time.perf_counter()
        dur_sec = len(audio_16k) / 16000.0 if len(audio_16k) > 0 else 0.0

        if len(audio_16k) == 0:
            return TranscriptionResult("", "", False, "", 0.0, 0, False)

        # 1. Normalização de pico para sensibilidade consistente no VAD (suporte a voz baixa)
        peak = float(np.max(np.abs(audio_16k)))
        norm_audio = (audio_16k / peak) if peak > 0.001 else audio_16k

        # 2. VAD
        speech_ts = get_speech_timestamps(norm_audio, vad_options=self._vad_options)
        if not speech_ts:
            inference_ms = int((time.perf_counter() - t0) * 1000)
            return TranscriptionResult("", "", False, "", dur_sec, inference_ms, False)

        # 3. Corte nas fronteiras da fala
        speech_audio = crop_to_speech(audio_16k, speech_ts, sample_rate=16000, padding_ms=280)
        if len(speech_audio) < 4000:  # Menos de 250ms de voz
            inference_ms = int((time.perf_counter() - t0) * 1000)
            return TranscriptionResult("", "", False, "", dur_sec, inference_ms, False)

        # 4. Decodificação Faster-Whisper
        segments, transcription_info = self._model.transcribe(
            speech_audio,
            language="pt",
            initial_prompt=self.DEFAULT_PROMPT,
            beam_size=1,
            condition_on_previous_text=False,
            vad_filter=False,
            no_speech_threshold=0.60,
            repetition_penalty=1.08,
            temperature=0.0,
        )

        parts = [seg.text.strip() for seg in segments if seg.no_speech_prob < 0.75]
        raw_text = " ".join(part for part in parts if part).strip()

        if is_hallucination(raw_text):
            LOGGER.warning("Alucinação descartada: %r", raw_text)
            inference_ms = int((time.perf_counter() - t0) * 1000)
            return TranscriptionResult("", "", False, raw_text, dur_sec, inference_ms, True)

        # 5. Normalização e extração de wake word
        normalized = self._normalizer.normalize_transcript(raw_text)
        has_wake, command = self._normalizer.strip_wake_word(normalized)
        inference_ms = int((time.perf_counter() - t0) * 1000)

        return TranscriptionResult(
            text=normalized,
            command=command if has_wake else normalized,
            has_wake_word=has_wake,
            raw_text=raw_text,
            duration_sec=dur_sec,
            inference_time_ms=inference_ms,
            is_speech_detected=True,
            detected_language=str(getattr(transcription_info, "language", "unknown") or "unknown"),
        )
