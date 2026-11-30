"""Registro Central de Skills (SkillRegistry) do JARVIS 2.0.

Responsabilidades:
- Manter o catálogo de habilidades estaticamente autorizadas.
- Validar contratos no momento do registro.
- Impedir registro de habilidades duplicadas.
- Rejeitar solicitações para skills inexistentes.
- Filtrar skills disponíveis por Workspace.
- Impedir importação dinâmica arbitrária de código não autorizado.
"""
from __future__ import annotations

import logging
from typing import Any

from jarvis.skills.contracts import Skill

LOGGER = logging.getLogger(__name__)


class DuplicateSkillError(ValueError):
    """Lançada quando se tenta registrar uma Skill com ID já cadastrado."""
    pass


class SkillNotFoundError(KeyError):
    """Lançada quando uma Skill requisitada não existe no catálogo."""
    pass


class SkillRegistry:
    def __init__(self) -> None:
        self._skills: dict[str, Skill] = {}

    def register(self, skill: Skill) -> None:
        """Registra uma Skill no catálogo após validar identificador e contrato."""
        sid = skill.skill_id.strip().lower()
        if not sid:
            raise ValueError("O identificador skill_id não pode ser vazio.")

        if sid in self._skills:
            raise DuplicateSkillError(f"Skill com identificador '{sid}' já está registrada.")

        # Valida que possui schema
        if not skill.input_schema:
            raise ValueError(f"Skill '{sid}' deve possuir um input_schema válido.")

        self._skills[sid] = skill
        LOGGER.info("Skill registrada com sucesso: [%s] v%s (%s)", sid, skill.version, skill.risk_level.value)

    def get(self, skill_id: str) -> Skill | None:
        """Busca Skill pelo identificador (case-insensitive)."""
        return self._skills.get(skill_id.strip().lower())

    def get_or_raise(self, skill_id: str) -> Skill:
        """Busca Skill ou lança SkillNotFoundError."""
        skill = self.get(skill_id)
        if not skill:
            raise SkillNotFoundError(f"Skill '{skill_id}' não encontrada no catálogo oficial.")
        return skill

    def has_skill(self, skill_id: str) -> bool:
        """Verifica se a Skill existe no catálogo."""
        return skill_id.strip().lower() in self._skills

    def list_skills(self, workspace: str | None = None) -> list[Skill]:
        """Lista todas as Skills registradas, filtrando por compatibilidade de Workspace."""
        clean_ws = workspace.strip().lower() if workspace else None
        results: list[Skill] = []
        for s in self._skills.values():
            if s.workspace_scope is None or clean_ws is None or s.workspace_scope == clean_ws:
                results.append(s)
        return results
