"""Trilha de Auditoria Estruturada e Sanitização de Parâmetros (AuditLog) do JARVIS 2.0.

Garante que nenhuma credencial, token de API, senha ou chave privada seja
registrada em texto claro em logs ou auditoria.
Registra eventos em memória e em arquivo estruturado JSONL com correlation_id.
"""
from __future__ import annotations

import json
import logging
import re
import threading
import time
from dataclasses import asdict, dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

LOGGER = logging.getLogger(__name__)

# Padrões de chaves sensíveis que devem ser redigidas
SENSITIVE_KEY_PATTERNS = re.compile(
    r"(?i)(password|senha|secret|token|api_?key|auth|bearer|credential|credencial|private_?key)"
)

# Padrões de valores com cara de tokens/secrets (JWT, UUIDs, chaves de API comuns)
SENSITIVE_VALUE_PATTERNS = re.compile(
    r"(?i)(bearer\s+[a-zA-Z0-9_\-\.]+|(?:AIza|sk-|ghp_|gho_|xoxb-|xoxp-)[a-zA-Z0-9_\-]{16,})"
)

REDACTED_STR = "[REDACTED]"


def sanitize_value(val: Any, key_name: str = "") -> Any:
    """Sanitiza recursivamente valores, dicionários e listas."""
    if key_name and SENSITIVE_KEY_PATTERNS.search(key_name):
        return REDACTED_STR

    if isinstance(val, str):
        if SENSITIVE_VALUE_PATTERNS.search(val):
            return REDACTED_STR
        return val

    if isinstance(val, dict):
        return {k: sanitize_value(v, key_name=str(k)) for k, v in val.items()}

    if isinstance(val, list):
        return [sanitize_value(elem, key_name=key_name) for elem in val]

    if isinstance(val, tuple):
        return tuple(sanitize_value(elem, key_name=key_name) for elem in val)

    return val


def sanitize_dict(d: dict[str, Any]) -> dict[str, Any]:
    """Sanitiza um dicionário de argumentos para auditoria."""
    return {k: sanitize_value(v, key_name=str(k)) for k, v in d.items()}


@dataclass(frozen=True)
class AuditRecord:
    timestamp: str
    correlation_id: str
    actor: str
    tool_name: str
    risk_level: str
    policy_decision: str
    sanitized_args: dict[str, Any]
    status: str  # SUCCESS, DENIED, REJECTED, ERROR, TIMEOUT, PENDING_CONFIRMATION
    duration_ms: float | None = None
    error: str | None = None
    output_summary: str | None = None


class AuditLog:
    def __init__(self, log_file: Path | None = None, max_memory_records: int = 500) -> None:
        self.log_file = log_file
        self.max_memory_records = max_memory_records
        self._memory_records: list[AuditRecord] = []
        self._lock = threading.Lock()

        if self.log_file:
            try:
                self.log_file.parent.mkdir(parents=True, exist_ok=True)
            except Exception as e:
                LOGGER.warning("Não foi possível criar diretório de log de auditoria: %s", e)

    def log(
        self,
        correlation_id: str,
        actor: str,
        tool_name: str,
        risk_level: str,
        policy_decision: str,
        args: dict[str, Any],
        status: str,
        duration_ms: float | None = None,
        error: str | None = None,
        output_summary: str | None = None,
    ) -> AuditRecord:
        """Sanitiza e registra um evento de auditoria de execução de ferramentas."""
        safe_args = sanitize_dict(args)
        now_iso = datetime.now(timezone.utc).isoformat()

        # Sanitiza resumo de saída se contiver tokens conhecidos
        safe_summary = output_summary
        if isinstance(safe_summary, str) and SENSITIVE_VALUE_PATTERNS.search(safe_summary):
            safe_summary = REDACTED_STR

        record = AuditRecord(
            timestamp=now_iso,
            correlation_id=correlation_id,
            actor=actor,
            tool_name=tool_name,
            risk_level=risk_level,
            policy_decision=policy_decision,
            sanitized_args=safe_args,
            status=status,
            duration_ms=round(duration_ms, 2) if duration_ms is not None else None,
            error=error,
            output_summary=safe_summary[:200] if safe_summary else None,
        )

        with self._lock:
            self._memory_records.append(record)
            if len(self._memory_records) > self.max_memory_records:
                self._memory_records.pop(0)

        if self.log_file:
            try:
                line = json.dumps(asdict(record), ensure_ascii=False)
                with open(self.log_file, "a", encoding="utf-8") as f:
                    f.write(line + "\n")
            except Exception as e:
                LOGGER.warning("Falha ao gravar registro no audit.jsonl: %s", e)

        return record

    def get_records(self, limit: int = 100) -> list[AuditRecord]:
        """Retorna os registros mais recentes da memória."""
        with self._lock:
            return list(self._memory_records[-limit:])
