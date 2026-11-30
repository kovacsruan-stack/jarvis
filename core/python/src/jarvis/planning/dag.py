"""Validador e Resolvedor de Dependências em Grafo Acíclico Dirigido (DAG).

Responsabilidades:
- Detectar ciclos em dependências entre tarefas (Kahn's Algorithm).
- Validar referências a tarefas inexistentes ou auto-dependências.
- Gerar ordenação topológica determinística de execução.
- Identificar tarefas prontas para execução imediata.
"""
from __future__ import annotations

from collections import defaultdict, deque
from typing import Sequence

from jarvis.planning.plan_models import TaskDefinition, TaskStatus


class PlanValidationError(ValueError):
    """Lançada quando a estrutura do plano ou dependências é inválida."""
    pass


class CycleDetectedError(PlanValidationError):
    """Lançada quando há um ciclo de dependências fechado entre tarefas."""
    pass


class InvalidDependencyError(PlanValidationError):
    """Lançada quando uma tarefa referencia uma dependência inexistente."""
    pass


class PlanDAG:
    def __init__(self, tasks: Sequence[TaskDefinition]) -> None:
        self.tasks = {t.task_id: t for t in tasks}
        self._adj: dict[str, set[str]] = defaultdict(set)  # parent -> children
        self._in_degree: dict[str, int] = defaultdict(int)
        self._build_graph()

    def _build_graph(self) -> None:
        # 1. Verifica duplicidade de task_ids
        task_id_list = [t.task_id for t in self.tasks.values()]
        if len(task_id_list) != len(set(task_id_list)):
            raise PlanValidationError("Existem task_ids duplicados no plano.")

        # Inicializa graus de entrada
        for tid in self.tasks:
            self._in_degree[tid] = 0

        # Constrói arestas e verifica dependências
        for tid, task in self.tasks.items():
            for dep in task.dependencies:
                if dep == tid:
                    raise PlanValidationError(f"Tarefa '{tid}' possui auto-dependência cíclica.")
                if dep not in self.tasks:
                    raise InvalidDependencyError(f"Tarefa '{tid}' depende da tarefa inexistente '{dep}'.")
                self._adj[dep].add(tid)
                self._in_degree[tid] += 1

    def validate(self) -> list[str]:
        """Valida o DAG e retorna a ordem topológica de execução das tarefas."""
        return self.topological_sort()

    def topological_sort(self) -> list[str]:
        """Calcula a ordem topológica das tarefas usando o Algoritmo de Kahn."""
        in_degree = dict(self._in_degree)
        queue = deque([tid for tid, deg in in_degree.items() if deg == 0])
        order: list[str] = []

        while queue:
            curr = queue.popleft()
            order.append(curr)

            for child in self._adj[curr]:
                in_degree[child] -= 1
                if in_degree[child] == 0:
                    queue.append(child)

        if len(order) != len(self.tasks):
            unresolved = [tid for tid, deg in in_degree.items() if deg > 0]
            raise CycleDetectedError(
                f"Ciclo de dependências detectado envolvendo as tarefas: {unresolved}"
            )

        return order

    def get_ready_tasks(self, completed_tasks: set[str]) -> list[TaskDefinition]:
        """Retorna tarefas cujas dependências foram todas concluídas com sucesso."""
        ready: list[TaskDefinition] = []
        for tid, task in self.tasks.items():
            if task.status in {TaskStatus.PENDING, TaskStatus.READY}:
                # Todas as dependências foram concluídas?
                if all(dep in completed_tasks for dep in task.dependencies):
                    ready.append(task)
        return ready
