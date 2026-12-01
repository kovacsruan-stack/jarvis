"""Testes automatizados do Classificador de Intenções (IntentClassifier) do JARVIS 2.0.

Valida:
- Comandos locais determinísticos (hora, data, apps, parada/cancelamento).
- Pedidos de memória (armazenamento, consulta, atualização, exclusão).
- Troca de workspace.
- Perguntas informativas e raciocínio avançado.
- Consultas vazias e ambíguas.
- Latência estritamente < 30 ms em todas as classificações locais.
"""
from __future__ import annotations

import pytest

from jarvis.intelligence.intent.classifier import IntentClassifier, IntentType
from jarvis.tools_engine.policy_engine import RiskLevel


@pytest.fixture
def classifier() -> IntentClassifier:
    return IntentClassifier()


def test_deterministic_commands_classification(classifier: IntentClassifier) -> None:
    # 1. Hora
    res = classifier.classify("Jarvis, que horas são?")
    assert res.intent == IntentType.DETERMINISTIC_COMMAND
    assert res.metadata.get("action") == "time"
    assert not res.requires_llm
    assert res.risk_level == RiskLevel.R0_QUERY
    assert res.latency_ms < 30.0

    # 2. Data
    res = classifier.classify("que dia é hoje")
    assert res.intent == IntentType.DETERMINISTIC_COMMAND
    assert res.metadata.get("action") == "date"
    assert res.latency_ms < 30.0

    # 3. Parada / Cancelamento
    for cmd in ["pare", "cancele", "silêncio", "cancelar"]:
        res = classifier.classify(cmd)
        assert res.intent == IntentType.DETERMINISTIC_COMMAND
        assert res.metadata.get("action") == "cancel"
        assert res.latency_ms < 30.0

    # 4. Status de hardware
    res = classifier.classify("status do sistema")
    assert res.intent == IntentType.DETERMINISTIC_COMMAND
    assert res.requires_tool
    assert res.metadata.get("tool_name") == "system_status"
    assert res.latency_ms < 30.0

    # 5. Abertura de aplicação
    res = classifier.classify("abra o Chrome")
    assert res.intent == IntentType.DETERMINISTIC_COMMAND
    assert res.requires_tool
    assert res.metadata.get("target") == "chrome"
    assert res.risk_level == RiskLevel.R1_REVERSIBLE_LOCAL
    assert res.latency_ms < 30.0

    # 6. Gmail via linguagem natural e variação fonética comum do Whisper
    for command in ("Jarvis, acesse o meu Gmail", "abra o Gmail", "acesse o meu gimeio"):
        gmail = classifier.classify(command)
        assert gmail.intent == IntentType.DETERMINISTIC_COMMAND
        assert gmail.requires_tool
        assert gmail.metadata.get("tool_name") == "open_app"
        assert gmail.metadata.get("target") == "gmail"
        assert gmail.risk_level == RiskLevel.R1_REVERSIBLE_LOCAL


def test_memory_commands_classification(classifier: IntentClassifier) -> None:
    # 1. Armazenamento de fato / preferência
    res = classifier.classify("Jarvis, lembre-se que prefiro reuniões pela manhã.")
    assert res.intent == IntentType.MEMORY_STORE
    assert "prefiro reuniões pela manhã" in res.metadata.get("fact", "").lower()
    assert res.requires_memory
    assert not res.requires_llm
    assert res.latency_ms < 30.0

    # 2. Consulta sobre o usuário
    res = classifier.classify("Jarvis, o que você sabe sobre mim?")
    assert res.intent == IntentType.MEMORY_QUERY
    assert res.metadata.get("scope") == "user_profile"
    assert res.latency_ms < 30.0

    # 3. Consulta sobre projetos
    res = classifier.classify("o que você sabe sobre meu projeto?")
    assert res.intent == IntentType.MEMORY_QUERY
    assert res.metadata.get("scope") == "projects"
    assert res.latency_ms < 30.0

    # 4. Consulta de histórico recente
    res = classifier.classify("o que conversamos recentemente?")
    assert res.intent == IntentType.MEMORY_QUERY
    assert res.metadata.get("scope") == "recent_history"
    assert res.latency_ms < 30.0

    # 5. Exclusão de memória
    res = classifier.classify("esqueça essa informação")
    assert res.intent == IntentType.MEMORY_DELETE
    assert res.risk_level == RiskLevel.R2_RECOVERABLE_CHANGE
    assert res.latency_ms < 30.0

    # 6. Atualização de preferência
    res = classifier.classify("atualize minha preferência: reuniões agora à tarde")
    assert res.intent == IntentType.MEMORY_UPDATE
    assert "reuniões agora à tarde" in res.metadata.get("content", "").lower()
    assert res.latency_ms < 30.0


def test_workspace_switch_classification(classifier: IntentClassifier) -> None:
    res = classifier.classify("mudar para o workspace development")
    assert res.intent == IntentType.WORKSPACE_SWITCH
    assert res.metadata.get("target_workspace") == "development"
    assert res.latency_ms < 30.0


def test_llm_queries_and_advanced_reasoning(classifier: IntentClassifier) -> None:
    # Pergunta cotidiana (Ollama preferencial)
    res = classifier.classify("o que é encapsulamento em programação?")
    assert res.intent == IntentType.LOCAL_QUERY
    assert res.requires_llm
    assert res.metadata.get("route") == "local_preferred"
    assert res.latency_ms < 30.0

    # Planejamento / Raciocínio avançado (Nuvem preferencial)
    res = classifier.classify("analise detalhada da arquitetura de microserviços e elabore um plano")
    assert res.intent == IntentType.ADVANCED_REASONING
    assert res.requires_llm
    assert res.metadata.get("route") == "cloud_preferred"
    assert res.latency_ms < 30.0


def test_empty_and_unknown_queries(classifier: IntentClassifier) -> None:
    res = classifier.classify("")
    assert res.intent == IntentType.UNKNOWN
    assert res.confidence == 0.0
    assert res.latency_ms < 30.0

    res2 = classifier.classify("   ")
    assert res2.intent == IntentType.UNKNOWN


def test_jarvis_40_cognitive_intents(classifier: IntentClassifier) -> None:
    dev = classifier.classify("programe um sistema de gestão de tarefas")
    assert dev.intent == IntentType.SOFTWARE_ENGINEERING
    assert dev.requires_llm is True
    assert dev.requires_tool is True
    assert dev.risk_level == RiskLevel.R2_RECOVERABLE_CHANGE
    assert dev.latency_ms < 30.0

    sched = classifier.classify("agende uma tarefa para backup semanal")
    assert sched.intent == IntentType.TASK_SCHEDULING
    assert sched.requires_tool is True
    assert sched.risk_level == RiskLevel.R2_RECOVERABLE_CHANGE
    assert sched.latency_ms < 30.0

    plug = classifier.classify("listar plugins ativos no sistema")
    assert plug.intent == IntentType.PLUGIN_MANAGEMENT
    assert plug.requires_tool is True
    assert plug.risk_level == RiskLevel.R1_REVERSIBLE_LOCAL
    assert plug.latency_ms < 30.0
