# desktop/audio_devices.py
"""Gerenciador e diagnóstico de dispositivos de áudio para o JARVIS Desktop.

Detecta dispositivos no Windows (WASAPI / DirectSound / MME),
configura taxa nativa e executa resampling preciso para 16kHz mono.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any, Callable

import numpy as np
import sounddevice as sd

LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class AudioDeviceConfig:
    index: int
    name: str
    hostapi_name: str
    sample_rate: int
    channels: int
    low_latency_sec: float


class AudioResampler:
    """Resampler de alta fidelidade para converter áudio do microfone para 16kHz mono float32."""

    # 5-tap anti-aliasing FIR filter para decimação por 3 (48kHz -> 16kHz)
    FIR_KERNEL_3X = np.array([0.05, 0.25, 0.40, 0.25, 0.05], dtype=np.float32)

    def __init__(self, src_rate: int, src_channels: int, target_rate: int = 16000) -> None:
        self.src_rate = src_rate
        self.src_channels = src_channels
        self.target_rate = target_rate

    def resample(self, pcm_data: np.ndarray) -> np.ndarray:
        """Converte bloco de áudio int16 ou float32 para float32 mono a 16kHz [-1.0, 1.0]."""
        if pcm_data.size == 0:
            return np.zeros(0, dtype=np.float32)

        if pcm_data.dtype == np.int16:
            data = pcm_data.astype(np.float32) / 32768.0
        else:
            data = pcm_data.astype(np.float32)

        if data.ndim == 2:
            if data.shape[1] == 2:
                mono_data = (data[:, 0] + data[:, 1]) * 0.5
            else:
                mono_data = np.mean(data, axis=1)
        else:
            mono_data = data.reshape(-1)

        if self.src_rate == self.target_rate:
            return mono_data

        if self.src_rate == 48000 and self.target_rate == 16000:
            filtered = np.convolve(mono_data, self.FIR_KERNEL_3X, mode="same")
            return filtered[::3].astype(np.float32)

        # Interpolação linear de alta precisão para outras taxas (ex: 44100Hz -> 16000Hz)
        src_len = len(mono_data)
        target_len = int(src_len * (self.target_rate / self.src_rate))
        if target_len <= 0:
            return np.zeros(0, dtype=np.float32)

        x_old = np.linspace(0, 1, src_len, endpoint=False)
        x_new = np.linspace(0, 1, target_len, endpoint=False)
        return np.interp(x_new, x_old, mono_data).astype(np.float32)


def list_input_devices() -> list[dict[str, Any]]:
    """Lista todos os dispositivos de entrada de áudio disponíveis."""
    devices = []
    try:
        hostapis = sd.query_hostapis()
        raw_devices = sd.query_devices()
        for idx, dev in enumerate(raw_devices):
            if dev.get("max_input_channels", 0) > 0:
                hostapi_idx = dev.get("hostapi", 0)
                hostapi_name = hostapis[hostapi_idx]["name"] if hostapi_idx < len(hostapis) else "Desconhecida"
                devices.append({
                    "index": idx,
                    "name": dev.get("name", "Dispositivo sem nome"),
                    "hostapi": hostapi_name,
                    "channels": int(dev.get("max_input_channels", 1)),
                    "default_samplerate": int(dev.get("default_samplerate", 16000)),
                    "low_latency": float(dev.get("default_low_input_latency", 0.02)),
                })
    except Exception as e:
        LOGGER.warning("Erro ao consultar dispositivos de áudio: %s", e)
    return devices


def select_best_input_device(manual_index: int | None = None) -> AudioDeviceConfig:
    """Seleciona o microfone padrão do Windows ou o indicado manualmente por manual_index."""
    devices = list_input_devices()
    if not devices:
        # Fallback de emergência caso nenhum hardware esteja conectado
        return AudioDeviceConfig(
            index=-1,
            name="Microfone Virtual Fallback",
            hostapi_name="Virtual",
            sample_rate=16000,
            channels=1,
            low_latency_sec=0.02
        )

    if manual_index is not None:
        for d in devices:
            if d["index"] == manual_index:
                return AudioDeviceConfig(
                    index=d["index"],
                    name=d["name"],
                    hostapi_name=d["hostapi"],
                    sample_rate=int(d["default_samplerate"]),
                    channels=min(int(d["channels"]), 2),
                    low_latency_sec=float(d["low_latency"])
                )

    # 1. Preferência por WASAPI nativo no Windows (baixa latência de 3ms, 48kHz, sem distorção MME)
    try:
        hostapis = sd.query_hostapis()
        for h in hostapis:
            if "wasapi" in str(h.get("name", "")).lower():
                wasapi_def = h.get("default_input_device", -1)
                if wasapi_def >= 0:
                    for d in devices:
                        if d["index"] == wasapi_def:
                            LOGGER.info(
                                "[VOICE] device_selected: index=%d, name=%s, hostapi=%s, rate=%d",
                                d["index"],
                                d["name"],
                                d["hostapi"],
                                int(d["default_samplerate"]),
                            )
                            return AudioDeviceConfig(
                                index=d["index"],
                                name=d["name"],
                                hostapi_name=d["hostapi"],
                                sample_rate=int(d["default_samplerate"]),
                                channels=min(int(d["channels"]), 2),
                                low_latency_sec=float(d["low_latency"]),
                            )
    except Exception as e:
        LOGGER.debug("Erro ao consultar host API WASAPI: %s", e)

    # 2. Tenta obter o microfone padrão do sistema
    try:
        default_in = sd.default.device[0]
        if default_in >= 0:
            for d in devices:
                if d["index"] == default_in:
                    LOGGER.info(
                        "[VOICE] device_selected: index=%d, name=%s, hostapi=%s, rate=%d",
                        d["index"],
                        d["name"],
                        d["hostapi"],
                        int(d["default_samplerate"]),
                    )
                    return AudioDeviceConfig(
                        index=d["index"],
                        name=d["name"],
                        hostapi_name=d["hostapi"],
                        sample_rate=int(d["default_samplerate"]),
                        channels=min(int(d["channels"]), 2),
                        low_latency_sec=float(d["low_latency"])
                    )
    except Exception:
        pass

    # 3. Fallback para o primeiro dispositivo com WASAPI ou primeira entrada
    for d in devices:
        if "wasapi" in d["hostapi"].lower():
            LOGGER.info(
                "[VOICE] device_selected: index=%d, name=%s, hostapi=%s, rate=%d",
                d["index"],
                d["name"],
                d["hostapi"],
                int(d["default_samplerate"]),
            )
            return AudioDeviceConfig(
                index=d["index"],
                name=d["name"],
                hostapi_name=d["hostapi"],
                sample_rate=int(d["default_samplerate"]),
                channels=min(int(d["channels"]), 2),
                low_latency_sec=float(d["low_latency"])
            )

    first = devices[0]
    LOGGER.info(
        "[VOICE] device_selected: index=%d, name=%s, hostapi=%s, rate=%d",
        first["index"],
        first["name"],
        first["hostapi"],
        int(first["default_samplerate"]),
    )
    return AudioDeviceConfig(
        index=first["index"],
        name=first["name"],
        hostapi_name=first["hostapi"],
        sample_rate=int(first["default_samplerate"]),
        channels=min(int(first["channels"]), 2),
        low_latency_sec=float(first["low_latency"])
    )
