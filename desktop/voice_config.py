# desktop/voice_config.py
"""Configurações centralizadas para o motor de voz local do JARVIS Desktop."""
from __future__ import annotations

import json
import logging
from copy import deepcopy
from pathlib import Path
from typing import Any

LOGGER = logging.getLogger(__name__)

DEFAULT_CONFIG_PATH = Path(__file__).resolve().parent / "voice_config.json"

# Locais conhecidos para os modelos Faster-Whisper e Vosk
CANDIDATE_WHISPER_PATHS = [
    Path(__file__).resolve().parents[1] / "models" / "faster-whisper-small",
    Path(__file__).resolve().parents[1] / "models" / "hf-cache" / "models--Systran--faster-whisper-base" / "snapshots" / "ebe41f70d5b6dfa91632731d102e3bf4a92c0d87",
]

CANDIDATE_VOSK_PATHS = [
    Path(__file__).resolve().parents[1] / "models" / "vosk-model-small-pt-0.3",
]


def find_whisper_model() -> str | None:
    """Retorna o caminho do primeiro modelo Faster-Whisper disponível."""
    for p in CANDIDATE_WHISPER_PATHS:
        if p.is_dir() and (p / "model.bin").is_file():
            return str(p)
    return None


def find_vosk_model() -> str | None:
    """Retorna o caminho do modelo Vosk PT-BR disponível."""
    for p in CANDIDATE_VOSK_PATHS:
        if p.is_dir() and (p / "final.mdl").is_file():
            return str(p)
    return None


DEFAULT_CONFIG: dict[str, Any] = {
    "engine": {
        "wake_detector": "vosk",  # "vosk", "openwakeword", "energy_fallback"
        "wake_word": "both",  # "alexa", "jarvis", "both", ou palavra personalizada
        "wake_word_sensitivity": 0.75,
        "wake_word_cooldown_ms": 1200,
        "openwakeword_threshold": 0.50,
        "openwakeword_model_path": None,
        "whisper_model_path": find_whisper_model() or "models/faster-whisper-small",
        "vosk_model_path": find_vosk_model() or "models/vosk-model-small-pt-0.3",
        "compute_type": "int8",
        "device": "cpu",
        "cpu_threads": 4,
    },
    "clap": {
        "enabled": True,
        "min_peak": 0.055,
        "peak_over_floor": 7.0,
        "quiet_before": 0.16,
        "decay_to": 0.35,
        "decay_ms": 130,
        "cooldown_ms": 1200,
    },
    "listening": {
        "barge_in_energy_enabled": False,
        "silence_timeout_ms": 1000,
        "max_utterance_sec": 20.0,
        "vad_threshold": 0.28,
        "sample_rate": 16000,
    },
    "audio": {
        "manual_device_index": None,
    },
}


def _resolve_model_paths(config: dict[str, Any]) -> dict[str, Any]:
    """Resolve caminhos de modelos relativos à raiz do projeto, nunca ao cwd do processo."""
    project_root = Path(__file__).resolve().parents[1]
    engine = config.get("engine")
    if not isinstance(engine, dict):
        return config

    for key in ("whisper_model_path", "vosk_model_path", "openwakeword_model_path"):
        value = engine.get(key)
        if not isinstance(value, str) or not value.strip():
            continue
        model_path = Path(value).expanduser()
        if not model_path.is_absolute():
            model_path = project_root / model_path
        engine[key] = str(model_path.resolve())

    return config


def load_voice_config(path: Path | str | None = None) -> dict[str, Any]:
    """Carrega as configurações de voz ou gera as padrões."""
    cfg_path = Path(path) if path else DEFAULT_CONFIG_PATH
    if cfg_path.is_file():
        try:
            with open(cfg_path, "r", encoding="utf-8") as f:
                loaded = json.load(f)
                config = deepcopy(DEFAULT_CONFIG)
                for key, value in loaded.items():
                    if isinstance(value, dict) and key in config and isinstance(config[key], dict):
                        config[key].update(value)
                    else:
                        config[key] = value
                return _resolve_model_paths(config)
        except (OSError, json.JSONDecodeError, TypeError, ValueError) as e:
            LOGGER.warning("Erro ao ler %s, usando configuração padrão: %s", cfg_path, e)

    return _resolve_model_paths(deepcopy(DEFAULT_CONFIG))


def save_voice_config(config: dict[str, Any], path: Path | str | None = None) -> None:
    """Salva a configuração atual de voz em disco."""
    cfg_path = Path(path) if path else DEFAULT_CONFIG_PATH
    try:
        with open(cfg_path, "w", encoding="utf-8") as f:
            json.dump(config, f, indent=2, ensure_ascii=False)
    except (OSError, TypeError, ValueError) as e:
        LOGGER.warning("Não foi possível salvar %s: %s", cfg_path, e)
