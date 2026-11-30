# desktop/voice_worker.py
"""Serviço autônomo de áudio, palmas, wake word e transcrição para o JARVIS Desktop.

Executado como processo filho supervisionado pelo Electron.
Comunicação exclusiva por JSON estruturado em stdin / stdout.
Logs e diagnósticos enviados exclusivamente para stderr.
"""
from __future__ import annotations

import collections
import json
import logging
import queue
import sys
import threading
import time
from pathlib import Path
from typing import Any

import numpy as np
import sounddevice as sd

# Configuração estrita de logging para stderr (nunca poluir stdout)
logging.basicConfig(
    stream=sys.stderr,
    level=logging.INFO,
    format="%(message)s",
)
LOGGER = logging.getLogger("voice_worker")

from audio_devices import (
    AudioDeviceConfig,
    AudioResampler,
    list_input_devices,
    select_best_input_device,
)
from calibration import AcousticCalibrator
from clap_detector import ClapDetector
from normalizer import ASRNormalizer
from transcriber import LocalTranscriber
from voice_config import load_voice_config
from wake_detectors import create_wake_detector


class VoiceWorker:
    """Motor central de captura de microfone, detecção de palmas, wake word e ASR."""

    def __init__(self) -> None:
        self.config = load_voice_config()
        self.mode = "waking"  # waking | listening | transcribing | deaf
        self.running = True

        self.audio_queue: queue.Queue[np.ndarray] = queue.Queue(maxsize=100)
        self.command_queue: queue.Queue[dict[str, Any]] = queue.Queue()

        # Componentes de áudio e amostragem
        self.device_cfg: AudioDeviceConfig = select_best_input_device(
            self.config.get("audio", {}).get("manual_device_index")
        )
        self.resampler = AudioResampler(
            src_rate=self.device_cfg.sample_rate,
            src_channels=self.device_cfg.channels,
            target_rate=16000,
        )

        clap_cfg = self.config.get("clap", {})
        self.clap_detector = ClapDetector(
            min_peak=clap_cfg.get("min_peak", 0.055),
            peak_over_floor=clap_cfg.get("peak_over_floor", 7.0),
            quiet_before=clap_cfg.get("quiet_before", 0.16),
            decay_to=clap_cfg.get("decay_to", 0.35),
            decay_ms=clap_cfg.get("decay_ms", 130),
            cooldown_ms=clap_cfg.get("cooldown_ms", 1200),
        )

        self.wake_detector = create_wake_detector(self.config)

        # Transcritor Faster-Whisper com Silero VAD integrado
        engine_cfg = self.config.get("engine", {})
        whisper_path = engine_cfg.get("whisper_model_path", "")
        self.transcriber: LocalTranscriber | None = None
        if whisper_path and Path(whisper_path).is_dir():
            try:
                self.transcriber = LocalTranscriber(
                    model_path=whisper_path,
                    device=engine_cfg.get("device", "cpu"),
                    compute_type=engine_cfg.get("compute_type", "int8"),
                    cpu_threads=engine_cfg.get("cpu_threads", 4),
                )
            except Exception as e:
                LOGGER.error("[VOICE] Falha ao inicializar LocalTranscriber: %s", e)

        # Buffer circular pré-ativação (~500ms para não cortar o início da fala após a wake word)
        self.preroll_buffer: collections.deque[np.ndarray] = collections.deque(maxlen=10)

        # VAD Adaptativo e Limiar Acústico
        self._noise_floor = 0.0025
        self._noise_alpha = 0.05
        self._min_speech_rms_floor = float(self.config.get("listening", {}).get("vad_threshold", 0.005))
        self.silence_timeout_sec = float(self.config.get("listening", {}).get("silence_timeout_ms", 850)) / 1000.0
        self.max_utterance_sec = float(self.config.get("listening", {}).get("max_utterance_sec", 12.0))

        # Variáveis de fala e correlação
        self.speech_buffer: list[np.ndarray] = []
        self.speech_started = False
        self.last_speech_time = 0.0
        self.listening_start_time = 0.0
        self.current_corr_id: str | None = None
        self.last_transcription: str = ""

        # Métricas e contadores de diagnóstico
        self.callbacks_received = 0
        self.frames_captured = 0
        self.chunks_processed = 0
        self.chunks_dropped = 0
        self.last_rms = 0.0
        self.max_rms = 0.0
        self.peak_max = 0.0
        self._callback_logged = False

        self.audio_stream: sd.InputStream | None = None
        self.audio_active = False
        self.audio_error: str | None = None
        self.lock = threading.Lock()

    def send_event(self, event_type: str, **kwargs: Any) -> None:
        """Envia mensagem JSON estruturada estritamente para o stdout."""
        payload = {"event": event_type, **kwargs}
        line = json.dumps(payload, ensure_ascii=False)
        try:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
        except Exception as e:
            LOGGER.error("[VOICE] Falha ao escrever no stdout: %s", e)

    def _audio_callback(
        self, indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags
    ) -> None:
        """Callback de alta velocidade chamado pelo sounddevice em thread de áudio."""
        if not self.running:
            return
        if status:
            LOGGER.debug("[VOICE] Audio stream status: %s", status)

        self.callbacks_received += 1
        self.frames_captured += frames

        if not self._callback_logged:
            self._callback_logged = True
            LOGGER.info("[VOICE] audio_callback_received: frames=%d", frames)

        try:
            # Medição de pico no buffer bruto
            peak = float(np.max(np.abs(indata)))
            if peak > self.peak_max:
                self.peak_max = peak

            # Converte áudio nativo para 16kHz mono float32
            resampled = self.resampler.resample(indata.copy())
            if resampled.size > 0:
                self.audio_queue.put_nowait(resampled)
        except queue.Full:
            self.chunks_dropped += 1
        except Exception as e:
            LOGGER.debug("[VOICE] Erro no callback de áudio: %s", e)

    def start_audio_stream(self) -> bool:
        """Inicia a captura única do microfone e registra seu estado real."""
        if self.device_cfg.index < 0:
            self.audio_active = False
            self.audio_error = "Nenhum microfone de entrada disponível."
            LOGGER.error("[VOICE] %s", self.audio_error)
            return False

        try:
            block_size = max(1, int(self.device_cfg.sample_rate * 0.05))
            self.audio_stream = sd.InputStream(
                device=self.device_cfg.index,
                samplerate=self.device_cfg.sample_rate,
                channels=self.device_cfg.channels,
                dtype="int16",
                blocksize=block_size,
                callback=self._audio_callback,
            )
            self.audio_stream.start()
            self.audio_active = True
            self.audio_error = None
            LOGGER.info(
                "[VOICE] audio_stream_started: device=%d (%s, %dHz, %d canais)",
                self.device_cfg.index,
                self.device_cfg.name,
                self.device_cfg.sample_rate,
                self.device_cfg.channels,
            )
            return True
        except Exception as exc:
            self.audio_active = False
            self.audio_error = str(exc)
            LOGGER.exception("[VOICE] Falha ao abrir stream de áudio no microfone #%d", self.device_cfg.index)
            if self.audio_stream is not None:
                try:
                    self.audio_stream.close()
                except Exception:
                    LOGGER.debug("[VOICE] Falha ao liberar stream parcial do microfone.", exc_info=True)
            self.audio_stream = None
            return False

    def stop_audio_stream(self) -> None:
        """Encerra a captura e libera o dispositivo de áudio."""
        if self.audio_stream is not None:
            try:
                self.audio_stream.stop()
                self.audio_stream.close()
            except Exception:
                LOGGER.debug("[VOICE] Erro ao fechar o stream de áudio.", exc_info=True)
            finally:
                self.audio_stream = None
        self.audio_active = False

    def stdin_reader_thread(self) -> None:
        """Lê comandos JSON enviados pelo Electron em sys.stdin."""
        for line in sys.stdin:
            if not self.running:
                break
            raw = line.strip()
            if not raw:
                continue
            try:
                cmd = json.loads(raw)
                self.command_queue.put(cmd)
            except Exception as e:
                LOGGER.warning("[VOICE] Comando inválido recebido no stdin: %s (erro: %s)", raw, e)

        LOGGER.info("[VOICE] Stdin desconectado. Finalizando worker...")
        self.running = False

    def handle_command(self, cmd: dict[str, Any]) -> None:
        """Executa um comando recebido do processo principal."""
        action = cmd.get("action", "")

        if action == "ping":
            self.send_event("pong", timestamp=time.time())

        elif action == "get_status":
            self.send_event(
                "status",
                mode=self.mode,
                device=self.device_cfg.name,
                wake_detector=self.wake_detector.name,
                has_whisper=bool(self.transcriber),
                audio_active=self.audio_active,
                audio_error=self.audio_error,
            )

        elif action == "get_diagnostics":
            self.send_event(
                "diagnostics",
                device=self.device_cfg.name,
                device_index=self.device_cfg.index,
                hostapi=self.device_cfg.hostapi_name,
                sample_rate=self.device_cfg.sample_rate,
                channels=self.device_cfg.channels,
                audio_active=self.audio_active,
                audio_error=self.audio_error,
                detector=self.wake_detector.name,
                has_whisper=bool(self.transcriber),
                callbacks_received=self.callbacks_received,
                frames_captured=self.frames_captured,
                chunks_processed=self.chunks_processed,
                chunks_dropped=self.chunks_dropped,
                last_rms=round(self.last_rms, 6),
                max_rms=round(self.max_rms, 6),
                noise_floor=round(self._noise_floor, 6),
                last_transcription=self.last_transcription,
            )

        elif action == "set_mode":
            new_mode = str(cmd.get("mode", "")).strip().lower()
            if new_mode == "standby":
                new_mode = "waking"

            if new_mode not in ("waking", "listening", "deaf"):
                self.send_event("error", message=f"Modo de voz inválido: {new_mode}")
                return
            if new_mode != "deaf" and not self.audio_active:
                self.send_event(
                    "error",
                    message=f"Microfone indisponível: {self.audio_error or 'captura de áudio inativa.'}",
                )
                return

            if new_mode == self.mode:
                self.send_event("mode_changed", mode=self.mode, unchanged=True)
                return

            self.mode = new_mode
            if new_mode == "waking":
                self.speech_buffer.clear()
                self.speech_started = False
                self.wake_detector.reset()
            elif new_mode == "listening":
                self.speech_buffer = list(self.preroll_buffer)
                self.speech_started = False
                self.listening_start_time = time.monotonic()
                self.last_speech_time = self.listening_start_time
            else:
                self.speech_buffer.clear()
                self.speech_started = False

            self.send_event("mode_changed", mode=self.mode)

        elif action == "get_devices":
            devices = list_input_devices()
            self.send_event("devices", devices=devices, selected=self.device_cfg.index)

        elif action == "set_device":
            idx = cmd.get("device_index")
            if isinstance(idx, int):
                self.stop_audio_stream()
                self.device_cfg = select_best_input_device(idx)
                self.resampler = AudioResampler(
                    src_rate=self.device_cfg.sample_rate,
                    src_channels=self.device_cfg.channels,
                    target_rate=16000,
                )
                audio_active = self.start_audio_stream()
                self.mode = "waking" if audio_active else "deaf"
                self.send_event(
                    "device_changed",
                    device=self.device_cfg.name,
                    index=self.device_cfg.index,
                    audio_active=audio_active,
                    audio_error=self.audio_error,
                )
                if not audio_active:
                    self.send_event("error", message=f"Microfone indisponível: {self.audio_error}")

        elif action == "calibrate":
            calibrator = AcousticCalibrator(self.device_cfg.index)
            report = calibrator.measure_noise_floor()
            self.send_event("calibration_result", report=report)

        elif action == "stop":
            LOGGER.info("[VOICE] Comando 'stop' recebido. Encerrando...")
            self.running = False

    def _process_audio_chunk(self, chunk: np.ndarray) -> None:
        """Processa um bloco de áudio float32 16kHz mono com VAD adaptativo."""
        now = time.monotonic()
        if hasattr(self, "chunks_processed"):
            self.chunks_processed += 1
        pcm16 = np.clip(chunk * 32767.0, -32768, 32767).astype(np.int16)

        rms = float(np.sqrt(np.mean(chunk ** 2)))
        self.last_rms = getattr(self, "last_rms", 0.0)
        self.max_rms = max(getattr(self, "max_rms", 0.0), rms)

        # Se estiver no modo 'deaf' (JARVIS falando), ignora áudio para evitar eco
        if self.mode == "deaf":
            return

        # 1. Modo WAKING: Aguarda palavra de ativação ou palmas
        if self.mode == "waking":
            if hasattr(self, "preroll_buffer"):
                self.preroll_buffer.append(chunk)

            # Rastreamento dinâmico do ruído ambiente em repouso
            noise_floor = getattr(self, "_noise_floor", 0.0025)
            noise_alpha = getattr(self, "_noise_alpha", 0.05)
            self._noise_floor = max(0.001, min((1.0 - noise_alpha) * noise_floor + noise_alpha * rms, 0.050))

            wake_detected = self.wake_detector.process_frame(pcm16)
            clap_detected = (
                self.config.get("clap", {}).get("enabled", True)
                and self.clap_detector is not None
                and self.clap_detector.process_frame(chunk)
            )

            if wake_detected or clap_detected:
                corr_id = f"turn_{int(now * 1000) % 1000000}"
                self.current_corr_id = corr_id

                if wake_detected:
                    wake_word = self.config.get("engine", {}).get("wake_word", "jarvis")
                    LOGGER.info("[VOICE] [%s] wake_word_detected: word=%s", corr_id, wake_word)
                    self.send_event("wake_detected", wake_word=wake_word, corr_id=corr_id)
                elif clap_detected:
                    LOGGER.info("[VOICE] [%s] clap_detected", corr_id)
                    self.send_event("clap_detected", corr_id=corr_id)

                self.mode = "listening"
                # Preserva o pré-áudio para não cortar o início da frase que veio colada à wake word
                preroll = list(getattr(self, "preroll_buffer", []))
                self.speech_buffer = preroll
                self.speech_started = True
                self.listening_start_time = now
                self.last_speech_time = now
                self.send_event("speech_start", corr_id=corr_id, rms=rms)
                LOGGER.info("[VOICE] [%s] speech_started", corr_id)
            return

        # 2. Modo LISTENING: Escuta o comando e detecta término de fala via VAD adaptativo
        if self.mode == "listening":
            self.speech_buffer.append(chunk)

            noise_floor = getattr(self, "_noise_floor", 0.0025)
            min_speech = getattr(self, "_min_speech_rms_floor", 0.005)
            speech_threshold = max(min_speech, noise_floor * 2.0)
            continuation_threshold = max(min_speech * 0.7, noise_floor * 1.3)
            corr_id = getattr(self, "current_corr_id", None) or f"turn_{int(now * 1000) % 1000000}"

            if rms >= continuation_threshold:
                self.last_speech_time = now
                if not self.speech_started:
                    self.speech_started = True
                    self.send_event("speech_start", corr_id=corr_id, rms=rms)
                    LOGGER.info("[VOICE] [%s] speech_started: rms=%.4f (threshold=%.4f)", corr_id, rms, speech_threshold)
            else:
                # Período de silêncio após a fala
                if self.speech_started:
                    silence_duration = now - self.last_speech_time
                    silence_timeout = getattr(self, "silence_timeout_sec", 0.85)
                    if silence_duration >= silence_timeout:
                        total_duration = now - self.listening_start_time
                        LOGGER.info("[VOICE] [%s] speech_finished: duration=%.2fs, silence=%.2fs", corr_id, total_duration, silence_duration)
                        self._finish_listening_and_transcribe()
                        return

            # Timeout de segurança para fala excessivamente longa
            max_utterance = getattr(self, "max_utterance_sec", 12.0)
            if now - self.listening_start_time > max_utterance:
                LOGGER.info("[VOICE] [%s] speech_finished (max_utterance: %.1fs)", corr_id, max_utterance)
                self._finish_listening_and_transcribe()
                return

    def _finish_listening_and_transcribe(self) -> None:
        """Consolida áudio acumulado e executa transcrição Faster-Whisper com Silero VAD."""
        if not self.speech_buffer:
            self.mode = "waking"
            self.wake_detector.reset()
            self.send_event("listening_ended", reason="empty_buffer", mode=self.mode)
            return

        full_audio = np.concatenate(self.speech_buffer)
        self.speech_buffer.clear()
        self.mode = "transcribing"
        corr_id = getattr(self, "current_corr_id", None) or f"turn_{int(time.monotonic() * 1000) % 1000000}"

        LOGGER.info("[VOICE] [%s] transcription_started: samples=%d, duration=%.2fs", corr_id, len(full_audio), len(full_audio) / 16000.0)
        self.send_event("transcribing", samples=len(full_audio), corr_id=corr_id)

        if self.transcriber:
            try:
                res = self.transcriber.transcribe(full_audio)
                raw_text = getattr(res, "raw_text", res.text)
                text = (getattr(res, "command", None) or res.text).strip()
                if getattr(res, "is_speech_detected", True) and text:
                    self.last_transcription = text
                    LOGGER.info("[VOICE] [%s] transcription_completed: text=%r (raw=%r)", corr_id, text, raw_text)
                    self.send_event(
                        "transcription",
                        text=text,
                        raw_text=raw_text,
                        has_wake=getattr(res, "has_wake_word", False),
                        corr_id=corr_id,
                        duration_sec=getattr(res, "duration_sec", 0.0),
                        inference_ms=getattr(res, "inference_time_ms", 0),
                        is_speech_detected=True,
                    )
                    LOGGER.info("[VOICE] [%s] transcription_sent: text=%r", corr_id, text)
                else:
                    LOGGER.info("[VOICE] [%s] transcription_empty: no_speech_detected", corr_id)
                    self.send_event("transcription_empty", reason="no_speech_detected", corr_id=corr_id)
            except Exception as e:
                LOGGER.error("[VOICE] [%s] Falha ao transcrever: %s", corr_id, e)
                self.send_event("error", message=f"Erro na transcrição: {e}", corr_id=corr_id)
        else:
            self.send_event("error", message="Transcritor local não disponível.", corr_id=corr_id)

        # Rearma imediatamente a escuta de ativação
        self.mode = "waking"
        self.wake_detector.reset()
        if hasattr(self, "preroll_buffer"):
            self.preroll_buffer.clear()
        self.current_corr_id = None
        self.send_event("mode_changed", mode=self.mode)

    def run(self) -> None:
        """Loop principal do serviço com relatório e inicialização supervisionada."""
        LOGGER.info("[VOICE] Iniciando JARVIS Voice Worker...")
        stdin_t = threading.Thread(target=self.stdin_reader_thread, daemon=True)
        stdin_t.start()

        audio_active = self.start_audio_stream()
        if not audio_active:
            self.mode = "deaf"

        self.send_event(
            "ready",
            device=self.device_cfg.name,
            device_index=self.device_cfg.index,
            hostapi=self.device_cfg.hostapi_name,
            sample_rate=self.device_cfg.sample_rate,
            channels=self.device_cfg.channels,
            wake_detector=self.wake_detector.name,
            has_whisper=bool(self.transcriber),
            audio_active=audio_active,
            audio_error=self.audio_error,
            initial_mode=self.mode,
        )

        if not audio_active:
            self.send_event(
                "error",
                message=f"Microfone indisponível: {self.audio_error or 'falha ao iniciar captura de áudio.'}",
            )

        try:
            while self.running:
                while not self.command_queue.empty():
                    cmd = self.command_queue.get_nowait()
                    self.handle_command(cmd)

                try:
                    chunk = self.audio_queue.get(timeout=0.05)
                    self._process_audio_chunk(chunk)
                except queue.Empty:
                    continue
        except KeyboardInterrupt:
            LOGGER.info("[VOICE] Interrompido por sinal de teclado.")
        except Exception:
            LOGGER.exception("[VOICE] Falha não tratada no loop do Voice Worker.")
            self.send_event("error", message="Falha interna no mecanismo de áudio. Consulte o log do JARVIS.")
            raise
        finally:
            LOGGER.info("[VOICE] Encerrando recursos de áudio...")
            self.stop_audio_stream()
            self.send_event("stopped")
            LOGGER.info("[VOICE] Worker finalizado com sucesso.")


if __name__ == "__main__":
    worker = VoiceWorker()
    worker.run()
