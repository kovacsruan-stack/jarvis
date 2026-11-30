"""Despachante Central de Skills (SkillDispatcher) do JARVIS 2.0.

Responsabilidades:
- Servir como intermediário obrigatório entre o Execution Manager e a execução de qualquer Skill.
- Garantir que toda Skill seja validada contra seu schema.
- Garantir que a Política de Segurança (R0-R4) e Sandbox sejam respeitadas.
- Verificar tokens de aprovação estritamente vinculados ao plan_id, task_id e workspace.
- Controlar timeouts de execução e capturar exceções.
- Registrar eventos estruturados de auditoria.
"""
from __future__ import annotations

import concurrent.futures
import logging
import threading
import time
from typing import Any

from jarvis.skills.contracts import SkillExecutionContext, SkillResult
from jarvis.skills.registry import SkillNotFoundError, SkillRegistry
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.policy_engine import PolicyDecision, PolicyEngine, RiskLevel
from jarvis.tools_engine.schemas import SchemaValidationError

LOGGER = logging.getLogger(__name__)


class SkillDispatcher:
    def __init__(
        self,
        registry: SkillRegistry,
        policy_engine: PolicyEngine | None = None,
        approval_service: ApprovalService | None = None,
        audit_log: AuditLog | None = None,
    ) -> None:
        self.registry = registry
        self.policy_engine = policy_engine or PolicyEngine()
        self.approval_service = approval_service or ApprovalService()
        self.audit_log = audit_log or AuditLog()
        self._execution_slots = threading.BoundedSemaphore(value=4)

    def dispatch(
        self,
        skill_id: str,
        args: dict[str, Any],
        context: SkillExecutionContext,
    ) -> SkillResult:
        """Despacha a execução da Skill aplicando todas as barreiras de governança."""
        start_time = time.perf_counter()

        # 1. Recupera a Skill do catálogo
        skill = self.registry.get(skill_id)
        if not skill:
            err = f"Skill '{skill_id}' não encontrada no catálogo oficial."
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level="UNKNOWN",
                policy_decision=PolicyDecision.DENY.value,
                args=args,
                status="NOT_FOUND",
                error=err,
            )
            return SkillResult(success=False, output=err, error="SKILL_NOT_FOUND")

        # 2. Validação estrita de schema
        try:
            validated_args = skill.validate_input(args)
        except SchemaValidationError as e:
            err = f"Argumentos inválidos para skill '{skill_id}': {e}"
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.DENY.value,
                args=args,
                status="SCHEMA_ERROR",
                error=str(e),
            )
            return SkillResult(success=False, output=err, error=str(e))

        # 3. Avaliação de Política de Segurança (R0-R4)
        policy_eval = self.policy_engine.evaluate(skill_id, skill.risk_level, validated_args)

        if policy_eval.decision == PolicyDecision.DENY:
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.DENY.value,
                args=validated_args,
                status="DENIED",
                error=policy_eval.reason,
            )
            return SkillResult(
                success=False,
                output=f"Ação bloqueada pelas políticas de segurança: {policy_eval.reason}",
                error="POLICY_DENIED",
            )

        if policy_eval.decision == PolicyDecision.REQUIRE_CONFIRMATION:
            # Verifica se foi fornecido token válido estritamente vinculado à tarefa/plano/workspace
            if context.confirmation_token and self.approval_service.verify_and_consume(
                token=context.confirmation_token,
                tool_name=skill_id,
                args=validated_args,
                plan_id=context.plan_id,
                task_id=context.task_id,
                workspace=context.workspace,
            ):
                LOGGER.info("Skill [%s] aprovada pelo usuário com token de autorização.", skill_id)
            else:
                # Gera nova solicitação de aprovação vinculada
                req = self.approval_service.request_approval(
                    tool_name=skill_id,
                    risk_level=skill.risk_level,
                    args=validated_args,
                    reason=policy_eval.reason,
                    plan_id=context.plan_id,
                    task_id=context.task_id,
                    workspace=context.workspace,
                )
                self.audit_log.log(
                    correlation_id=context.correlation_id,
                    actor=context.actor,
                    tool_name=skill_id,
                    risk_level=skill.risk_level.value,
                    policy_decision=PolicyDecision.REQUIRE_CONFIRMATION.value,
                    args=validated_args,
                    status="PENDING_CONFIRMATION",
                )
                return SkillResult(
                    success=False,
                    output=f"Esta etapa requer aprovação explícita ({policy_eval.reason}). Token: {req.token}.",
                    requires_approval=True,
                    confirmation_token=req.token,
                )

        # 4. Execução protegida com limite de timeout
        timeout = max(0.1, float(skill.timeout_sec or 10.0))
        if not self._execution_slots.acquire(blocking=False):
            err_msg = "Limite de execucoes simultaneas de skills atingido; tente novamente."
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.DENY.value,
                args=validated_args,
                status="OVERLOADED",
                error="SKILL_EXECUTOR_BUSY",
            )
            return SkillResult(success=False, output=err_msg, error="SKILL_EXECUTOR_BUSY")

        future: concurrent.futures.Future[SkillResult] = concurrent.futures.Future()

        def run_skill() -> None:
            try:
                future.set_result(skill.execute(validated_args, context))
            except BaseException as exc:
                future.set_exception(exc)
            finally:
                self._execution_slots.release()

        worker = threading.Thread(
            target=run_skill,
            name=f"jarvis-skill-{skill_id[:32]}",
            daemon=True,
        )
        worker_started = False
        try:
            worker.start()
            worker_started = True
            result: SkillResult = future.result(timeout=timeout)
            if not isinstance(result, SkillResult):
                raise TypeError(f"Skill '{skill_id}' must return SkillResult.")

            duration_ms = (time.perf_counter() - start_time) * 1000.0
            status_str = "SUCCESS" if result.success else "ERROR"

            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.ALLOW.value,
                args=validated_args,
                status=status_str,
                duration_ms=duration_ms,
                error=result.error,
                output_summary=result.output[:200] if result.output else None,
            )
            return result

        except concurrent.futures.TimeoutError:
            duration_ms = (time.perf_counter() - start_time) * 1000.0
            err_msg = f"Tempo limite ({timeout}s) excedido para a skill '{skill_id}'."
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.ALLOW.value,
                args=validated_args,
                status="TIMEOUT",
                duration_ms=duration_ms,
                error=err_msg,
            )
            return SkillResult(success=False, output=err_msg, error="TIMEOUT")

        except Exception as e:
            if not worker_started:
                self._execution_slots.release()
            duration_ms = (time.perf_counter() - start_time) * 1000.0
            LOGGER.exception("Falha inesperada ao executar skill '%s'", skill_id)
            self.audit_log.log(
                correlation_id=context.correlation_id,
                actor=context.actor,
                tool_name=skill_id,
                risk_level=skill.risk_level.value,
                policy_decision=PolicyDecision.ALLOW.value,
                args=validated_args,
                status="ERROR",
                duration_ms=duration_ms,
                error=str(e),
            )
            return SkillResult(success=False, output=f"Erro interno ao executar '{skill_id}': {e}", error=str(e))
