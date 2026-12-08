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
    list_fallback_input_configs,
    list_input_devices,
    select_best_input_device,
)
from calibration import AcousticCalibrator
from clap_detector import ClapDetector
from transcriber import LocalTranscriber
from voice_config import load_voice_config, save_voice_config
from wake_detectors import create_wake_detector


class VoiceWorker:
    """Motor central de captura de microfone, detecção de palmas, wake word e ASR."""

    def __init__(self) -> None:
        self.config = load_voice_config()
        self.mode = "waking"  # waking | listening | transcribing | deaf
        self.running = True

        # Keep at most one second of audio queued; stale audio is worse than a dropped chunk.
        self.audio_queue: queue.Queue[tuple[np.ndarray, float]] = queue.Queue(maxsize=20)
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
            except (ImportError, OSError, RuntimeError, TypeError, ValueError) as e:
                LOGGER.error("[VOICE] Falha ao inicializar LocalTranscriber: %s", e)

        # Buffer circular pré-ativação (~500ms para não cortar o início da fala após a wake word)
        self.preroll_buffer: collections.deque[np.ndarray] = collections.deque(maxlen=10)

        # VAD Adaptativo e Limiar Acústico
        self._noise_floor = 0.0025
        self._noise_alpha = 0.05
        self._min_speech_rms_floor = float(self.config.get("listening", {}).get("vad_threshold", 0.005))
        self.silence_timeout_sec = float(self.config.get("listening", {}).get("silence_timeout_ms", 850)) / 1000.0
        self.max_utterance_sec = float(self.config.get("listening", {}).get("max_utterance_sec", 12.0))

        # Barge-in (interrupção de fala) e janela de conversação contínua (AVS-inspired)
        self.barge_in_enabled = bool(self.config.get("listening", {}).get("barge_in_enabled", True))
        # Sem cancelamento acústico de eco nativo no PortAudio, energia isolada
        # pode confundir a voz reproduzida pelos alto-falantes com a do usuário.
        # A interrupção segura permanece disponível pela wake word (Alexa/Jarvis).
        self.barge_in_energy_enabled = bool(
            self.config.get("listening", {}).get("barge_in_energy_enabled", False)
        )
        self.barge_in_rms_multiplier = float(self.config.get("listening", {}).get("barge_in_rms_multiplier", 3.2))
        self.barge_in_min_rms = float(self.config.get("listening", {}).get("barge_in_min_rms", 0.025))
        self._barge_in_streak = 0
        self.barge_in_count = 0
        self.follow_up_enabled = bool(self.config.get("listening", {}).get("follow_up_enabled", True))
        self.follow_up_window_sec = float(self.config.get("listening", {}).get("follow_up_window_sec", 6.0))
        self.follow_up_deadline = 0.0
        self.last_wake_latency_ms = 0.0

        # Variáveis de fala e correlação
        self.speech_buffer: list[np.ndarray] = []
        self.speech_started = False
        self.last_speech_time = 0.0
        self.listening_start_time = 0.0
        self._utterance_peak_rms = 0.0
        self.current_corr_id: str | None = None
        self.last_transcription: str = ""
        self._last_audio_debug_emit = 0.0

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
        except (BrokenPipeError, OSError, TypeError, ValueError) as e:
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
            self.peak_max = max(self.peak_max, peak)

            # Converte áudio nativo para 16kHz mono float32
            captured_at = time.monotonic()
            resampled = self.resampler.resample(indata.copy())
            if resampled.size > 0:
                self._enqueue_audio_chunk(resampled, captured_at=captured_at)
        except (OSError, RuntimeError, TypeError, ValueError) as e:
            LOGGER.debug("[VOICE] Erro no callback de áudio: %s", e)

    def _enqueue_audio_chunk(
        self, chunk: np.ndarray, *, captured_at: float | None = None
    ) -> None:
        """Queue fresh audio together with its capture timestamp."""
        item = (chunk, captured_at if captured_at is not None else time.monotonic())
        try:
            self.audio_queue.put_nowait(item)
            return
        except queue.Full:
            pass

        # Drop the oldest pending block, not the newest one. This bounds latency
        # and prevents commands from being assembled from seconds-old audio.
        try:
            self.audio_queue.get_nowait()
        except queue.Empty:
            pass

        try:
            self.audio_queue.put_nowait(item)
        except queue.Full:
            self.chunks_dropped += 1
        else:
            self.chunks_dropped += 1
    def start_audio_stream(self) -> bool:
        """Inicia a captura única do microfone com fallback automático entre Host APIs do Windows."""
        if self.device_cfg.index < 0:
            self.audio_active = False
            self.audio_error = "Nenhum microfone de entrada disponível."
            LOGGER.error("[VOICE] %s", self.audio_error)
            return False

        candidates = [self.device_cfg, *list_fallback_input_configs(self.device_cfg)[:4]]
        last_exc: Exception | None = None

        for cfg in candidates:
            try:
                block_size = max(1, int(cfg.sample_rate * 0.05))
                stream = sd.InputStream(
                    device=cfg.index,
                    samplerate=cfg.sample_rate,
                    channels=cfg.channels,
                    dtype="int16",
                    blocksize=block_size,
                    callback=self._audio_callback,
                )
                stream.start()
                self.device_cfg = cfg
                self.resampler = AudioResampler(
                    src_rate=cfg.sample_rate,
                    src_channels=cfg.channels,
                    target_rate=16000,
                )
                self.audio_stream = stream
                self.audio_active = True
                self.audio_error = None
                LOGGER.info(
                    "[VOICE] audio_stream_started: device=%d (%s, %s, %dHz, %d canais)",
                    cfg.index,
                    cfg.name,
                    cfg.hostapi_name,
                    cfg.sample_rate,
                    cfg.channels,
                )
                return True
            except (OSError, RuntimeError, TypeError, ValueError, sd.PortAudioError) as exc:
                last_exc = exc
                LOGGER.warning(
                    "[VOICE] Falha ao abrir microfone #%d (%s / %s): %s",
                    cfg.index,
                    cfg.name,
                    cfg.hostapi_name,
                    exc,
                )

        self.audio_active = False
        self.audio_error = str(last_exc) if last_exc is not None else "Falha desconhecida ao abrir microfone."
        self.audio_stream = None
        LOGGER.error("[VOICE] Todos os endpoints de microfone falharam: %s", self.audio_error)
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
                if not isinstance(cmd, dict):
                    raise TypeError("Comando deve ser um objeto JSON.")
                self.command_queue.put(cmd)
            except (json.JSONDecodeError, TypeError, ValueError) as e:
                LOGGER.warning("[VOICE] Comando inválido recebido no stdin: %s (erro: %s)", raw, e)

        LOGGER.info("[VOICE] Stdin desconectado. Finalizando worker...")
        self.running = False

    def handle_command(self, cmd: dict[str, Any]) -> None:
        """Executa um comando recebido do processo principal."""
        action = cmd.get("action", "")

        if action == "ping":
            self.send_event("pong", timestamp=time.time())

        elif action == "barge_in":
            self._trigger_barge_in(reason="explicit_command", rms=self.last_rms, now=time.monotonic())

        elif action == "enter_follow_up":
            if not self.follow_up_enabled:
                self.send_event("follow_up_skipped", reason="disabled")
                return
            window_sec = max(1.0, min(15.0, float(cmd.get("window_sec", self.follow_up_window_sec))))
            now = time.monotonic()
            self.mode = "listening"
            self.speech_buffer = []
            self.speech_started = False
            self._utterance_peak_rms = 0.0
            self.listening_start_time = now
            self.last_speech_time = now
            self.follow_up_deadline = now + window_sec
            self.current_corr_id = f"followup_{int(now * 1000) % 1000000}"
            self.send_event("follow_up_started", window_sec=window_sec, corr_id=self.current_corr_id, mode=self.mode)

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
            wake_stats = (
                self.wake_detector.get_detection_stats()
                if hasattr(self.wake_detector, "get_detection_stats")
                else {"wake_word": self.config.get("engine", {}).get("wake_word", "both")}
            )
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
                wake_word=wake_stats.get("wake_word", "both"),
                wake_stats=wake_stats,
                has_whisper=bool(self.transcriber),
                callbacks_received=self.callbacks_received,
                frames_captured=self.frames_captured,
                chunks_processed=self.chunks_processed,
                chunks_dropped=self.chunks_dropped,
                last_rms=round(self.last_rms, 6),
                max_rms=round(self.max_rms, 6),
                noise_floor=round(self._noise_floor, 6),
                last_transcription=self.last_transcription,
                barge_in_enabled=self.barge_in_enabled,
                barge_in_count=self.barge_in_count,
                follow_up_enabled=self.follow_up_enabled,
                follow_up_window_sec=self.follow_up_window_sec,
                last_wake_latency_ms=round(self.last_wake_latency_ms, 3),
            )

        elif action == "set_wake_word":
            target_word = str(cmd.get("wake_word", "")).strip()
            sensitivity = cmd.get("sensitivity")
            if not hasattr(self.wake_detector, "set_wake_word"):
                self.send_event("error", message="Detector atual não suporta troca dinâmica de wake word.")
                return
            try:
                requested_sensitivity = float(sensitivity) if sensitivity is not None else None
                try:
                    updated = self.wake_detector.set_wake_word(target_word, requested_sensitivity)
                except ValueError as detector_error:
                    # OpenWakeWord has a pretrained Alexa model, not a built-in
                    # JARVIS model. Preserve the requested mode by switching to
                    # the already-supported local Vosk detector when available.
                    if (
                        getattr(self.wake_detector, "name", "") != "openwakeword"
                        or target_word.casefold() not in {"jarvis", "both"}
                    ):
                        raise

                    fallback_config = {
                        **self.config,
                        "engine": {
                            **self.config.get("engine", {}),
                            "wake_detector": "vosk",
                            "wake_word": target_word,
                        },
                    }
                    replacement = create_wake_detector(fallback_config)
                    if getattr(replacement, "name", "") != "vosk":
                        raise ValueError(
                            "O modo Alexa/JARVIS exige um modelo Vosk local; nenhum modelo válido está disponível."
                        ) from detector_error

                    self.wake_detector = replacement
                    self.config["engine"]["wake_detector"] = "vosk"
                    updated = {
                        "wake_word": target_word.casefold(),
                        "sensitivity": requested_sensitivity
                        if requested_sensitivity is not None
                        else float(self.config["engine"].get("wake_word_sensitivity", 0.75)),
                        "engine": "vosk",
                    }

                self.config.setdefault("engine", {})["wake_word"] = updated["wake_word"]
                self.config["engine"]["wake_word_sensitivity"] = updated["sensitivity"]
                if "threshold" in updated:
                    self.config["engine"]["openwakeword_threshold"] = float(updated["threshold"])
                if "engine" in updated:
                    self.config["engine"]["wake_detector"] = updated["engine"]
                save_voice_config(self.config)
                self.send_event("wake_word_changed", **updated)
            except (OSError, RuntimeError, TypeError, ValueError) as exc:
                self.send_event("error", message=f"Falha ao configurar wake word: {exc}")

        elif action == "set_mode":
            new_mode = str(cmd.get("mode", "")).strip().lower()
            if new_mode == "standby":
                new_mode = "waking"

            if new_mode not in ("waking", "listening", "speaking", "deaf"):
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

            if (
                new_mode == "waking"
                and self.mode == "listening"
                and self.speech_started
                and sum(len(part) for part in self.speech_buffer) >= 6400
            ):
                self._finish_listening_and_transcribe()
                return

            self.mode = new_mode
            if new_mode == "waking":
                self.speech_buffer.clear()
                self.speech_started = False
                self._utterance_peak_rms = 0.0
                self.wake_detector.reset()
            elif new_mode == "listening":
                self.speech_buffer = list(self.preroll_buffer)
                self.speech_started = False
                self._utterance_peak_rms = 0.0
                self.listening_start_time = time.monotonic()
                self.last_speech_time = self.listening_start_time
            else:
                self.speech_buffer.clear()
                self.speech_started = False
                self._utterance_peak_rms = 0.0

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

    def _process_audio_chunk(self, chunk: np.ndarray, *, captured_at: float | None = None) -> None:
        """Processa um bloco de áudio float32 16kHz mono com VAD adaptativo."""
        now = captured_at if captured_at is not None else time.monotonic()
        if hasattr(self, "chunks_processed"):
            self.chunks_processed += 1
        pcm16 = np.clip(chunk * 32767.0, -32768, 32767).astype(np.int16)

        rms = float(np.sqrt(np.mean(chunk ** 2)))
        self.last_rms = rms
        self.max_rms = max(getattr(self, "max_rms", 0.0), rms)

        # Se estiver no modo 'deaf' (microfone silenciado), ignora áudio
        if self.mode == "deaf":
            return

        # 0. Modo SPEAKING: permite barge-in (interrupção de fala) via wake word ou voz forte sustentada
        if self.mode == "speaking":
            if not self.barge_in_enabled:
                return
            # Preserve the last 500ms while speaking so the wake phrase and
            # words immediately following it are not clipped on interruption.
            if hasattr(self, "preroll_buffer"):
                self.preroll_buffer.append(chunk)
            wake_t0 = time.perf_counter()
            raw_wake_hit = self.wake_detector.process_frame(pcm16)
            self.last_wake_latency_ms = (time.perf_counter() - wake_t0) * 1000.0
            preroll_rms = max(
                (float(np.sqrt(np.mean(p ** 2))) for p in getattr(self, "preroll_buffer", []) if len(p) > 0),
                default=rms,
            )
            min_wake_rms = max(0.006, getattr(self, "_noise_floor", 0.0025) * 1.8)
            wake_hit = bool(raw_wake_hit and max(rms, preroll_rms) >= min_wake_rms)
            if wake_hit:
                self._trigger_barge_in(reason="wake_word", rms=rms, now=now)
                return

            # Energia só pode interromper quando houver AEC confiável. Sem AEC,
            # a saída de áudio do próprio JARVIS pode disparar falsos barge-ins.
            if not self.barge_in_energy_enabled:
                self._barge_in_streak = 0
                return

            barge_threshold = max(self.barge_in_min_rms, self._noise_floor * self.barge_in_rms_multiplier)
            if rms >= barge_threshold:
                self._barge_in_streak += 1
                if self._barge_in_streak >= 2:
                    self._trigger_barge_in(reason="voice_energy", rms=rms, now=now)
            else:
                self._barge_in_streak = 0
            return

        # 1. Modo WAKING: Aguarda palavra de ativação ou palmas
        if self.mode == "waking":
            if hasattr(self, "preroll_buffer"):
                self.preroll_buffer.append(chunk)

            # Rastreamento dinâmico do ruído ambiente em repouso (assimétrico: acompanha piso
            # real sem travar acima de 0.008 nem congelar em um teto artificial)
            noise_floor = getattr(self, "_noise_floor", 0.0025)
            if rms < noise_floor:
                self._noise_floor = max(0.001, 0.92 * noise_floor + 0.08 * rms)
            elif rms <= 0.025:
                self._noise_floor = min(0.030, 0.985 * noise_floor + 0.015 * rms)

            wake_t0 = time.perf_counter()
            raw_wake_hit = self.wake_detector.process_frame(pcm16)
            self.last_wake_latency_ms = (time.perf_counter() - wake_t0) * 1000.0
            preroll_rms = max(
                (float(np.sqrt(np.mean(p ** 2))) for p in getattr(self, "preroll_buffer", []) if len(p) > 0),
                default=rms,
            )
            min_wake_rms = max(0.006, getattr(self, "_noise_floor", 0.0025) * 1.8)
            wake_detected = bool(raw_wake_hit and max(rms, preroll_rms) >= min_wake_rms)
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
                self._utterance_peak_rms = rms
                preroll_seconds = sum(len(part) for part in preroll) / 16000.0
                self.listening_start_time = now - preroll_seconds
                self.last_speech_time = now
                self.send_event("speech_start", corr_id=corr_id, rms=rms)
                LOGGER.info("[VOICE] [%s] speech_started", corr_id)
            return

        # 2. Modo LISTENING: Escuta o comando e detecta término de fala via VAD adaptativo
        if self.mode == "listening":
            self.speech_buffer.append(chunk)

            noise_floor = getattr(self, "_noise_floor", 0.0025)
            min_speech = getattr(self, "_min_speech_rms_floor", 0.005)
            speech_threshold = max(min_speech, noise_floor * 2.2)
            peak_floor = (getattr(self, "_utterance_peak_rms", 0.0) * 0.18) if self.speech_started else 0.0
            continuation_threshold = max(min_speech * 0.75, noise_floor * 1.55, peak_floor)
            active_threshold = continuation_threshold if self.speech_started else speech_threshold
            corr_id = getattr(self, "current_corr_id", None) or f"turn_{int(now * 1000) % 1000000}"

            # Telemetria temporária para distinguir falha de captura, VAD e transcrição.
            if now - self._last_audio_debug_emit >= 1.0:
                self._last_audio_debug_emit = now
                self.send_event(
                    "audio_debug",
                    corr_id=corr_id,
                    rms=round(rms, 5),
                    threshold=round(active_threshold, 5),
                    speech_started=self.speech_started,
                    buffer_seconds=round(sum(len(part) for part in self.speech_buffer) / 16000.0, 2),
                    mode=self.mode,
                )

            if rms >= active_threshold:
                self.last_speech_time = now
                self._utterance_peak_rms = max(getattr(self, "_utterance_peak_rms", 0.0), rms)
                if not self.speech_started:
                    self.speech_started = True
                    self.send_event("speech_start", corr_id=corr_id, rms=rms)
                    LOGGER.info("[VOICE] [%s] speech_started: rms=%.4f (threshold=%.4f)", corr_id, rms, speech_threshold)
            else:
                # Janela de follow-up contínuo sem fala detectada -> retorna graciosamente para waking
                if not self.speech_started and self.follow_up_deadline > 0.0 and now >= self.follow_up_deadline:
                    self.follow_up_deadline = 0.0
                    self.speech_buffer.clear()
                    self.mode = "waking"
                    self.wake_detector.reset()
                    self.send_event("follow_up_expired", corr_id=corr_id, mode=self.mode)
                    return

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

    def _trigger_barge_in(self, *, reason: str, rms: float, now: float) -> None:
        """Interrompe imediatamente a fala do assistente e inicia captura do usuário."""
        self._barge_in_streak = 0
        self.barge_in_count += 1
        corr_id = f"barge_{int(now * 1000) % 1000000}"
        self.current_corr_id = corr_id
        self.mode = "listening"
        self.speech_buffer = list(getattr(self, "preroll_buffer", []))
        self.speech_started = True
        self._utterance_peak_rms = rms
        preroll_seconds = sum(
            len(part) for part in getattr(self, "preroll_buffer", [])
        ) / 16000.0
        self.listening_start_time = now - preroll_seconds
        self.last_speech_time = now
        self.follow_up_deadline = 0.0
        LOGGER.info("[VOICE] [%s] barge_in_triggered: reason=%s, rms=%.4f", corr_id, reason, rms)
        self.send_event("barge_in", reason=reason, rms=round(rms, 6), corr_id=corr_id, mode=self.mode)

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
                has_wake = bool(getattr(res, "has_wake_word", False))
                command = str(getattr(res, "command", "") or "").strip()

                # If the user only says "Alexa" or "Jarvis", keep the command
                # window open instead of sending the wake word to the language model.
                if has_wake and not command:
                    now = time.monotonic()
                    window_sec = 14.0
                    self.mode = "listening"
                    self.speech_buffer = []
                    self.speech_started = False
                    self._utterance_peak_rms = 0.0
                    self.listening_start_time = now
                    self.last_speech_time = now
                    self.follow_up_deadline = now + window_sec
                    self.current_corr_id = corr_id
                    self.send_event(
                        "wake_word_only",
                        corr_id=corr_id,
                        mode=self.mode,
                        window_sec=window_sec,
                    )
                    self.send_event("mode_changed", mode=self.mode)
                    return

                text = (command or res.text).strip()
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
                LOGGER.exception("[VOICE] [%s] Falha inesperada ao transcrever", corr_id)
                self.send_event("error", message=f"Erro na transcrição: {type(e).__name__}: {e}", corr_id=corr_id)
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
                    chunk, captured_at = self.audio_queue.get(timeout=0.05)
                    self._process_audio_chunk(chunk, captured_at=captured_at)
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
