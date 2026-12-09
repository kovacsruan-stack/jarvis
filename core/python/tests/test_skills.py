"""
Testes automatizados do Sistema de Skills da Sprint 3.
Valida SkillRegistry, SkillDispatcher, SkillExecutionContext, esquemas e políticas R0-R4.
"""

import pytest
import tempfile
import shutil
from pathlib import Path
from typing import Any

from jarvis.skills.contracts import Skill, SkillExecutionContext, SkillResult
from jarvis.skills.registry import SkillRegistry, DuplicateSkillError, SkillNotFoundError
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations.basic_skills import (
    SystemInfoSkill,
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
)
from jarvis.tools_engine.policy_engine import PolicyEngine, RiskLevel
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.schemas import ToolSchema, ParameterSchema
from jarvis.memory.database import MemoryManager
from jarvis.memory.service import MemoryService


class DummySkill(Skill):
    @property
    def skill_id(self) -> str:
        return "dummy_skill"

    @property
    def name(self) -> str:
        return "Dummy Skill"

    @property
    def description(self) -> str:
        return "Skill de teste para validação de schema e execução"

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R0_QUERY

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="message", type_=str, required=True, description="Mensagem"),
                ParameterSchema(name="count", type_=int, required=False, default=1, description="Contagem"),
            ],
        )

    @property
    def idempotent(self) -> bool:
        return True

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        return SkillResult(
            success=True,
            output=f"Echo: {validated['message']}",
            data={"echo": validated["message"], "actor": context.actor},
        )


class HighRiskDummySkill(Skill):
    @property
    def skill_id(self) -> str:
        return "high_risk_skill"

    @property
    def name(self) -> str:
        return "High Risk Skill"

    @property
    def description(self) -> str:
        return "Skill R3 de alto risco"

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R3_EXTERNAL_SENSITIVE

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="action", type_=str, required=True, description="Ação"),
            ],
        )

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        return SkillResult(
            success=True,
            output=f"Performed: {validated['action']}",
            data={"performed": validated["action"]},
        )


@pytest.fixture
def temp_audit_and_memory():
    temp_dir = tempfile.mkdtemp()
    db_path = Path(temp_dir) / "test_memory.db"
    audit_path = Path(temp_dir) / "audit.jsonl"

    mem_mgr = MemoryManager(db_path=db_path)
    mem_svc = MemoryService(manager=mem_mgr)
    audit_log = AuditLog(log_file=audit_path)
    policy_engine = PolicyEngine()
    approval_service = ApprovalService(default_ttl_sec=60)

    yield {
        "mem_mgr": mem_mgr,
        "mem_svc": mem_svc,
        "audit_log": audit_log,
        "policy_engine": policy_engine,
        "approval_service": approval_service,
        "temp_dir": temp_dir,
    }

    shutil.rmtree(temp_dir, ignore_errors=True)


def test_skill_registry_registration_and_lookup():
    registry = SkillRegistry()
    skill = DummySkill()
    registry.register(skill)

    assert registry.has_skill("dummy_skill")
    assert registry.get("dummy_skill") == skill
    assert "dummy_skill" in [s.skill_id for s in registry.list_skills()]


def test_skill_registry_duplicate_rejection():
    registry = SkillRegistry()
    skill1 = DummySkill()
    skill2 = DummySkill()
    registry.register(skill1)

    with pytest.raises(DuplicateSkillError):
        registry.register(skill2)


def test_skill_registry_not_found():
    registry = SkillRegistry()
    assert registry.get("non_existent_skill") is None
    with pytest.raises(SkillNotFoundError):
        registry.get_or_raise("non_existent_skill")


def test_skill_dispatcher_successful_execution(temp_audit_and_memory):
    fixture = temp_audit_and_memory
    registry = SkillRegistry()
    registry.register(DummySkill())

    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=fixture["policy_engine"],
        approval_service=fixture["approval_service"],
        audit_log=fixture["audit_log"],
    )

    ctx = SkillExecutionContext(
        session_id="s1",
        correlation_id="c1",
        plan_id="p1",
        task_id="t1",
        workspace="personal",
        actor="user_ruan",
    )

    result = dispatcher.dispatch("dummy_skill", {"message": "Olá Jarvis", "count": 2}, ctx)
    assert result.success is True
    assert result.data["echo"] == "Olá Jarvis"
    assert result.data["actor"] == "user_ruan"


