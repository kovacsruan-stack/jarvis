"""Testes automatizados do Serviço de Memória e Comandos Naturais do JARVIS 2.0.

Valida:
- Persistência e recuperação estruturada no SQLite com FTS5.
- Comandos naturais em português:
  * Lembre-se que...
  * O que você sabe sobre mim?
  * O que você sabe sobre meu projeto?
  * O que conversamos recentemente?
  * Esqueça essa informação
  * Atualize minha preferência
- Sobrevivência e integridade após reinicialização do banco.
- Bloqueio estrito de segredos e credenciais.
"""
from __future__ import annotations

from pathlib import Path
import pytest

from jarvis.intelligence.intent.classifier import IntentClassifier
from jarvis.memory.database import MemoryManager
from jarvis.memory.service import MemoryService


@pytest.fixture
def memory_service(tmp_path: Path) -> MemoryService:
    db_path = tmp_path / "jarvis_service_test.db"
    manager = MemoryManager(db_path=db_path)
    return MemoryService(manager=manager, default_workspace="personal")


def test_natural_memory_store_and_query_about_me(memory_service: MemoryService) -> None:
    classifier = IntentClassifier()

    # 1. Armazena preferência
    cmd1 = "Jarvis, lembre-se que prefiro reuniões pela manhã."
    class1 = classifier.classify(cmd1)
    resp1 = memory_service.handle_natural_memory_command(class1)
    assert "Memorizei esta informação" in resp1
    assert "prefiro reuniões pela manhã" in resp1

    # 2. Pergunta o que sabe sobre mim
    cmd2 = "Jarvis, o que você sabe sobre mim?"
    class2 = classifier.classify(cmd2)
    resp2 = memory_service.handle_natural_memory_command(class2)
    assert "Aqui está o que sei sobre você" in resp2
    assert "prefiro reuniões pela manhã" in resp2


def test_natural_memory_projects_and_recent_history(memory_service: MemoryService) -> None:
    classifier = IntentClassifier()

    # Salva fato de projeto
    memory_service.manager.remember(
        key="projeto_principal",
        value="O projeto atual é o JARVIS 2.0 Desktop com arquitetura modular",
        category="project",
        workspace="personal",
    )

    # Consulta sobre o projeto
    cmd_proj = "Jarvis, o que você sabe sobre meu projeto?"
    class_proj = classifier.classify(cmd_proj)
    resp_proj = memory_service.handle_natural_memory_command(class_proj)
    assert "projeto atual é o JARVIS 2.0" in resp_proj

    # Registra turnos de conversação
    memory_service.manager.record_turn("s1", "user", "Como vai o desenvolvimento?", workspace="personal")
    memory_service.manager.record_turn("s1", "assistant", "O desenvolvimento está em ritmo acelerado.", workspace="personal")

    # Consulta histórico recente
    cmd_rec = "o que conversamos recentemente?"
    class_rec = classifier.classify(cmd_rec)
    resp_rec = memory_service.handle_natural_memory_command(class_rec)
    assert "Como vai o desenvolvimento?" in resp_rec
    assert "ritmo acelerado" in resp_rec


def test_natural_memory_delete_and_update(memory_service: MemoryService) -> None:
    classifier = IntentClassifier()

    # Store a fact and update a preference.
    cmd_store = "lembre-se que meu caf\u00e9 favorito e espresso"
    memory_service.handle_natural_memory_command(classifier.classify(cmd_store))
    memories = memory_service.manager.list_memories()
    assert any("caf\u00e9 favorito" in m["value"] for m in memories)

    cmd_update = "atualize minha prefer\u00eancia: meu caf\u00e9 favorito agora e coado"
    resp_up = memory_service.handle_natural_memory_command(classifier.classify(cmd_update))
    assert "atualizada com sucesso" in resp_up

    # A vague delete request must not remove an arbitrary memory.
    cmd_del = "esque\u00e7a essa informa\u00e7\u00e3o"
    resp_del = memory_service.handle_natural_memory_command(classifier.classify(cmd_del))
    assert "Nenhuma mem" in resp_del
    assert memory_service.manager.list_memories()

    # An explicit subject may be deleted.
    explicit_delete = "esque\u00e7a espresso"
    resp_explicit = memory_service.handle_natural_memory_command(classifier.classify(explicit_delete))
    assert "exclu" in resp_explicit.casefold()
    assert not any("espresso" in item["value"] for item in memory_service.manager.list_memories())


def test_memory_rejection_of_sensitive_data(memory_service: MemoryService) -> None:
    classifier = IntentClassifier()

    # Tenta armazenar senha
    cmd_pwd = "lembre-se que minha senha é SenhaSecreta123!"
    resp_pwd = memory_service.handle_natural_memory_command(classifier.classify(cmd_pwd))
    assert "não posso armazenar senhas, tokens ou dados confidenciais" in resp_pwd

    # Tenta armazenar chave de API
    cmd_token = "lembre-se que meu token é sk-abcdef1234567890abcdef1234567890"
    resp_token = memory_service.handle_natural_memory_command(classifier.classify(cmd_token))
    assert "não posso armazenar senhas, tokens ou dados confidenciais" in resp_token


def test_memory_persistence_across_restart(tmp_path: Path) -> None:
    db_file = tmp_path / "persistence_test.db"

    # Sessão 1: Inicializa e grava memória
    mgr1 = MemoryManager(db_path=db_file)
    svc1 = MemoryService(manager=mgr1, default_workspace="personal")
    svc1.manager.remember("nota_importante", "Entrega da Sprint 2 na segunda-feira", category="fact")
    del svc1
    del mgr1

    # Sessão 2: Reinicia conexão com o mesmo arquivo físico
    mgr2 = MemoryManager(db_path=db_file)
    svc2 = MemoryService(manager=mgr2, default_workspace="personal")
    recovered = svc2.manager.recall("nota_importante")
    assert recovered == "Entrega da Sprint 2 na segunda-feira"
