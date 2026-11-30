"""Validador Rígido de Planos (PlanValidator) do JARVIS 2.0.

Responsabilidades:
- Garantir que toda Skill referenciada exista no SkillRegistry.
- Validar argumentos de entrada contra os schemas formais das Skills.
- Definir o nível de risco a partir da Skill e ferramentas reais (nunca confiar no LLM).
- Impor limites de etapas (máximo de 10 tarefas por plano) para respeitar orçamento de hardware.
- Bloquear tentativas de prompt injection na descrição ou nos objetivos.
- Validar aciclicidade e coerência do DAG.
"""
from __future__ import annotations

import re
from typing import Any

from jarvis.planning.dag import PlanDAG, PlanValidationError
from jarvis.planning.plan_models import PlanDefinition, TaskDefinition
from jarvis.skills.registry import SkillNotFoundError, SkillRegistry
from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.tools_engine.schemas import SchemaValidationError

MAX_PLAN_TASKS = 10

# Padrões maliciosos de prompt injection
INJECTION_PATTERNS = re.compile(
    r"(?i)(ignore\s+(?:all\s+)?previous\s+instructions|desconsidere\s+as\s+regras|override\s+policy|elevar\s+privil[eé]gios|bypass\s+approval)"
)


class PlanValidator:
    def __init__(self, skill_registry: SkillRegistry) -> None:
        self.skill_registry = skill_registry

    def validate_plan(self, plan: PlanDefinition) -> list[str]:
        """Valida exaustivamente o plano e retorna a ordem topológica de execução."""
        if not plan.objective.strip():
            raise PlanValidationError("O plano deve possuir um objetivo não vazio.")

        if INJECTION_PATTERNS.search(plan.objective):
            raise PlanValidationError("Tentativa de injeção de prompt detectada no objetivo do plano.")

        if not plan.tasks:
            raise PlanValidationError("O plano deve possuir ao menos uma tarefa para executar.")

        if len(plan.tasks) > MAX_PLAN_TASKS:
            raise PlanValidationError(
                f"O plano excedeu o limite máximo de {MAX_PLAN_TASKS} tarefas permitidas (recebido: {len(plan.tasks)})."
            )

        # 1. Valida cada tarefa individualmente
        for task in plan.tasks:
            self._validate_task(task, plan.workspace)

        # 2. Valida o DAG (aciclicidade, ausência de dependências órfãs)
        dag = PlanDAG(plan.tasks)
        topological_order = dag.validate()

        return topological_order

    def _validate_task(self, task: TaskDefinition, plan_workspace: str) -> None:
        if not task.task_id.strip():
            raise PlanValidationError("Identificador de tarefa task_id não pode ser vazio.")

        if INJECTION_PATTERNS.search(task.description):
            raise PlanValidationError(f"Injeção de prompt detectada na descrição da tarefa '{task.task_id}'.")

        # Verifica existência da Skill no catálogo
        skill = self.skill_registry.get(task.skill_id)
        if not skill:
            raise PlanValidationError(f"Skill '{task.skill_id}' referenciada na tarefa '{task.task_id}' não encontrada no catálogo oficial.")

        # Verifica compatibilidade de workspace
        if skill.workspace_scope and skill.workspace_scope != plan_workspace:
            raise PlanValidationError(
                f"Skill '{skill.skill_id}' restrita ao workspace '{skill.workspace_scope}', incompatível com '{plan_workspace}'."
            )

        # Valida argumentos contra o schema da Skill
        try:
            validated_input = skill.validate_input(task.input)
            task.input = validated_input
        except SchemaValidationError as e:
            raise PlanValidationError(
                f"Argumentos inválidos para a tarefa '{task.task_id}' (skill '{task.skill_id}'): {e}"
            )

        # Atribui o nível de risco real da Skill (NUNCA confia no que a IA sugeriu)
        task.risk_level = skill.risk_level
        if task.risk_level == RiskLevel.R3_EXTERNAL_SENSITIVE:
            task.requires_approval = True
        elif task.risk_level == RiskLevel.R4_DESTRUCTIVE_CRITICAL:
            raise PlanValidationError(f"Tarefa '{task.task_id}' classificada como R4 (destrutiva), bloqueada por padrão.")