def test_skill_dispatcher_timeout_returns_without_waiting(temp_audit_and_memory):
    import threading
    import time

    release_worker = threading.Event()

    class SlowSkill(DummySkill):
        @property
        def skill_id(self) -> str:
            return "slow_skill"

        @property
        def timeout_sec(self) -> float:
            return 0.05

        def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
            release_worker.wait(timeout=1.0)
            return SkillResult(success=True, output="finished")

    fixture = temp_audit_and_memory
    registry = SkillRegistry()
    registry.register(SlowSkill())
    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=fixture["policy_engine"],
        approval_service=fixture["approval_service"],
        audit_log=fixture["audit_log"],
    )
    context = SkillExecutionContext(
        session_id="timeout-session", correlation_id="timeout-correlation",
        plan_id="timeout-plan", task_id="timeout-task", workspace="personal",
    )

    started = time.perf_counter()
    result = dispatcher.dispatch("slow_skill", {"message": "wait"}, context)
    elapsed = time.perf_counter() - started
    release_worker.set()

    assert not result.success
    assert result.error == "TIMEOUT"
    assert elapsed < 0.25


def test_skill_dispatcher_schema_validation_failure(temp_audit_and_memory):
    fixture = temp_audit_and_memory
    registry = SkillRegistry()
    registry.register(DummySkill())

    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=fixture["policy_engine"],
        approval_service=fixture["approval_service"],
        audit_log=fixture["audit_log"],
    )

    ctx = SkillExecutionContext(
        session_id="s1",
        correlation_id="c1",
        plan_id="p1",
        task_id="t1",
        workspace="personal",
    )

    # Ausência de campo obrigatório 'message'
    result = dispatcher.dispatch("dummy_skill", {"count": 5}, ctx)
    assert result.success is False
    assert "obrigatório" in result.output.lower() or "inválidos" in result.output.lower()


def test_skill_dispatcher_r3_approval_required(temp_audit_and_memory):
    fixture = temp_audit_and_memory
    registry = SkillRegistry()
    registry.register(HighRiskDummySkill())

    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=fixture["policy_engine"],
        approval_service=fixture["approval_service"],
        audit_log=fixture["audit_log"],
    )

    ctx = SkillExecutionContext(
        session_id="s1",
        correlation_id="c1",
        plan_id="plan-123",
        task_id="task-456",
        workspace="personal",
    )

    result = dispatcher.dispatch("high_risk_skill", {"action": "reformat_drive"}, ctx)
    assert result.success is False
    assert result.requires_approval is True
    assert result.confirmation_token is not None

    token = result.confirmation_token

    # Reexecutar com o token de aprovação fornecido no contexto
    ctx_approved = SkillExecutionContext(
        session_id="s1",
        correlation_id="c1",
        plan_id="plan-123",
        task_id="task-456",
        workspace="personal",
        confirmation_token=token,
    )
    res_approved = dispatcher.dispatch("high_risk_skill", {"action": "reformat_drive"}, ctx_approved)
    assert res_approved.success is True
    assert res_approved.data["performed"] == "reformat_drive"


def test_basic_skills_execution(temp_audit_and_memory):
    fixture = temp_audit_and_memory
    registry = SkillRegistry()
    registry.register(SystemInfoSkill())
    registry.register(SaveMemorySkill(memory_service=fixture["mem_svc"]))
    registry.register(QueryMemorySkill(memory_service=fixture["mem_svc"]))
    registry.register(SearchFileSkill())
    registry.register(OpenAppSkill())

    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=fixture["policy_engine"],
        approval_service=fixture["approval_service"],
        audit_log=fixture["audit_log"],
    )

    ctx = SkillExecutionContext(
        session_id="s1",
        correlation_id="c1",
        plan_id="p1",
        task_id="t1",
        workspace="personal",
    )

    # 1. System Info
    res_sys = dispatcher.dispatch("system_info", {}, ctx)
    assert res_sys.success is True
    assert "operacional" in res_sys.output.lower()

    # 2. Save Memory
    res_save = dispatcher.dispatch(
        "save_memory",
        {"key": "pref_dark", "value": "Modo escuro ativado", "category": "preference"},
        ctx,
    )
    assert res_save.success is True

    # 3. Query Memory
    res_query = dispatcher.dispatch("query_memory", {"query": "escuro"}, ctx)
    assert res_query.success is True
    assert len(res_query.data["items"]) >= 1

    # 4. Search File — create a uniquely named fixture under an approved root.
    search_root = Path.home() / "Documents"
    root_was_created = not search_root.exists()
    search_root.mkdir(parents=True, exist_ok=True)
    search_fixture = search_root / f"jarvis-search-fixture-{ctx.task_id}.txt"
    try:
        search_fixture.write_text("fixture content", encoding="utf-8")
        res_file = dispatcher.dispatch(
            "search_file",
            {"filename": search_fixture.stem, "folder": str(search_root)},
            ctx,
        )
        assert res_file.success is True
        assert str(search_fixture) in res_file.data["files"]
    finally:
        search_fixture.unlink(missing_ok=True)
        if root_was_created:
            search_root.rmdir()
