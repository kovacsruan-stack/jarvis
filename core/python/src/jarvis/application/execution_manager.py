"""Gerenciador de Execução de Planos e Tarefas (ExecutionManager) do JARVIS 2.0.

Responsabilidades:
- Gerenciar o ciclo de vida rigoroso de tarefas (PENDING, READY, RUNNING, WAITING_APPROVAL, COMPLETED, FAILED, CANCELLED, RECOVERY_REQUIRED).
- Despachar tarefas prontas respeitando dependências do DAG.
- Impor paradas para aprovação (R3) com tokens de uso único vinculados.
- Permitir cancelamento cooperativo imediato (por voz ou comando).
- Garantir idempotência e persistência transacional de estado no SQLite.
- Recuperar tarefas interrompidas após reinicialização do sistema com governança.
"""
from __future__ import annotations

import logging
import threading
from dataclasses import dataclass, field
from typing import Any

from jarvis.memory.database import MemoryManager
from jarvis.planning.dag import PlanDAG
from jarvis.planning.plan_models import PlanDefinition, PlanStatus, TaskDefinition, TaskStatus
from jarvis.skills.contracts import SkillExecutionContext, SkillResult
from jarvis.skills.dispatcher import SkillDispatcher

LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class PlanExecutionSummary:
    plan_id: str
    status: PlanStatus
    completed_tasks: list[str]
    failed_tasks: list[str]
    skipped_tasks: list[str]
    pending_approval_task: str | None = None
    confirmation_token: str | None = None
    output_summary: str = ""
    error: str | None = None


