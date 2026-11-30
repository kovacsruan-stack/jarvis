"""Contratos e Schemas do Sistema de Skills do JARVIS 2.0.

Define a interface padrão e fortemente tipada que toda habilidade (Skill)
deve implementar para ser registrada, validada e despachada de forma segura.
"""
from __future__ import annotations

import abc
from dataclasses import dataclass, field
from typing import Any

from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.tools_engine.schemas import ToolSchema


@dataclass(frozen=True)
class SkillExecutionContext:
    session_id: str
    correlation_id: str
    plan_id: str
    task_id: str
    workspace: str
    actor: str = "assistant"
    confirmation_token: str | None = None


@dataclass(frozen=True)
class SkillResult:
    success: bool
    output: str
    data: dict[str, Any] = field(default_factory=dict)
    error: str | None = None
    requires_approval: bool = False
    confirmation_token: str | None = None


class Skill(abc.ABC):
    """Classe base abstrata para todas as Skills do JARVIS."""

    @property
    @abc.abstractmethod
    def skill_id(self) -> str:
        """Identificador único da Skill (ex: 'system_info', 'open_app')."""
        ...

    @property
    @abc.abstractmethod
    def name(self) -> str:
        """Nome legível para humanos."""
        ...

    @property
    @abc.abstractmethod
    def description(self) -> str:
        """Descrição concisa do propósito e capacidades da Skill."""
        ...

    @property
    def version(self) -> str:
        return "1.0.0"

    @property
    @abc.abstractmethod
    def input_schema(self) -> ToolSchema:
        """Schema formal de validação dos argumentos de entrada."""
        ...

    @property
    def required_permissions(self) -> tuple[str, ...]:
        return ("safe",)

    @property
    @abc.abstractmethod
    def risk_level(self) -> RiskLevel:
        """Classificação canônica de risco (R0 a R4)."""
        ...

    @property
    def timeout_sec(self) -> float:
        return 10.0

    @property
    def supports_cancellation(self) -> bool:
        return True

    @property
    def idempotent(self) -> bool:
        return False

    @property
    def workspace_scope(self) -> str | None:
        """Restringe a Skill a um workspace específico, ou None para escopo global."""
        return None

    def validate_input(self, args: dict[str, Any]) -> dict[str, Any]:
        """Valida os parâmetros de entrada contra o schema formal."""
        return self.input_schema.validate(args)

    @abc.abstractmethod
    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        """Executa a habilidade dentro do contexto seguro fornecido."""
        ...

    def cancel(self) -> bool:
        """Tenta interromper a execução da habilidade."""
        return self.supports_cancellation

    def get_metadata(self) -> dict[str, Any]:
        """Retorna dicionário de metadados para inspeção e auditoria."""
        return {
            "skill_id": self.skill_id,
            "name": self.name,
            "description": self.description,
            "version": self.version,
            "risk_level": self.risk_level.value,
            "timeout_sec": self.timeout_sec,
            "supports_cancellation": self.supports_cancellation,
            "idempotent": self.idempotent,
            "workspace_scope": self.workspace_scope,
        }
