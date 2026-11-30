# desktop/normalizer.py
"""Módulo de normalização fonética e separação de comandos/wake words para o JARVIS."""
from __future__ import annotations

import re


class ASRNormalizer:
    """Normaliza transcrições em português e extrai comandos limpando a palavra de ativação."""

    # Padrões para reconhecer variações da palavra de ativação no início da fala
    WAKE_PREFIX_PATTERN = re.compile(
        r"^(?:(?:e\s+aí|ei|hey|oi|olá|ola|ok)\s+)?(?:jarvis|jarve|jervis|djarvis|iárvis|alexa|alessa)\b[,\.\s]*",
        re.IGNORECASE,
    )

    PHONETIC_COMMAND_REPLACEMENTS: list[tuple[str, str]] = [
        # Navegador / Chrome
        (r"\b(?:abra|abrir|abre)\s+(?:o\s+)?(?:cromo|crime|crom)\b", "abra o chrome"),
        # Bloco de notas
        (r"\b(?:abra|abrir|abre)\s+(?:o\s+)?(?:bloco\s+de\s+nota)\b", "abra o bloco de notas"),
        # Painel / Interface
        (r"\b(?:abra|abrir|abre)\s+(?:o\s+)?(?:painel|dashboard|janela)\b", "abra o painel"),
        (r"\b(?:feche|fechar|fecha|oculte|ocultar)\s+(?:o\s+)?(?:painel|janela)\b", "feche o painel"),
        # Horário e data
        (r"\bque\s+hora\s+(?:e|eh|sao)\b", "que horas são"),
        (r"\bquantas\s+horas\b", "que horas são"),
        (r"\bque\s+dia\s+(?:e|eh)\s+hoje\b", "que dia é hoje"),
        (r"\bqual\s+(?:(?:e|eh)\s+)?a\s+data\s+de\s+hoje\b", "que dia é hoje"),
    ]

    @classmethod
    def strip_wake_word(cls, text: str) -> tuple[bool, str]:
        """Verifica se o texto começa com a palavra de ativação e a remove, retornando (has_wake, command)."""
        if not text:
            return False, ""

        cleaned = text.strip()
        match = cls.WAKE_PREFIX_PATTERN.match(cleaned)
        if match:
            command = cleaned[match.end():].strip()
            return True, command

        return False, cleaned

    @classmethod
    def normalize_transcript(cls, text: str) -> str:
        """Aplica correções fonéticas conservadoras em comandos frequentes em português."""
        if not text:
            return ""

        result = text.strip()
        for pattern, replacement in cls.PHONETIC_COMMAND_REPLACEMENTS:
            result = re.sub(pattern, replacement, result, flags=re.IGNORECASE)

        return result
