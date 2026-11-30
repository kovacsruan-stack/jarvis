"""
Testes automatizados do ExecutionManager da Sprint 3.
Valida máquina de estados, execução de DAG, cancelamento cooperativo, aprovações,
idempotência e recuperação de falhas/reinício.
"""

import pytest
import tempfile
import shutil
from pathlib import Path
from typing import Any

from jarvis.planning.plan_models import PlanDefinition, TaskDefinition, PlanStatus, TaskStatus
from jarvis.application.execution_manager import ExecutionManager, PlanExecutionSummary
from jarvis.skills.contracts import Skill, SkillExecutionContext, SkillResult
from jarvis.skills.registry import SkillRegistry
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.tools_engine.policy_engine import PolicyEngine, RiskLevel
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.schemas import ToolSchema, ParameterSchema
from jarvis.memory.database import MemoryManager


class StepSkill(Skill):
    @property
    def skill_id(self) -> str:
        return "step_skill"

    @property
    def name(self) -> str:
        return "Step Skill"

    @property
    def description(self) -> str:
        return "Skill de passo para testes"

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R0_QUERY

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="step_name", type_=str, required=True, description="Nome do passo"),
                ParameterSchema(name="should_fail", type_=bool, required=False, default=False, description="Simular falha"),
            ],
        )

    @property
    def idempotent(self) -> bool:
        return True

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        if validated.get("should_fail"):
            return SkillResult(success=False, output=f"Falha forçada em {validated['step_name']}", error="STEP_FAILED")
        return SkillResult(success=True, output=f"sucesso_{validated['step_name']}", data={"step": validated["step_name"]})


class SensitiveStepSkill(Skill):
    @property
    def skill_id(self) -> str:
        return "sensitive_step_skill"

    @property
    def name(self) -> str:
        return "Sensitive Step Skill"

    @property
    def description(self) -> str:
        return "Skill que requer aprovação R3"

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R3_EXTERNAL_SENSITIVE

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="target", type_=str, required=True, description="Alvo"),
            ],
        )

    @property
    def idempotent(self) -> bool:
        return False

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        return SkillResult(success=True, output=f"Executado em {validated['target']}", data={"target": validated["target"]})


@pytest.fixture
def execution_env():
    temp_dir = tempfile.mkdtemp()
    db_path = Path(temp_dir) / "test_exec.db"
    audit_path = Path(temp_dir) / "test_exec_audit.jsonl"

    mem_mgr = MemoryManager(db_path=db_path)
    audit_log = AuditLog(log_file=audit_path)
    policy_engine = PolicyEngine()
    approval_service = ApprovalService(default_ttl_sec=60)

    registry = SkillRegistry()
    registry.register(StepSkill())
    registry.register(SensitiveStepSkill())

    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=policy_engine,
        approval_service=approval_service,
        audit_log=audit_log,
    )

    manager = ExecutionManager(
        dispatcher=dispatcher,
        memory_manager=mem_mgr,
    )

    yield {
        "manager": manager,
        "dispatcher": dispatcher,
        "mem_mgr": mem_mgr,
        "approval_service": approval_service,
        "temp_dir": temp_dir,
    }

    shutil.rmtree(temp_dir, ignore_errors=True)


def test_execution_manager_successful_linear_plan(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]

    t1 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "passo_1"})
    t2 = TaskDefinition(task_id="t2", skill_id="step_skill", description="p2", input={"step_name": "passo_2"}, dependencies=["t1"])

    plan = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Execução linear completa",
        tasks=[t1, t2],
    )

    summary = manager.execute_plan(plan)
    assert summary.status == PlanStatus.COMPLETED
    assert len(summary.completed_tasks) == 2
    assert len(summary.failed_tasks) == 0


def test_execution_manager_task_failure_skips_dependents(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]

    t1 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "passo_1", "should_fail": True})
    t2 = TaskDefinition(task_id="t2", skill_id="step_skill", description="p2", input={"step_name": "passo_2"}, dependencies=["t1"])

    plan = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Falha em t1 deve pular t2",
        tasks=[t1, t2],
        execution_policy="stop_on_failure",
    )

    summary = manager.execute_plan(plan)
    assert summary.status == PlanStatus.FAILED
    assert "t1" in summary.failed_tasks
    assert "t2" in summary.skipped_tasks


