"""Modelos de Dados de Planos e Tarefas do JARVIS 2.0.

Define as estruturas imutáveis e tipadas para planos hierárquicos e tarefas DAG.
"""
from __future__ import annotations

import datetime
import enum
import uuid
from dataclasses import dataclass, field
from typing import Any

from jarvis.tools_engine.policy_engine import RiskLevel


class PlanStatus(enum.Enum):
    PENDING = "pending"
    RUNNING = "running"
    WAITING_APPROVAL = "waiting_approval"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    INTERRUPTED = "interrupted"
    RECOVERY_REQUIRED = "recovery_required"


class TaskStatus(enum.Enum):
    PENDING = "pending"
    READY = "ready"
    RUNNING = "running"
    WAITING_APPROVAL = "waiting_approval"
    COMPLETED = "completed"
    FAILED = "failed"
    CANCELLED = "cancelled"
    SKIPPED = "skipped"
    RECOVERY_REQUIRED = "recovery_required"


@dataclass
class TaskDefinition:
    task_id: str
    skill_id: str
    description: str
    input: dict[str, Any]
    dependencies: list[str] = field(default_factory=list)
    risk_level: RiskLevel = RiskLevel.R0_QUERY
    requires_approval: bool = False
    status: TaskStatus = TaskStatus.PENDING
    attempts: int = 0
    max_attempts: int = 2
    result: dict[str, Any] = field(default_factory=dict)
    output: str | None = None
    error: str | None = None
    idempotency_key: str = ""
    confirmation_token: str | None = None


@dataclass
class PlanDefinition:
    plan_id: str
    session_id: str
    correlation_id: str
    workspace: str
    objective: str
    tasks: list[TaskDefinition]
    status: PlanStatus = PlanStatus.PENDING
    execution_policy: str = "stop_on_failure"  # stop_on_failure, continue_independent
    created_at: str = field(default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat())
    updated_at: str = field(default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat())

    @classmethod
    def create(
        cls,
        session_id: str,
        correlation_id: str,
        workspace: str,
        objective: str,
        tasks: list[TaskDefinition],
        execution_policy: str = "stop_on_failure",
        plan_id: str | None = None,
    ) -> PlanDefinition:
        pid = plan_id or str(uuid.uuid4())
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        return cls(
            plan_id=pid,
            session_id=session_id,
            correlation_id=correlation_id,
            workspace=workspace,
            objective=objective,
            tasks=tasks,
            status=PlanStatus.PENDING,
            execution_policy=execution_policy,
            created_at=now,
            updated_at=now,
        )
