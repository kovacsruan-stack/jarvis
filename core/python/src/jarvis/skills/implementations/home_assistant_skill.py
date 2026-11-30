from __future__ import annotations

from typing import Any

from jarvis.home_assistant import HomeAssistantClient
from jarvis.skills.contracts import Skill, SkillExecutionContext, SkillResult
from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.tools_engine.schemas import ParameterSchema, ToolSchema


class HomeAssistantControlSkill(Skill):
    """Controls one explicitly selected Home Assistant light group or scene."""

    ACTIONS = ("lights_on", "lights_off", "activate_scene")
    ALL_LIGHTS_ALIASES = frozenset({
        "all", "all lights", "todos", "todas", "todas as luzes", "luzes",
    })

    def __init__(self, client: HomeAssistantClient | None) -> None:
        self._client = client

    @property
    def skill_id(self) -> str:
        return "home_assistant_control"

    @property
    def name(self) -> str:
        return "Controle Home Assistant"

    @property
    def description(self) -> str:
        return (
            "Controla lâmpadas ou ativa uma cena específica no Home Assistant "
            "local, sempre com aprovação explícita R2."
        )

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(
                    name="action",
                    type_=str,
                    required=True,
                    description="lights_on, lights_off ou activate_scene",
                    allowed_values=list(self.ACTIONS),
                ),
                ParameterSchema(
                    name="target",
                    type_=str,
                    required=True,
                    description="Nome da lâmpada/grupo/cena. Use 'todas as luzes' somente quando solicitado.",
                ),
            ],
        )

    @property
    def risk_level(self) -> RiskLevel:
        if self._client is None or not self._client.is_configured:
            return RiskLevel.R0_QUERY
        return RiskLevel.R2_RECOVERABLE_CHANGE

    @property
    def idempotent(self) -> bool:
        # A ativação de cena pode disparar efeitos não idempotentes.
        return False

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        if self._client is None or not self._client.is_configured:
            return SkillResult(
                success=False,
                output="A integração Home Assistant está habilitada, mas não possui credencial disponível.",
                error="HOME_ASSISTANT_NOT_CONFIGURED",
            )

        action = args["action"]
        target = args["target"].strip()
        if not target:
            return SkillResult(
                success=False,
                output="Informe o nome exato da lâmpada, grupo ou cena.",
                error="TARGET_REQUIRED",
            )

        if action in {"lights_on", "lights_off"}:
            query = None if target.casefold() in self.ALL_LIGHTS_ALIASES else target
            result = self._client.control_lights(
                turn_on=action == "lights_on",
                target_query=query,
            )
        elif action == "activate_scene":
            result = self._client.activate_scene(target)
        else:
            return SkillResult(
                success=False,
                output="Ação Home Assistant não reconhecida.",
                error="INVALID_ACTION",
            )

        return SkillResult(
            success=result.success,
            output=result.message,
            data={
                "entity_ids": list(result.entity_ids),
                "entity_names": list(result.entity_names),
                "error_code": result.error_code,
            },
            error=result.error_code,
        )