def test_execution_manager_pause_and_resume_with_approval(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]

    t1 = TaskDefinition(task_id="t1", skill_id="sensitive_step_skill", description="p_sensivel", input={"target": "banco_de_dados"})
    t2 = TaskDefinition(task_id="t2", skill_id="step_skill", description="pos_sensivel", input={"step_name": "pos_sensivel"}, dependencies=["t1"])

    plan = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Plano com aprovação",
        tasks=[t1, t2],
    )

    # Execução inicial pausa em t1 aguardando aprovação
    summary1 = manager.execute_plan(plan)
    assert summary1.status == PlanStatus.WAITING_APPROVAL
    assert summary1.confirmation_token is not None
    assert summary1.pending_approval_task == "t1"

    token = summary1.confirmation_token

    # Retomar plano com o token
    summary2 = manager.resume_plan_with_approval(plan.plan_id, "t1", token)
    assert summary2.status == PlanStatus.COMPLETED
    assert "t1" in summary2.completed_tasks
    assert "t2" in summary2.completed_tasks


def test_approval_tokens_are_not_persisted_and_recovery_requires_human_review(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]
    mem_mgr: MemoryManager = env["mem_mgr"]

    task = TaskDefinition(
        task_id="approval_task",
        skill_id="sensitive_step_skill",
        description="sensitive operation",
        input={"target": "destination"},
    )
    plan = PlanDefinition.create(
        session_id="approval-session",
        correlation_id="approval-correlation",
        workspace="personal",
        objective="Plan with pending approval",
        tasks=[task],
    )

    summary = manager.execute_plan(plan)
    assert summary.status == PlanStatus.WAITING_APPROVAL
    assert summary.confirmation_token

    persisted = mem_mgr.get_plan_state(plan.plan_id)
    assert persisted is not None
    assert persisted["tasks"][0]["confirmation_token"] is None

    recovered = manager.recover_interrupted_plans()
    assert len(recovered) == 1
    assert recovered[0].status == PlanStatus.RECOVERY_REQUIRED
    assert recovered[0].tasks[0].status == TaskStatus.RECOVERY_REQUIRED
    assert recovered[0].tasks[0].confirmation_token is None


def test_execution_manager_cooperative_cancellation(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]

    t1 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "p1"})
    t2 = TaskDefinition(task_id="t2", skill_id="step_skill", description="p2", input={"step_name": "p2"}, dependencies=["t1"])

    plan = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Plano para ser cancelado",
        tasks=[t1, t2],
    )

    manager.cancel_plan(plan.plan_id)
    summary = manager.execute_plan(plan)
    assert summary.status == PlanStatus.CANCELLED


def test_execution_manager_idempotency_caching(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]

    t1 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "mesmo_passo"}, idempotency_key="idemp_key_1")
    plan1 = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Primeira execução",
        tasks=[t1],
    )
    s1 = manager.execute_plan(plan1)
    assert s1.status == PlanStatus.COMPLETED

    # Segunda execução com a mesma chave de idempotência
    t2 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "mesmo_passo"}, idempotency_key="idemp_key_1")
    plan2 = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Segunda execução idêntica",
        tasks=[t2],
    )
    s2 = manager.execute_plan(plan2)
    assert s2.status == PlanStatus.COMPLETED


def test_execution_manager_interrupted_plans_recovery(execution_env):
    env = execution_env
    manager: ExecutionManager = env["manager"]
    db: MemoryManager = env["mem_mgr"]

    # Simular plano que ficou como 'running' devido a crash do processo
    t1 = TaskDefinition(task_id="t1", skill_id="step_skill", description="p1", input={"step_name": "p1"})
    t2 = TaskDefinition(
        task_id="t2",
        skill_id="sensitive_step_skill",
        description="p2",
        input={"target": "non_idempotent"},
        dependencies=["t1"],
        status=TaskStatus.RUNNING,
    )
    plan = PlanDefinition.create(
        session_id="s1",
        correlation_id="c1",
        workspace="personal",
        objective="Plano interrompido abruptamente",
        tasks=[t1, t2],
    )
    plan.status = PlanStatus.RUNNING

    db.save_plan_state(plan)

    # Executa rotina de recuperação
    recovered = manager.recover_interrupted_plans()
    assert len(recovered) >= 1
    rec_plan = next((p for p in recovered if p.plan_id == plan.plan_id), None)
    assert rec_plan is not None
    # Como t2 não é idempotente e estava RUNNING, deve exigir confirmação
    assert rec_plan.status == PlanStatus.RECOVERY_REQUIRED
