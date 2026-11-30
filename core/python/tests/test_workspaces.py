"""Testes automatizados de Isolamento Estrito de Workspaces do JARVIS 2.0.

Valida:
- Workspaces: personal, ads, development, treinador_ruan, studio_rk.
- Isolamento absoluto de dados: memórias de clientes ou negócios nunca vazam para o pessoal.
- Busca contextual restrita ao escopo ativo.
- Comutação de workspace e normalização de workspaces desconhecidos.
"""
from __future__ import annotations

from pathlib import Path
import pytest

from jarvis.memory.database import InvalidWorkspaceError, MemoryManager, VALID_WORKSPACES
from jarvis.memory.service import MemoryService


@pytest.fixture
def memory_service(tmp_path: Path) -> MemoryService:
    db_path = tmp_path / "workspace_isolation_test.db"
    manager = MemoryManager(db_path=db_path)
    return MemoryService(manager=manager, default_workspace="personal")


def test_valid_workspaces_registered() -> None:
    expected = {"personal", "ads", "development", "treinador_ruan", "studio_rk"}
    assert VALID_WORKSPACES == expected


def test_workspaces_data_isolation(memory_service: MemoryService) -> None:
    mgr = memory_service.manager

    # 1. Grava informações em múltiplos workspaces
    mgr.remember("cliente_vip", "Academia X comprou plano anual", category="fact", workspace="treinador_ruan")
    mgr.remember("gravacao_video", "Edição do teaser do podcast Studio RK", category="fact", workspace="studio_rk")
    mgr.remember("materia_ads", "Estudar Estruturas de Dados e Algoritmos", category="fact", workspace="ads")
    mgr.remember("rotina_saude", "Tomar creatina e treinar musculação às 18h", category="preference", workspace="personal")

    # 2. Confirma que consultas no workspace pessoal NÃO trazem dados de outros workspaces
    results_personal = mgr.search_memories("plano anual ou podcast ou dados", workspace="personal")
    assert not any("Academia X" in r["value"] for r in results_personal)
    assert not any("Studio RK" in r["value"] for r in results_personal)
    assert not any("Estruturas de Dados" in r["value"] for r in results_personal)

    # 3. Confirma que consultas específicas por workspace trazem exclusivamente seus registros
    results_biz = mgr.search_memories("Academia", workspace="treinador_ruan")
    assert len(results_biz) == 1
    assert "Academia X" in results_biz[0]["value"]
    assert results_biz[0]["workspace"] == "treinador_ruan"

    results_studio = mgr.search_memories("podcast", workspace="studio_rk")
    assert len(results_studio) == 1
    assert "Studio RK" in results_studio[0]["value"]

    results_ads = mgr.search_memories("Algoritmos", workspace="ads")
    assert len(results_ads) == 1
    assert "Estruturas de Dados" in results_ads[0]["value"]


def test_workspace_prompt_context_isolation(memory_service: MemoryService) -> None:
    mgr = memory_service.manager

    mgr.remember("nota_confidencial", "Faturamento bruto de R$ 50.000 em novembro", category="finance", workspace="treinador_ruan")
    mgr.remember("anotacao_pessoal", "Comprar ração para o cachorro", category="fact", workspace="personal")

    # Contexto gerado para prompt no workspace Pessoal não contém faturamento
    ctx_personal = mgr.build_prompt_context("faturamento ração compras", workspace="personal")
    assert "Comprar ração" in ctx_personal
    assert "50.000" not in ctx_personal
    assert "WORKSPACE: PERSONAL" in ctx_personal

    # Contexto gerado para prompt no Treinador Ruan contém faturamento
    ctx_biz = mgr.build_prompt_context("faturamento ração", workspace="treinador_ruan")
    assert "50.000" in ctx_biz
    assert "Comprar ração" not in ctx_biz
    assert "WORKSPACE: TREINADOR_RUAN" in ctx_biz


def test_workspace_switch_and_fallback(memory_service: MemoryService) -> None:
    # 1. Mudança para workspace válido
    active = memory_service.set_active_workspace("development")
    assert active == "development"
    assert memory_service.active_workspace == "development"

    # 2. Workspace inválido deve ser REJEITADO com erro controlado (Sprint 3 hardening)
    with pytest.raises(InvalidWorkspaceError):
        memory_service.set_active_workspace("workspace_inexistente_hack")
