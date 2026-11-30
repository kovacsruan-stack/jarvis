"""Testes automatizados do Orquestrador Central Híbrido (ApplicationOrchestrator) do JARVIS 2.0.

Valida:
- Roteamento determinístico local (tempo, data, cancelamento) em < 50ms sem IA.
- Delegação para ToolExecutor sob governança de políticas.
- Roteamento para MemoryService com isolamento de workspaces.
- Roteamento híbrido para provedores de IA com injeção de contexto.
- Fallback automático e tratamento resiliente de falhas de provedores.
- Observabilidade e telemetria estruturada.
"""
from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock
import pytest

from jarvis.application.orchestrator import ApplicationOrchestrator
from jarvis.intelligence.intent.classifier import IntentType
from jarvis.memory.database import MemoryManager
from jarvis.memory.service import MemoryService
from jarvis.providers.contracts import CompletionRequest, CompletionResult
from jarvis.providers.gateway import ProviderError
from jarvis.tools_engine.executor import ToolExecutor


class MockRouter:
    def __init__(self, should_fail: bool = False, provider_name: str = "ollama_local") -> None:
        self.should_fail = should_fail
        self.provider_name = provider_name
        self.last_request = None

    def generate(self, request: CompletionRequest) -> CompletionResult:
        self.last_request = request
        if self.should_fail:
            raise ProviderError(self.provider_name, "Timeout na conexão com o modelo de IA.", retryable=True)
        return CompletionResult(
            provider=self.provider_name,
            model="qwen2.5:1.7b",
            text="Esta é uma resposta simulada do assistente.",
            latency_ms=45,
        )


@pytest.fixture
def orchestrator(tmp_path: Path) -> ApplicationOrchestrator:
    db_file = tmp_path / "orch_test.db"
    mem_mgr = MemoryManager(db_path=db_file)
    mem_svc = MemoryService(manager=mem_mgr, default_workspace="personal")
    router = MockRouter(should_fail=False)
    tool_exec = ToolExecutor()
    return ApplicationOrchestrator(
        router=router,
        memory_service=mem_svc,
        tool_executor=tool_exec,
        default_workspace="personal",
    )


def test_orchestrator_deterministic_commands(orchestrator: ApplicationOrchestrator) -> None:
    # 1. Hora
    res_time = orchestrator.handle_request("que horas são?")
    assert res_time.intent == IntentType.DETERMINISTIC_COMMAND
    assert res_time.provider == "local_rule"
    assert "Agora são" in res_time.text
    assert res_time.latency_ms < 50.0

    # 2. Data
    res_date = orchestrator.handle_request("que dia é hoje?")
    assert res_date.intent == IntentType.DETERMINISTIC_COMMAND
    assert "Hoje é" in res_date.text
    assert res_date.provider == "local_rule"

    # 3. Cancelamento
    res_cancel = orchestrator.handle_request("pare agora")
    assert res_cancel.intent == IntentType.DETERMINISTIC_COMMAND
    assert "Comando cancelado" in res_cancel.text


def test_orchestrator_tool_execution(orchestrator: ApplicationOrchestrator) -> None:
    # Status de sistema (R0)
    res_status = orchestrator.handle_request("status do sistema")
    assert res_status.intent == IntentType.DETERMINISTIC_COMMAND
    assert res_status.provider == "tool_executor"
    assert res_status.success
    assert "CPU" in res_status.text or "Windows" in res_status.text


def test_orchestrator_memory_command_flow(orchestrator: ApplicationOrchestrator) -> None:
    # 1. Armazena preferência
    res_store = orchestrator.handle_request("Jarvis, lembre-se que prefiro tema escuro no editor")
    assert res_store.intent == IntentType.MEMORY_STORE
    assert res_store.provider == "memory_service"
    assert "Memorizei esta informação" in res_store.text

    # 2. Consulta memórias sobre mim
    res_query = orchestrator.handle_request("o que você sabe sobre mim?")
    assert res_query.intent == IntentType.MEMORY_QUERY
    assert "prefiro tema escuro" in res_query.text


def test_orchestrator_llm_query_with_context(orchestrator: ApplicationOrchestrator) -> None:
    # Armazena fato no workspace ativo
    orchestrator.memory.manager.remember("framework_projeto", "O framework escolhido foi FastAPI", category="fact")

    # Faz pergunta geral que cai no LLM
    res_llm = orchestrator.handle_request("Como configuro rotas no meu projeto?")
    assert res_llm.intent == IntentType.LOCAL_QUERY
    assert res_llm.success
    assert res_llm.provider == "ollama_local"
    assert "resposta simulada" in res_llm.text

    # Verifica se o contexto de memória foi injetado no prompt enviado ao router
    last_req = orchestrator.router.last_request
    assert any("<RELEVANTE_MEMORIA_DO_USUARIO" in msg.content for msg in last_req.messages)


def test_orchestrator_blocks_cloud_when_retrieved_memory_contains_sensitive_data(
    orchestrator: ApplicationOrchestrator,
) -> None:
    with orchestrator.memory.manager._get_connection() as conn:
        conn.execute(
            """INSERT INTO memories(category,key,value,workspace,created_at,updated_at)
               VALUES('fact','legacy_note','password: demo','personal',CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"""
        )
        conn.commit()

    orchestrator.handle_request("What is in the legacy note?")
    assert orchestrator.router.last_request.allow_cloud is False


def test_orchestrator_history_isolated_between_workspaces(orchestrator: ApplicationOrchestrator) -> None:
    orchestrator.handle_request(
        "Anote este contexto privado da area pessoal", session_id="shared-session", workspace="personal"
    )
    orchestrator.handle_request(
        "Explique arquitetura de software", session_id="shared-session", workspace="studio_rk"
    )

    last_request = orchestrator.router.last_request
    outbound = "\n".join(message.content for message in last_request.messages)
    assert "contexto privado da area pessoal" not in outbound
    assert last_request.allow_cloud is False


def test_orchestrator_failover_and_error_handling(tmp_path: Path) -> None:
    db_file = tmp_path / "orch_fail_test.db"
    mem_mgr = MemoryManager(db_path=db_file)
    mem_svc = MemoryService(manager=mem_mgr)
    failing_router = MockRouter(should_fail=True)
    orch = ApplicationOrchestrator(router=failing_router, memory_service=mem_svc)

    res = orch.handle_request("Explique a teoria da relatividade")
    assert not res.success
    assert res.fallback_used
    assert res.error_code == "PROVIDER_UNAVAILABLE"
    assert "temporariamente indisponível" in res.text
    assert "comandos determinísticos locais e a memória continuam operando" in res.text


def test_orchestrator_telemetry_recording(orchestrator: ApplicationOrchestrator) -> None:
    orchestrator.handle_request("que horas são?", session_id="test_sess_1")
    orchestrator.handle_request("status do sistema", session_id="test_sess_1")

    telemetry = orchestrator.get_telemetry()
    assert len(telemetry) >= 2
    assert telemetry[-1].session_id == "test_sess_1"
    assert telemetry[-1].latency_ms >= 0.0
    assert telemetry[-1].correlation_id != ""
