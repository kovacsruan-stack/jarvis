"""Executor Seguro de Ferramentas (ToolExecutor) do JARVIS 2.0.

Orquestra o ciclo de vida de execução de ferramentas:
1. Validação de Schemas tipados
2. Avaliação de Política de Segurança (PolicyEngine - R0 a R4)
3. Controle de Aprovação Explícita (ApprovalService)
4. Execução protegida com timeout restrito
5. Auditoria estruturada com correlation_id e sanitização de credenciais
"""
from __future__ import annotations

import concurrent.futures
import logging
import threading
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.policy_engine import PolicyDecision, PolicyEngine, RiskLevel
from jarvis.tools_engine.registry import ToolDefinition, ToolRegistry, ToolResult
from jarvis.tools_engine.schemas import SchemaValidationError

LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class ToolExecutionResult:
    success: bool
    output: str
    data: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    requires_confirmation: bool = False
    confirmation_token: str | None = None
    decision: PolicyDecision = PolicyDecision.ALLOW
    correlation_id: str = ""
    duration_ms: float = 0.0


class ToolExecutor:
    def __init__(
        self,
        registry: ToolRegistry | None = None,
        policy_engine: PolicyEngine | None = None,
        approval_service: ApprovalService | None = None,
        audit_log: AuditLog | None = None,
    ) -> None:
        self.registry = registry or ToolRegistry()
        self.policy_engine = policy_engine or PolicyEngine()
        self.approval_service = approval_service or ApprovalService()
        self.audit_log = audit_log or AuditLog()
        self._execution_slots = threading.BoundedSemaphore(value=4)

    def execute(
        self,
        tool_name: str,
        args: dict[str, Any] | None = None,
        correlation_id: str | None = None,
        actor: str = "assistant",
        confirmation_token: str | None = None,
    ) -> ToolExecutionResult:
        """Executa a ferramenta após passar por todas as barreiras de segurança."""
        cid = correlation_id or str(uuid.uuid4())
        raw_args = dict(args or {})
        start_time = time.perf_counter()

        # 1. Busca definição da ferramenta
        tool = self.registry.get(tool_name)
        if not tool:
            err_msg = f"Ferramenta '{tool_name}' não encontrada no catálogo."
            self.audit_log.log(
                correlation_id=cid,
                actor=actor,
                tool_name=tool_name,
                risk_level="UNKNOWN",
                policy_decision=PolicyDecision.DENY.value,
                args=raw_args,
                status="NOT_FOUND",
                error="NOT_FOUND",
            )
            return ToolExecutionResult(
                success=False,
                output=err_msg,
                error="NOT_FOUND",
                correlation_id=cid,
                decision=PolicyDecision.DENY,
            )

        # 2. Determina nível de risco
        risk_level = getattr(tool, "risk_level", RiskLevel.R1_REVERSIBLE_LOCAL)
        if isinstance(risk_level, str):
            try:
                risk_level = RiskLevel(risk_level)
            except ValueError:
                risk_level = RiskLevel.R1_REVERSIBLE_LOCAL

        # 3. Validação de Schema
        schema = getattr(tool, "schema", None)
        validated_args = raw_args
        if schema:
            try:
                validated_args = schema.validate(raw_args)
            except SchemaValidationError as e:
                err_msg = f"Erro de validação nos argumentos da ferramenta '{tool_name}': {e}"
                self.audit_log.log(
                    correlation_id=cid,
                    actor=actor,
                    tool_name=tool_name,
                    risk_level=risk_level.value,
                    policy_decision=PolicyDecision.DENY.value,
                    args=raw_args,
                    status="SCHEMA_ERROR",
                    error=str(e),
                )
                return ToolExecutionResult(
                    success=False,
                    output=err_msg,
                    error=str(e),
                    correlation_id=cid,
                    decision=PolicyDecision.DENY,
                )

        # 4. Avaliação de Políticas (Policy Engine)
        policy_eval = self.policy_engine.evaluate(tool_name, risk_level, validated_args)

        if policy_eval.decision == PolicyDecision.DENY:
            self.audit_log.log(
                correlation_id=cid,
                actor=actor,
                tool_name=tool_name,
                risk_level=risk_level.value,
                policy_decision=PolicyDecision.DENY.value,
                args=validated_args,
                status="DENIED",
                error=policy_eval.reason,
            )
            return ToolExecutionResult(
                success=False,
                output=f"Ação bloqueada pelas políticas de segurança do JARVIS: {policy_eval.reason}",
                error="POLICY_DENIED",
                correlation_id=cid,
                decision=PolicyDecision.DENY,
            )

        if policy_eval.decision == PolicyDecision.REQUIRE_CONFIRMATION:
            # Verifica se já foi fornecido token de confirmação válido
            if confirmation_token and self.approval_service.verify_and_consume(
                confirmation_token, tool_name, validated_args
            ):
                LOGGER.info("Ação [%s] aprovada pelo usuário com token de autorização.", tool_name)
            else:
                # Gera nova solicitação de aprovação
                req = self.approval_service.request_approval(
                    tool_name=tool_name,
                    risk_level=risk_level,
                    args=validated_args,
                    reason=policy_eval.reason,
                )
                self.audit_log.log(
                    correlation_id=cid,
                    actor=actor,
                    tool_name=tool_name,
                    risk_level=risk_level.value,
                    policy_decision=PolicyDecision.REQUIRE_CONFIRMATION.value,
                    args=validated_args,
                    status="PENDING_CONFIRMATION",
                )
                return ToolExecutionResult(
                    success=False,
                    output=(
                        f"Esta operação requer confirmação explícita ({policy_eval.reason}). "
                        f"Token gerado: {req.token}. Confirme para executar."
                    ),
                    requires_confirmation=True,
                    confirmation_token=req.token,
                    correlation_id=cid,
                    decision=PolicyDecision.REQUIRE_CONFIRMATION,
                )

        # 5. Execução protegida com limite de timeout
        timeout = max(0.1, float(getattr(tool, "timeout_sec", 10.0) or 10.0))
        if not self._execution_slots.acquire(blocking=False):
            err_msg = "Limite de execucoes simultaneas atingido; tente novamente apos a liberacao de uma tarefa."
            self.audit_log.log(
                correlation_id=cid,
                actor=actor,
                tool_name=tool_name,
                risk_level=risk_level.value,
                policy_decision=PolicyDecision.DENY.value,
                args=validated_args,
                status="OVERLOADED",
                error="EXECUTOR_BUSY",
            )
            return ToolExecutionResult(
                success=False,
                output=err_msg,
                error="EXECUTOR_BUSY",
                correlation_id=cid,
                decision=PolicyDecision.DENY,
            )

        future: concurrent.futures.Future[ToolResult] = concurrent.futures.Future()

        def run_handler() -> None:
            try:
                future.set_result(tool.handler(**validated_args))
            except BaseException as exc:
                future.set_exception(exc)
            finally:
                self._execution_slots.release()

        worker = threading.Thread(
            target=run_handler,
            name=f"jarvis-tool-{tool_name[:32]}",
            daemon=True,
        )
        worker_started = False
        try:
            worker.start()
            worker_started = True
            tool_result: ToolResult = future.result(timeout=timeout)
            if not isinstance(tool_result, ToolResult):
                raise TypeError(f"Handler '{tool_name}' must return ToolResult.")

            duration_ms = (time.perf_counter() - start_time) * 1000.0

            if tool_result.success:
                self.audit_log.log(
                    correlation_id=cid,
                    actor=actor,
                    tool_name=tool_name,
                    risk_level=risk_level.value,
                    policy_decision=PolicyDecision.ALLOW.value,
                    args=validated_args,
                    status="SUCCESS",
                    duration_ms=duration_ms,
                    output_summary=tool_result.output,
                )
                return ToolExecutionResult(
                    success=True,
                    output=tool_result.output,
                    data=tool_result.data,
                    correlation_id=cid,
                    duration_ms=duration_ms,
                    decision=PolicyDecision.ALLOW,
                )
            else:
                self.audit_log.log(
                    correlation_id=cid,
                    actor=actor,
                    tool_name=tool_name,
                    risk_level=risk_level.value,
                    policy_decision=PolicyDecision.ALLOW.value,
                    args=validated_args,
                    status="ERROR",
                    duration_ms=duration_ms,
                    error=tool_result.error,
                    output_summary=tool_result.output,
                )
                return ToolExecutionResult(
                    success=False,
                    output=tool_result.output,
                    data=tool_result.data,
                    error=tool_result.error,
                    correlation_id=cid,
                    duration_ms=duration_ms,
                    decision=PolicyDecision.ALLOW,
                )

        except concurrent.futures.TimeoutError:
            duration_ms = (time.perf_counter() - start_time) * 1000.0
            err_msg = f"Tempo limite de execução ({timeout}s) excedido para a ferramenta '{tool_name}'."
            self.audit_log.log(
                correlation_id=cid,
                actor=actor,
                tool_name=tool_name,
                risk_level=risk_level.value,
                policy_decision=PolicyDecision.ALLOW.value,
                args=validated_args,
                status="TIMEOUT",
                duration_ms=duration_ms,
                error=err_msg,
            )
            return ToolExecutionResult(
                success=False,
                output=err_msg,
                error="TIMEOUT",
                correlation_id=cid,
                duration_ms=duration_ms,
                decision=PolicyDecision.ALLOW,
            )
        except Exception as e:
            if not worker_started:
                self._execution_slots.release()
            duration_ms = (time.perf_counter() - start_time) * 1000.0
            LOGGER.exception("Falha inesperada ao executar ferramenta '%s'", tool_name)
            self.audit_log.log(
                correlation_id=cid,
                actor=actor,
                tool_name=tool_name,
                risk_level=risk_level.value,
                policy_decision=PolicyDecision.ALLOW.value,
                args=validated_args,
                status="ERROR",
                duration_ms=duration_ms,
                error=str(e),
            )
            return ToolExecutionResult(
                success=False,
                output=f"Erro interno durante execução de '{tool_name}': {e}",
                error=str(e),
                correlation_id=cid,
                duration_ms=duration_ms,
                decision=PolicyDecision.ALLOW,
            )
