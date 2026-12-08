# desktop/audio_devices.py
"""Gerenciador e diagnóstico de dispositivos de áudio para o JARVIS Desktop.

Detecta dispositivos no Windows (WASAPI / DirectSound / MME),
configura taxa nativa e executa resampling preciso para 16kHz mono.
"""
from __future__ import annotations

import logging
from dataclasses import dataclass
from typing import Any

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
    except (OSError, RuntimeError, TypeError, ValueError, sd.PortAudioError) as e:
        LOGGER.warning("Erro ao consultar dispositivos de áudio: %s", e)
    return devices


def _build_device_config(device_index: int) -> AudioDeviceConfig | None:
    try:
        device = sd.query_devices(device_index, "input")
        if int(device.get("max_input_channels", 0)) <= 0:
            return None
        hostapis = sd.query_hostapis()
        hostapi_index = int(device.get("hostapi", -1))
        hostapi_name = (
            str(hostapis[hostapi_index].get("name", "Default"))
            if 0 <= hostapi_index < len(hostapis)
            else "Default"
        )
        return AudioDeviceConfig(
            index=int(device_index),
            name=str(device.get("name", "Microfone do Windows")),
            hostapi_name=hostapi_name,
            sample_rate=int(device.get("default_samplerate", 16000)),
            channels=max(1, min(int(device.get("max_input_channels", 1)), 2)),
            low_latency_sec=float(device.get("default_low_input_latency", 0.02)),
        )
    except (OSError, RuntimeError, TypeError, ValueError, KeyError, IndexError, sd.PortAudioError):
        return None


def select_best_input_device(manual_index: int | None = None) -> AudioDeviceConfig:
    """Seleciona o microfone manual (se informado) ou o endpoint WASAPI compartilhado equivalente ao padrão do Windows."""
    if isinstance(manual_index, int) and manual_index >= 0:
        manual_cfg = _build_device_config(manual_index)
        if manual_cfg is not None:
            LOGGER.info(
                "[VOICE] manual_input_selected: index=%d, name=%s, hostapi=%s, rate=%d",
                manual_cfg.index,
                manual_cfg.name,
                manual_cfg.hostapi_name,
                manual_cfg.sample_rate,
            )
            return manual_cfg

    try:
        default_device = sd.default.device
        default_input = int(default_device[0]) if default_device is not None else -1
    except (TypeError, ValueError, IndexError, AttributeError) as exc:
        LOGGER.warning("Não foi possível consultar o microfone padrão do sistema: %s", exc)
        default_input = -1

    default_cfg = _build_device_config(default_input) if default_input >= 0 else None

    all_inputs = list_input_devices()
    if default_cfg is not None:
        base_prefix = default_cfg.name[:24].strip().casefold()
        for dev in all_inputs:
            host = str(dev.get("hostapi", ""))
            dev_name = str(dev.get("name", "")).strip().casefold()
            if "WASAPI" in host.upper() and base_prefix and dev_name.startswith(base_prefix):
                wasapi_cfg = _build_device_config(int(dev["index"]))
                if wasapi_cfg is not None:
                    LOGGER.info(
                        "[VOICE] wasapi_default_input_selected: index=%d, name=%s, hostapi=%s, rate=%d",
                        wasapi_cfg.index,
                        wasapi_cfg.name,
                        wasapi_cfg.hostapi_name,
                        wasapi_cfg.sample_rate,
                    )
                    return wasapi_cfg

        LOGGER.info(
            "[VOICE] default_input_selected: index=%d, name=%s, hostapi=%s, rate=%d",
            default_cfg.index,
            default_cfg.name,
            default_cfg.hostapi_name,
            default_cfg.sample_rate,
        )
        return default_cfg

    for preferred_api in ("WASAPI", "DirectSound", "MME", ""):
        for dev in all_inputs:
            if preferred_api and preferred_api.lower() not in str(dev.get("hostapi", "")).lower():
                continue
            fallback_cfg = _build_device_config(int(dev["index"]))
            if fallback_cfg is not None:
                return fallback_cfg

    LOGGER.error("O Windows não informou nenhum microfone válido.")
    return AudioDeviceConfig(
        index=-1,
        name="Microfone padrão indisponível",
        hostapi_name="Default",
        sample_rate=16000,
        channels=1,
        low_latency_sec=0.02,
    )


def list_fallback_input_configs(primary: AudioDeviceConfig) -> list[AudioDeviceConfig]:
    """Retorna lista ordenada de endpoints alternativos para o mesmo microfone ou sistema."""
    candidates: list[AudioDeviceConfig] = []
    seen = {primary.index}
    base_prefix = primary.name[:20].strip().casefold()
    all_inputs = list_input_devices()

    def _rank(dev: dict[str, Any]) -> tuple[int, float]:
        host = str(dev.get("hostapi", "")).upper()
        same_mic = 0 if (base_prefix and str(dev.get("name", "")).strip().casefold().startswith(base_prefix)) else 1
        api_rank = 0 if "WASAPI" in host else 1 if "DIRECTSOUND" in host else 2 if "WDM" in host else 3
        return (same_mic * 10 + api_rank, float(dev.get("low_latency", 0.05)))

    for dev in sorted(all_inputs, key=_rank):
        idx = int(dev["index"])
        if idx in seen:
            continue
        cfg = _build_device_config(idx)
        if cfg is not None:
            seen.add(idx)
            candidates.append(cfg)
    return candidates
