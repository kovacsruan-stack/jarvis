# desktop/voice_worker.py
"""Serviço autônomo de áudio, palmas, wake word e transcrição para o JARVIS Desktop.

Executado como processo filho gerenciado pelo Electron.
Comunicação exclusiva por JSON estruturado em stdin / stdout.
Logs e diagnósticos enviados exclusivamente para stderr.
"""
from __future__ import annotations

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
    format="[voice-worker] %(levelname)s: %(message)s",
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
        self.mode = "standby"  # standby | waking | listening | transcribing | deaf
        self.running = True

        self.audio_queue: queue.Queue[np.ndarray] = queue.Queue(maxsize=100)
        self.command_queue: queue.Queue[dict[str, Any]] = queue.Queue()

        # Componentes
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

        # Transcritor Faster-Whisper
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
                LOGGER.error("Falha ao inicializar LocalTranscriber: %s", e)

        # Variáveis de fala e escuta contínua
        self.speech_buffer: list[np.ndarray] = []
        self.speech_started = False
        self.last_speech_time = 0.0
        self.listening_start_time = 0.0

        self.silence_timeout_sec = float(self.config.get("listening", {}).get("silence_timeout_ms", 800)) / 1000.0
        self.max_utterance_sec = float(self.config.get("listening", {}).get("max_utterance_sec", 12.0))
        self.vad_threshold = float(self.config.get("listening", {}).get("vad_threshold", 0.28))

        self.audio_stream: sd.InputStream | None = None
        self.lock = threading.Lock()

    def send_event(self, event_type: str, **kwargs: Any) -> None:
        """Envia mensagem JSON estruturada estritamente para o stdout."""
        payload = {"event": event_type, **kwargs}
        line = json.dumps(payload, ensure_ascii=False)
        try:
            sys.stdout.write(line + "\n")
            sys.stdout.flush()
        except Exception as e:
            LOGGER.error("Falha ao escrever no stdout: %s", e)

    def _audio_callback(
        self, indata: np.ndarray, frames: int, time_info: Any, status: sd.CallbackFlags
    ) -> None:
        """Callback de alta velocidade chamado pelo sounddevice em thread de áudio."""
        if not self.running:
            return
        if status:
            LOGGER.debug("Audio stream status: %s", status)

        try:
            # Converte áudio nativo para 16kHz mono float32
            resampled = self.resampler.resample(indata.copy())
            if resampled.size > 0:
                self.audio_queue.put_nowait(resampled)
        except queue.Full:
            pass  # Descarta bloco sob sobrecarga para evitar latência acumulada
        except Exception as e:
            LOGGER.debug("Erro no callback de áudio: %s", e)

    def start_audio_stream(self) -> bool:
        """Inicia a captura única de microfone compartilhada."""
        if self.device_cfg.index < 0:
            LOGGER.warning("Nenhum microfone de entrada disponível. Modo simulação ativo.")
            return False

        try:
            # Bloco nativo de ~50ms
            block_size = int(self.device_cfg.sample_rate * 0.05)
            self.audio_stream = sd.InputStream(
                device=self.device_cfg.index,
                samplerate=self.device_cfg.sample_rate,
                channels=self.device_cfg.channels,
                dtype="int16",
                blocksize=block_size,
                callback=self._audio_callback,
            )
            self.audio_stream.start()
            LOGGER.info(
                "Captura de áudio ativa no dispositivo #%d (%s, %dHz, %d canais)",
                self.device_cfg.index,
                self.device_cfg.name,
                self.device_cfg.sample_rate,
                self.device_cfg.channels,
            )
            return True
        except Exception as e:
            LOGGER.error("Falha ao abrir stream de áudio no microfone #%d: %s", self.device_cfg.index, e)
            self.audio_stream = None
            return False

    def stop_audio_stream(self) -> None:
        """Encerra a captura de áudio com liberação de recursos."""
        if self.audio_stream is not None:
            try:
                self.audio_stream.stop()
                self.audio_stream.close()
            except Exception:
                pass
            self.audio_stream = None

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
                LOGGER.warning("Comando inválido recebido no stdin: %s (erro: %s)", raw, e)

        # Se o stdin fechar, o processo pai (Electron) encerrou
        LOGGER.info("Stdin desconectado. Finalizando worker...")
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
            )

        elif action == "set_mode":
            new_mode = str(cmd.get("mode", "")).strip().lower()
            if new_mode in ("standby", "waking", "listening", "deaf"):
                self.mode = new_mode
                if new_mode == "listening":
                    self.speech_buffer.clear()
                    self.speech_started = False
                    self.listening_start_time = time.monotonic()
                    self.last_speech_time = self.listening_start_time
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
                self.start_audio_stream()
                self.send_event("device_changed", device=self.device_cfg.name, index=self.device_cfg.index)

        elif action == "calibrate":
            calibrator = AcousticCalibrator(self.device_cfg.index)
            report = calibrator.measure_noise_floor()
            self.send_event("calibration_result", report=report)

        elif action == "stop":
            LOGGER.info("Comando 'stop' recebido. Encerrando...")
            self.running = False

    def _process_audio_chunk(self, chunk: np.ndarray) -> None:
        """Processa um bloco de áudio float32 16kHz mono conforme o estado atual."""
        now = time.monotonic()
        pcm16 = np.clip(chunk * 32767.0, -32768, 32767).astype(np.int16)

        # Se estiver no modo 'deaf' (JARVIS falando), ignora áudio para evitar eco
        if self.mode == "deaf":
            return

        # 1. Modo STANDBY: Aguarda palmas
        if self.mode == "standby":
            if self.config.get("clap", {}).get("enabled", True):
                if self.clap_detector.process_frame(chunk):
                    LOGGER.info("Palmas detectadas! Ativando assistente...")
                    self.send_event("clap_detected")
                    self.mode = "listening"
                    self.speech_buffer.clear()
                    self.speech_started = False
                    self.listening_start_time = now
                    self.last_speech_time = now
            return

        # 2. Modo WAKING: Aguarda a palavra de ativação "Hey Jarvis"
        if self.mode == "waking":
            if self.wake_detector.process_frame(pcm16):
                LOGGER.info("Palavra de ativação detectada!")
                self.send_event("wake_detected", wake_word=self.config.get("engine", {}).get("wake_word", "jarvis"))
                self.mode = "listening"
                self.speech_buffer.clear()
                self.speech_started = False
                self.listening_start_time = now
                self.last_speech_time = now
            return

        # 3. Modo LISTENING: Escuta o comando e detecta término de fala
        if self.mode == "listening":
            self.speech_buffer.append(chunk)
            rms = float(np.sqrt(np.mean(chunk ** 2)))

            if rms >= self.vad_threshold:
                if not self.speech_started:
                    self.speech_started = True
                    self.send_event("speech_start")
                self.last_speech_time = now
            else:
                # Silêncio
                if self.speech_started:
                    silence_duration = now - self.last_speech_time
                    if silence_duration >= self.silence_timeout_sec:
                        # Usuário parou de falar!
                        LOGGER.info("Fim de fala detectado após %.2fs de silêncio.", silence_duration)
                        self._finish_listening_and_transcribe()
                        return

            # Timeout de segurança para fala excessivamente longa
            if now - self.listening_start_time > self.max_utterance_sec:
                LOGGER.info("Timeout máximo de fala atingido.")
                self._finish_listening_and_transcribe()
                return

    def _finish_listening_and_transcribe(self) -> None:
        """Consolida áudio acumulado e executa transcrição ASR local."""
        if not self.speech_buffer:
            self.mode = "standby"
            self.send_event("listening_ended", reason="empty_buffer")
            return

        full_audio = np.concatenate(self.speech_buffer)
        self.speech_buffer.clear()
        self.mode = "transcribing"
        self.send_event("transcribing", samples=len(full_audio))

        if self.transcriber:
            try:
                res = self.transcriber.transcribe(full_audio)
                LOGGER.info("Transcrição concluída: %r (comando: %r)", res.text, res.command)
                self.send_event(
                    "transcription",
                    text=res.command,
                    raw_text=res.text,
                    has_wake=res.has_wake_word,
                    duration_sec=res.duration_sec,
                    inference_ms=res.inference_time_ms,
                    is_speech_detected=res.is_speech_detected,
                )
            except Exception as e:
                LOGGER.error("Falha ao transcrever: %s", e)
                self.send_event("error", message=f"Erro na transcrição: {e}")
        else:
            self.send_event("error", message="Transcritor local não disponível.")

        # Retorna para standby aguardando próximo comando ou palmas
        self.mode = "standby"

    def run(self) -> None:
        """Loop principal do worker com tratamento de eventos e áudio."""
        LOGGER.info("Iniciando JARVIS Voice Worker...")
        self.send_event(
            "ready",
            device=self.device_cfg.name,
            wake_detector=self.wake_detector.name,
            has_whisper=bool(self.transcriber),
            initial_mode=self.mode,
        )

        stdin_t = threading.Thread(target=self.stdin_reader_thread, daemon=True)
        stdin_t.start()

        self.start_audio_stream()

        try:
            while self.running:
                # Processa comandos pendentes do Electron
                while not self.command_queue.empty():
                    cmd = self.command_queue.get_nowait()
                    self.handle_command(cmd)

                # Processa chunks de áudio recebidos do microfone
                try:
                    chunk = self.audio_queue.get(timeout=0.05)
                    self._process_audio_chunk(chunk)
                except queue.Empty:
                    continue
        except KeyboardInterrupt:
            LOGGER.info("Interrompido por sinal de teclado.")
        finally:
            LOGGER.info("Encerrando recursos de áudio...")
            self.stop_audio_stream()
            self.send_event("stopped")
            LOGGER.info("Worker finalizado com sucesso.")


if __name__ == "__main__":
    worker = VoiceWorker()
    worker.run()