class ExecutionManager:
    def __init__(
        self,
        dispatcher: SkillDispatcher,
        memory_manager: MemoryManager | None = None,
    ) -> None:
        self.dispatcher = dispatcher
        self.db = memory_manager or MemoryManager()
        self._cancelled_plans: set[str] = set()
        self._lock = threading.Lock()
        self._active_plans: dict[str, PlanDefinition] = {}

    def execute_plan(self, plan: PlanDefinition, resume: bool = False) -> PlanExecutionSummary:
        """Executa um plano hierárquico sequencialmente ou retoma execução preservada."""
        with self._lock:
            self._active_plans[plan.plan_id] = plan

        plan.status = PlanStatus.RUNNING
        self.db.save_plan_state(plan)
        self.db.log_plan_event(plan.plan_id, "plan_started", payload={"objective": plan.objective})

        while True:
            # 1. Verifica cancelamento cooperativo
            if plan.plan_id in self._cancelled_plans:
                plan.status = PlanStatus.CANCELLED
                for t in plan.tasks:
                    if t.status in {TaskStatus.PENDING, TaskStatus.READY, TaskStatus.RUNNING}:
                        t.status = TaskStatus.CANCELLED
                self.db.save_plan_state(plan)
                self.db.log_plan_event(plan.plan_id, "plan_cancelled")
                return self._build_summary(plan, "Execução do plano cancelada pelo usuário.")

            # 2. Identifica tarefas concluídas
            completed_ids = {t.task_id for t in plan.tasks if t.status == TaskStatus.COMPLETED}

            # 3. Identifica tarefas prontas pelo DAG
            dag = PlanDAG(plan.tasks)
            ready_tasks = dag.get_ready_tasks(completed_ids)

            # Se não há tarefas prontas disponíveis:
            if not ready_tasks:
                # Verifica se alguma está aguardando aprovação
                waiting_task = next((t for t in plan.tasks if t.status == TaskStatus.WAITING_APPROVAL), None)
                if waiting_task:
                    plan.status = PlanStatus.WAITING_APPROVAL
                    self.db.save_plan_state(plan)
                    return self._build_summary(
                        plan,
                        f"Plano pausado aguardando aprovação para a tarefa '{waiting_task.task_id}'.",
                        waiting_task_id=waiting_task.task_id,
                        token=waiting_task.confirmation_token,
                    )

                # Verifica se houve falha
                failed_task = next((t for t in plan.tasks if t.status == TaskStatus.FAILED), None)
                if failed_task:
                    if plan.execution_policy == "stop_on_failure":
                        for t in plan.tasks:
                            if t.status in {TaskStatus.PENDING, TaskStatus.READY}:
                                t.status = TaskStatus.SKIPPED
                        plan.status = PlanStatus.FAILED
                        self.db.save_plan_state(plan)
                        self.db.log_plan_event(plan.plan_id, "plan_failed", task_id=failed_task.task_id, payload={"error": failed_task.error})
                        return self._build_summary(
                            plan,
                            f"Execução interrompida devido à falha na tarefa '{failed_task.task_id}': {failed_task.error}",
                            error=failed_task.error,
                        )

                # Verifica se todas as tarefas terminaram
                all_done = all(t.status in {TaskStatus.COMPLETED, TaskStatus.SKIPPED} for t in plan.tasks)
                if all_done:
                    plan.status = PlanStatus.COMPLETED
                    self.db.save_plan_state(plan)
                    self.db.log_plan_event(plan.plan_id, "plan_completed")
                    outputs = [f"• {t.description}: {t.output}" for t in plan.tasks if t.output]
                    summary_text = "Plano executado com sucesso.\n" + "\n".join(outputs) if outputs else "Plano executado com sucesso."
                    return self._build_summary(plan, summary_text)

                # Se não há prontas e não terminou, pode haver impasse ou dependência não resolvida
                plan.status = PlanStatus.FAILED
                self.db.save_plan_state(plan)
                return self._build_summary(plan, "Impasse no fluxo de execução do plano.", error="DEADLOCK")

            # 4. Executa a próxima tarefa pronta
            task = ready_tasks[0]

            # Checa idempotência
            idemp_key = task.idempotency_key or f"{plan.plan_id}:{task.task_id}"
            cached_result = self.db.get_idempotency(idemp_key)
            if cached_result:
                LOGGER.info("Tarefa [%s] reutilizando resultado idempotente em cache.", task.task_id)
                task.status = TaskStatus.COMPLETED
                task.result = cached_result
                task.output = cached_result.get("output", "Concluído via cache idempotente.")
                self.db.update_task_state(plan.plan_id, task)
                continue

            # Contexto de execução seguro
            context = SkillExecutionContext(
                session_id=plan.session_id,
                correlation_id=plan.correlation_id,
                plan_id=plan.plan_id,
                task_id=task.task_id,
                workspace=plan.workspace,
                confirmation_token=task.confirmation_token,
            )

            task.status = TaskStatus.RUNNING
            task.attempts += 1
            self.db.update_task_state(plan.plan_id, task)
            self.db.log_plan_event(plan.plan_id, "task_started", task_id=task.task_id, payload={"skill": task.skill_id})

            # Despacha para o SkillDispatcher sob governança de políticas
            result: SkillResult = self.dispatcher.dispatch(task.skill_id, task.input, context)

            if result.requires_approval:
                task.status = TaskStatus.WAITING_APPROVAL
                task.confirmation_token = result.confirmation_token
                plan.status = PlanStatus.WAITING_APPROVAL
                self.db.update_task_state(plan.plan_id, task)
                self.db.update_plan_status(plan.plan_id, plan.status.value)
                self.db.log_plan_event(
                    plan.plan_id,
                    "task_waiting_approval",
                    task_id=task.task_id,
                    payload={"approval_required": True},
                )
                return self._build_summary(
                    plan,
                    f"A etapa '{task.description}' requer sua autorização explícita. Diga CONFIRMAR para autorizar.",
                    waiting_task_id=task.task_id,
                    token=result.confirmation_token,
                )

            if result.success:
                task.status = TaskStatus.COMPLETED
                task.output = result.output
                task.result = result.data
                self.db.update_task_state(plan.plan_id, task)
                self.db.log_plan_event(plan.plan_id, "task_completed", task_id=task.task_id)
                # Grava resultado para chave de idempotência
                self.db.record_idempotency(idemp_key, plan.plan_id, task.task_id, {"output": result.output, "data": result.data})
            else:
                task.error = result.error or result.output
                task.status = TaskStatus.FAILED
                self.db.update_task_state(plan.plan_id, task)
                self.db.log_plan_event(plan.plan_id, "task_failed", task_id=task.task_id, payload={"error": task.error})

    def cancel_plan(self, plan_id: str) -> bool:
        """Sinaliza cancelamento cooperativo para o plano."""
        with self._lock:
            self._cancelled_plans.add(plan_id)
            plan = self._active_plans.get(plan_id)
            if plan:
                plan.status = PlanStatus.CANCELLED
                for t in plan.tasks:
                    if t.status in {TaskStatus.PENDING, TaskStatus.READY, TaskStatus.RUNNING}:
                        t.status = TaskStatus.CANCELLED
            self.db.update_plan_status(plan_id, PlanStatus.CANCELLED.value)
            self.db.log_plan_event(plan_id, "plan_cancelled_by_user")
            return True

    def resume_plan_with_approval(
        self,
        plan_id: str,
        task_id: str,
        token: str,
    ) -> PlanExecutionSummary:
        """Retoma execução de um plano após o usuário fornecer token de confirmação."""
        with self._lock:
            plan = self._active_plans.get(plan_id)
            if not plan:
                # Tenta carregar do banco de dados
                plan_data = self.db.get_plan_state(plan_id)
                if not plan_data:
                    return PlanExecutionSummary(
                        plan_id=plan_id,
                        status=PlanStatus.FAILED,
                        completed_tasks=[],
                        failed_tasks=[],
                        skipped_tasks=[],
                        error="Plano não encontrado para retomada.",
                    )
                # Reconstrói objeto PlanDefinition
                from jarvis.tools_engine.policy_engine import RiskLevel
                tasks = [
                    TaskDefinition(
                        task_id=td["task_id"],
                        skill_id=td["skill_id"],
                        description=td["description"],
                        input=td["input"],
                        dependencies=td["dependencies"],
                        risk_level=RiskLevel(td["risk_level"]),
                        requires_approval=bool(td["requires_approval"]),
                        status=TaskStatus(td["status"]),
                        attempts=td["attempts"],
                        max_attempts=td["max_attempts"],
                        result=td["result"],
                        output=td.get("output"),
                        error=td.get("error"),
                        idempotency_key=td.get("idempotency_key", ""),
                        confirmation_token=td.get("confirmation_token"),
                    )
                    for td in plan_data["tasks"]
                ]
                plan = PlanDefinition(
                    plan_id=plan_data["plan_id"],
                    session_id=plan_data["session_id"],
                    correlation_id=plan_data["correlation_id"],
                    workspace=plan_data["workspace"],
                    objective=plan_data["objective"],
                    status=PlanStatus(plan_data["status"]),
                    execution_policy=plan_data["execution_policy"],
                    created_at=plan_data["created_at"],
                    updated_at=plan_data["updated_at"],
                    tasks=tasks,
                )
                self._active_plans[plan_id] = plan

        target_task = next((t for t in plan.tasks if t.task_id == task_id), None)
        if not target_task:
            return self._build_summary(plan, "Tarefa não localizada para aprovação.", error="TASK_NOT_FOUND")

        target_task.confirmation_token = token
        target_task.status = TaskStatus.READY
        plan.status = PlanStatus.RUNNING
        self.db.update_task_state(plan.plan_id, target_task)

        return self.execute_plan(plan, resume=True)

    def recover_interrupted_plans(self) -> list[PlanDefinition]:
        """Varre o banco e recupera planos que estavam pendentes ou interrompidos."""
        interrupted = self.db.list_interrupted_plans()
        recovered: list[PlanDefinition] = []

        from jarvis.tools_engine.policy_engine import RiskLevel

        for p_data in interrupted:
            tasks: list[TaskDefinition] = []
            for td in p_data["tasks"]:
                t_status = TaskStatus(td["status"])
                # Se a tarefa estava RUNNING quando o processo caiu:
                if t_status == TaskStatus.WAITING_APPROVAL:
                    # Approval tokens are volatile and must never survive a restart.
                    t_status = TaskStatus.RECOVERY_REQUIRED
                elif t_status == TaskStatus.RUNNING:
                    # Verifica se a skill correspondente é idempotente
                    skill = self.dispatcher.registry.get(td["skill_id"])
                    if skill and skill.idempotent:
                        t_status = TaskStatus.READY  # Pode ser retomada com segurança
                    else:
                        t_status = TaskStatus.RECOVERY_REQUIRED  # Exige confirmação humana!

                tasks.append(
                    TaskDefinition(
                        task_id=td["task_id"],
                        skill_id=td["skill_id"],
                        description=td["description"],
                        input=td["input"],
                        dependencies=td["dependencies"],
                        risk_level=RiskLevel(td["risk_level"]),
                        requires_approval=bool(td["requires_approval"]),
                        status=t_status,
                        attempts=td["attempts"],
                        max_attempts=td["max_attempts"],
                        result=td["result"],
                        output=td.get("output"),
                        error=td.get("error"),
                        idempotency_key=td.get("idempotency_key", ""),
                        confirmation_token=None,
                    )
                )

            plan_status = PlanStatus.RECOVERY_REQUIRED if any(t.status == TaskStatus.RECOVERY_REQUIRED for t in tasks) else PlanStatus.INTERRUPTED
            plan = PlanDefinition(
                plan_id=p_data["plan_id"],
                session_id=p_data["session_id"],
                correlation_id=p_data["correlation_id"],
                workspace=p_data["workspace"],
                objective=p_data["objective"],
                status=plan_status,
                execution_policy=p_data["execution_policy"],
                created_at=p_data["created_at"],
                updated_at=p_data["updated_at"],
                tasks=tasks,
            )
            self.db.save_plan_state(plan)
            recovered.append(plan)

        return recovered

    def _build_summary(
        self,
        plan: PlanDefinition,
        output_text: str,
        waiting_task_id: str | None = None,
        token: str | None = None,
        error: str | None = None,
    ) -> PlanExecutionSummary:
        completed = [t.task_id for t in plan.tasks if t.status == TaskStatus.COMPLETED]
        failed = [t.task_id for t in plan.tasks if t.status == TaskStatus.FAILED]
        skipped = [t.task_id for t in plan.tasks if t.status == TaskStatus.SKIPPED]

        return PlanExecutionSummary(
            plan_id=plan.plan_id,
            status=plan.status,
            completed_tasks=completed,
            failed_tasks=failed,
            skipped_tasks=skipped,
            pending_approval_task=waiting_task_id,
            confirmation_token=token,
            output_summary=output_text,
            error=error,
        )
