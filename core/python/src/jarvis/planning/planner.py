"""Planejador Hierárquico Estruturado (HierarchicalPlanner) do JARVIS 2.0.

Responsabilidades:
- Interpretar objetivos complexos do usuário.
- Decompor solicitações em planos estruturados no formato DAG.
- Suportar decomposição determinística local (ultrarrápida) e síntese estruturada via IA.
- Submeter todo plano gerado à validação estrita do PlanValidator antes da execução.
"""
from __future__ import annotations

import json
import logging
import re
import uuid
from typing import Any

from jarvis.planning.dag import PlanValidationError
from jarvis.planning.plan_models import PlanDefinition, TaskDefinition
from jarvis.planning.validator import PlanValidator
from jarvis.providers.contracts import ChatMessage, CompletionRequest
from jarvis.providers.gateway import ProviderRouter
from jarvis.skills.registry import SkillRegistry
from jarvis.tools_engine.policy_engine import RiskLevel

LOGGER = logging.getLogger(__name__)


class HierarchicalPlanner:
    def __init__(
        self,
        skill_registry: SkillRegistry,
        validator: PlanValidator | None = None,
        router: ProviderRouter | None = None,
    ) -> None:
        self.skill_registry = skill_registry
        self.validator = validator or PlanValidator(self.skill_registry)
        self.router = router

    def plan_objective(
        self,
        objective: str,
        session_id: str,
        correlation_id: str,
        workspace: str = "personal",
    ) -> PlanDefinition:
        """Gera e valida um plano hierárquico estruturado a partir do objetivo do usuário."""
        clean_obj = objective.strip()
        if not clean_obj:
            raise PlanValidationError("Objetivo não pode ser vazio.")

        # 1. Tenta correspondência com decomposições determinísticas locais (< 5ms)
        plan = self._try_deterministic_plan(clean_obj, session_id, correlation_id, workspace)
        if plan is None:
            # 2. Se não for determinístico, gera plano via modelo de IA estruturado
            plan = self._generate_ai_plan(clean_obj, session_id, correlation_id, workspace)

        # 3. Valida o plano rigorosamente
        self.validator.validate_plan(plan)
        LOGGER.info("Plano gerado e validado com sucesso: plan_id=%s, tarefas=%d", plan.plan_id, len(plan.tasks))
        return plan

    def _try_deterministic_plan(
        self,
        objective: str,
        session_id: str,
        correlation_id: str,
        workspace: str,
    ) -> PlanDefinition | None:
        """Decomposição determinística local para padrões comuns sem necessidade de chamada à IA."""
        norm = objective.lower()

        # Exemplo A: "verificar sistema e salvar na memoria" / "consulte o sistema e guarde"
        if ("sistema" in norm or "cpu" in norm or "hardware" in norm) and ("salvar" in norm or "guarde" in norm or "lembre" in norm):
            tasks = [
                TaskDefinition(
                    task_id="task_1",
                    skill_id="system_info",
                    description="Consultar carga de hardware e sistema operacional",
                    input={},
                    dependencies=[],
                ),
                TaskDefinition(
                    task_id="task_2",
                    skill_id="save_memory",
                    description="Armazenar nota do status do sistema na memória",
                    input={"key": "ultimo_status_sistema", "value": "Status de hardware verificado com sucesso", "category": "fact"},
                    dependencies=["task_1"],
                ),
            ]
            return PlanDefinition.create(
                session_id=session_id,
                correlation_id=correlation_id,
                workspace=workspace,
                objective=objective,
                tasks=tasks,
            )

        # Exemplo B: "analise meu projeto e procure arquivos"
        if "projeto" in norm and ("arquivo" in norm or "documento" in norm):
            tasks = [
                TaskDefinition(
                    task_id="task_1",
                    skill_id="query_memory",
                    description="Recuperar dados e decisões sobre o projeto na memória",
                    input={"query": "projeto", "category": "project"},
                    dependencies=[],
                ),
                TaskDefinition(
                    task_id="task_2",
                    skill_id="search_file",
                    description="Localizar arquivos relacionados nas pastas autorizadas",
                    input={"filename": "README"},
                    dependencies=["task_1"],
                ),
            ]
            return PlanDefinition.create(
                session_id=session_id,
                correlation_id=correlation_id,
                workspace=workspace,
                objective=objective,
                tasks=tasks,
            )

        # Exemplo C: "verifique o sistema e abra o bloco de notas"
        if ("sistema" in norm or "cpu" in norm or "hardware" in norm) and ("abrir" in norm or "abra" in norm):
            app = "notepad" if ("bloco de notas" in norm or "notepad" in norm) else "chrome"
            tasks = [
                TaskDefinition(
                    task_id="task_1",
                    skill_id="system_info",
                    description="Consultar carga de hardware e sistema operacional",
                    input={},
                    dependencies=[],
                ),
                TaskDefinition(
                    task_id="task_2",
                    skill_id="open_app",
                    description=f"Abrir aplicativo {app}",
                    input={"target": app},
                    dependencies=["task_1"],
                ),
            ]
            return PlanDefinition.create(
                session_id=session_id,
                correlation_id=correlation_id,
                workspace=workspace,
                objective=objective,
                tasks=tasks,
            )

        return None

    def _generate_ai_plan(
        self,
        objective: str,
        session_id: str,
        correlation_id: str,
        workspace: str,
    ) -> PlanDefinition:
        """Utiliza o modelo de IA para propor um plano em JSON estrito."""
        if not self.router:
            # Fallback seguro caso não haja provedor de IA configurado: gera plano atômico de consulta
            tasks = [
                TaskDefinition(
                    task_id="task_1",
                    skill_id="system_info",
                    description=f"Consultar sistema para objetivo: {objective}",
                    input={},
                    dependencies=[],
                )
            ]
            return PlanDefinition.create(
                session_id=session_id,
                correlation_id=correlation_id,
                workspace=workspace,
                objective=objective,
                tasks=tasks,
            )

        available_skills = self.skill_registry.list_skills(workspace)
        skills_summary = "\n".join(
            f"- {s.skill_id}: {s.description} (params: {[p.name for p in s.input_schema.parameters]})"
            for s in available_skills
        )

        prompt = (
            "Você é o Planejador do JARVIS 2.0. Decomponha o objetivo do usuário em um plano ordenado em JSON.\n"
            "Regras obrigatórias:\n"
            "1. Utilize APENAS as skills disponíveis listadas abaixo.\n"
            "2. Não invente skills inexistentes ou parâmetros não declarados.\n"
            "3. O formato deve ser um objeto JSON estrito com uma chave 'tasks' contendo uma lista de tarefas.\n"
            "4. Cada tarefa deve conter: 'task_id', 'skill_id', 'description', 'input' (dict), 'dependencies' (lista de task_id).\n\n"
            f"Skills disponíveis:\n{skills_summary}\n\n"
            f"Objetivo do Usuário: {objective}\n\n"
            "Responda SOMENTE com o bloco JSON."
        )

        req = CompletionRequest(
            messages=(ChatMessage("user", prompt),),
            max_tokens=500,
            temperature=0.1,
        )

        try:
            res = self.router.generate(req)
            # Extrai bloco JSON da resposta
            m = re.search(r"\{.*\}", res.text, re.DOTALL)
            if not m:
                raise PlanValidationError("Modelo não retornou um JSON válido para o plano.")

            data = json.loads(m.group(0))
            task_list = data.get("tasks", [])
            if not task_list:
                raise PlanValidationError("JSON do plano não contém tarefas sob a chave 'tasks'.")

            tasks: list[TaskDefinition] = []
            for item in task_list:
                tasks.append(
                    TaskDefinition(
                        task_id=str(item.get("task_id", f"task_{len(tasks)+1}")),
                        skill_id=str(item.get("skill_id", "")),
                        description=str(item.get("description", "")),
                        input=dict(item.get("input", {})),
                        dependencies=[str(d) for d in item.get("dependencies", [])],
                    )
                )

            return PlanDefinition.create(
                session_id=session_id,
                correlation_id=correlation_id,
                workspace=workspace,
                objective=objective,
                tasks=tasks,
            )
        except Exception as e:
            LOGGER.warning("Falha ao gerar plano por IA: %s. Utilizando fallback seguro.", e)
            raise PlanValidationError(f"Falha na geração do plano pelo modelo: {e}")
