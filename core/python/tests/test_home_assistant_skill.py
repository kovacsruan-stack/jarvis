from __future__ import annotations

import tempfile
from pathlib import Path

from jarvis.home_assistant import HomeAssistantResult
from jarvis.skills.contracts import SkillExecutionContext
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import HomeAssistantControlSkill
from jarvis.skills.registry import SkillRegistry
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.policy_engine import PolicyEngine


class FakeHomeAssistantClient:
    is_configured = True

    def __init__(self) -> None:
        self.light_calls: list[tuple[bool, str | None]] = []
        self.scene_calls: list[str] = []

    def control_lights(self, turn_on: bool, target_query: str | None = None) -> HomeAssistantResult:
        self.light_calls.append((turn_on, target_query))
        return HomeAssistantResult(
            success=True,
            message="Luzes atualizadas.",
            entity_ids=("light.sala",),
            entity_names=("Sala",),
        )

    def activate_scene(self, scene_query: str) -> HomeAssistantResult:
        self.scene_calls.append(scene_query)
        return HomeAssistantResult(
            success=True,
            message="Cena ativada.",
            entity_ids=("scene.noite",),
            entity_names=("Noite",),
        )


def build_dispatcher(client: FakeHomeAssistantClient):
    temp_dir = tempfile.TemporaryDirectory()
    registry = SkillRegistry()
    registry.register(HomeAssistantControlSkill(client))
    audit = AuditLog(log_file=Path(temp_dir.name) / "audit.jsonl")
    approvals = ApprovalService(default_ttl_sec=60)
    dispatcher = SkillDispatcher(
        registry=registry,
        policy_engine=PolicyEngine(r2_requires_confirmation=True),
        approval_service=approvals,
        audit_log=audit,
    )
    context = SkillExecutionContext(
        session_id="home-assistant-test",
        correlation_id="ha-correlation",
        plan_id="ha-plan",
        task_id="ha-control",
        workspace="personal",
        actor="test",
    )
    return temp_dir, dispatcher, context


def test_home_assistant_control_requires_exact_single_use_r2_approval():
    client = FakeHomeAssistantClient()
    temp_dir, dispatcher, context = build_dispatcher(client)
    try:
        args = {"action": "lights_on", "target": "sala"}
        pending = dispatcher.dispatch("home_assistant_control", args, context)

        assert pending.success is False
        assert pending.requires_approval is True
        assert pending.confirmation_token
        assert client.light_calls == []

        approved_context = SkillExecutionContext(
            session_id=context.session_id,
            correlation_id=context.correlation_id,
            plan_id=context.plan_id,
            task_id=context.task_id,
            workspace=context.workspace,
            actor=context.actor,
            confirmation_token=pending.confirmation_token,
        )
        executed = dispatcher.dispatch("home_assistant_control", args, approved_context)

        assert executed.success is True
        assert client.light_calls == [(True, "sala")]

        replayed = dispatcher.dispatch("home_assistant_control", args, approved_context)
        assert replayed.requires_approval is True
        assert client.light_calls == [(True, "sala")]
    finally:
        temp_dir.cleanup()


def test_home_assistant_all_lights_alias_requires_explicit_target_and_maps_to_all():
    client = FakeHomeAssistantClient()
    skill = HomeAssistantControlSkill(client)
    context = SkillExecutionContext(
        session_id="home-assistant-test",
        correlation_id="ha-all",
        plan_id="ha-plan",
        task_id="ha-all-lights",
        workspace="personal",
    )

    result = skill.execute({"action": "lights_off", "target": "todas as luzes"}, context)

    assert result.success is True
    assert client.light_calls == [(False, None)]


def test_home_assistant_scene_activation_uses_exact_scene_query():
    client = FakeHomeAssistantClient()
    skill = HomeAssistantControlSkill(client)
    context = SkillExecutionContext(
        session_id="home-assistant-test",
        correlation_id="ha-scene",
        plan_id="ha-plan",
        task_id="ha-scene",
        workspace="personal",
    )

    result = skill.execute({"action": "activate_scene", "target": "noite"}, context)

    assert result.success is True
    assert client.scene_calls == ["noite"]


def test_home_assistant_skill_refuses_missing_client():
    skill = HomeAssistantControlSkill(None)
    context = SkillExecutionContext(
        session_id="home-assistant-test",
        correlation_id="ha-missing",
        plan_id="ha-plan",
        task_id="ha-missing",
        workspace="personal",
    )

    result = skill.execute({"action": "lights_on", "target": "sala"}, context)

    assert result.success is False
    assert result.error == "HOME_ASSISTANT_NOT_CONFIGURED"
    assert result.data == {}
