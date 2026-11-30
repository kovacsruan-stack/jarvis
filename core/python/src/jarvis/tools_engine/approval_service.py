"""Serviço de Aprovações Pendentes (ApprovalService) do JARVIS 2.0.

Gerencia pedidos de autorização explícita para operações classificadas como
REQUIRE_CONFIRMATION (ex: R3 ou R2 restrito).
Tokens de aprovação são criptograficamente seguros, de uso único (single-use),
expiram por padrão em 60 segundos e são vinculados estritamente à operação exata
(ferramenta, argumentos, workspace, plan_id e task_id).
"""
from __future__ import annotations

import copy
import math
import secrets
import threading
import time
from dataclasses import dataclass, field
from typing import Any

from jarvis.tools_engine.policy_engine import RiskLevel


@dataclass(frozen=True)
class ApprovalRequest:
    token: str
    tool_name: str
    risk_level: RiskLevel
    args: dict[str, Any]
    reason: str
    plan_id: str = ""
    task_id: str = ""
    workspace: str = ""
    created_at: float = field(default_factory=time.time)
    expires_at: float = 0.0


class ApprovalService:
    def __init__(self, default_ttl_sec: float = 60.0) -> None:
        ttl = float(default_ttl_sec)
        if not math.isfinite(ttl) or ttl <= 0:
            raise ValueError("default_ttl_sec must be a finite positive number.")
        self.default_ttl_sec = ttl
        self._pending: dict[str, ApprovalRequest] = {}
        self._lock = threading.Lock()

    def request_approval(
        self,
        tool_name: str,
        risk_level: RiskLevel,
        args: dict[str, Any],
        reason: str,
        plan_id: str = "",
        task_id: str = "",
        workspace: str = "",
        timeout_sec: float | None = None,
    ) -> ApprovalRequest:
        """Cria e armazena uma solicitação de aprovação temporária vinculada à operação exata."""
        ttl = float(timeout_sec if timeout_sec is not None else self.default_ttl_sec)
        if not math.isfinite(ttl) or ttl <= 0:
            raise ValueError("timeout_sec must be a finite positive number.")
        now = time.time()
        # 128-bit random token; only the exact pending operation can consume it.
        token = secrets.token_hex(16).upper()

        req = ApprovalRequest(
            token=token,
            tool_name=tool_name,
            risk_level=risk_level,
            args=copy.deepcopy(args),
            reason=reason,
            plan_id=plan_id,
            task_id=task_id,
            workspace=workspace,
            created_at=now,
            expires_at=now + ttl,
        )

        with self._lock:
            self._cleanup_expired_locked(now)
            self._pending[token] = req

        return req

    def verify_and_consume(
        self,
        token: str,
        tool_name: str,
        args: dict[str, Any],
        plan_id: str | None = None,
        task_id: str | None = None,
        workspace: str | None = None,
    ) -> bool:
        """Verifica se o token é válido, corresponde exatamente à ferramenta, argumentos e escopo, e o consome."""
        clean_token = token.strip().upper()
        now = time.time()

        with self._lock:
            self._cleanup_expired_locked(now)
            req = self._pending.get(clean_token)
            if not req:
                return False

            if req.expires_at < now:
                self._pending.pop(clean_token, None)
                return False

            if req.tool_name.lower() != tool_name.lower():
                return False

            # Arguments are compared exactly to prevent approval reuse after tampering.
            if req.args != args:
                return False

            # Scope-bound approvals must never be accepted when a scope field is omitted.
            if req.plan_id and req.plan_id != (plan_id or ""):
                return False
            if req.task_id and req.task_id != (task_id or ""):
                return False
            if req.workspace and req.workspace != (workspace or ""):
                return False

            # Consume the token (single-use)
            self._pending.pop(clean_token, None)
            return True

    def reject(self, token: str) -> bool:
        """Rejeita e invalida manualmente uma solicitação pendente."""
        clean_token = token.strip().upper()
        with self._lock:
            if clean_token in self._pending:
                del self._pending[clean_token]
                return True
            return False

    def list_pending(self) -> list[ApprovalRequest]:
        """Retorna lista de aprovações pendentes válidas."""
        now = time.time()
        with self._lock:
            self._cleanup_expired_locked(now)
            return copy.deepcopy(list(self._pending.values()))

    def _cleanup_expired_locked(self, now: float) -> None:
        expired = [t for t, req in self._pending.items() if req.expires_at <= now]
        for t in expired:
            del self._pending[t]
