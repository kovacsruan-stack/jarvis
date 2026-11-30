"""Testes para o Schema v7 e recursos cognitivos do MemoryManager."""
import datetime
import pytest
from pathlib import Path
from jarvis.memory.database import MemoryManager


@pytest.fixture
def memory_manager(tmp_path: Path) -> MemoryManager:
    db_file = tmp_path / "test_memory_v7.db"
    return MemoryManager(db_file)


def test_schema_version_is_7(memory_manager: MemoryManager):
    assert memory_manager.CURRENT_SCHEMA_VERSION >= 7
    with memory_manager._get_connection() as conn:
        cur = conn.cursor()
        cur.execute("SELECT MAX(version) FROM schema_migrations")
        row = cur.fetchone()
        assert row[0] >= 7


def test_save_and_get_conversation_summary(memory_manager: MemoryManager):
    session_id = "session_xyz_123"
    summary_text = "O usuário solicitou análise de GPU e cálculo de juros compostos."

    ok = memory_manager.save_conversation_summary(session_id, summary_text, turns_covered=6, workspace="development")
    assert ok is True

    retrieved = memory_manager.get_conversation_summary(session_id, workspace="development")
    assert retrieved == summary_text

    # Isolamento de workspace
    in_personal = memory_manager.get_conversation_summary(session_id, workspace="personal")
    assert in_personal is None


def test_conversation_summary_update_on_conflict(memory_manager: MemoryManager):
    session_id = "session_update_test"
    memory_manager.save_conversation_summary(session_id, "Resumo 1", turns_covered=2, workspace="personal")
    memory_manager.save_conversation_summary(session_id, "Resumo 2 Atualizado", turns_covered=4, workspace="personal")

    retrieved = memory_manager.get_conversation_summary(session_id, workspace="personal")
    assert retrieved == "Resumo 2 Atualizado"


def test_detect_contradiction_polar(memory_manager: MemoryManager):
    memory_manager.remember("pref_cafe", "eu gosto de cafe", workspace="personal")

    # Contradição polar com "não"
    conflict = memory_manager.detect_contradiction("pref_cafe", "eu não gosto de cafe", workspace="personal")
    assert conflict["has_contradiction"] is True
    assert "polar_negation_conflict" in conflict["reason"]

    # Mesma afirmação não é contradição
    same = memory_manager.detect_contradiction("pref_cafe", "eu gosto de cafe", workspace="personal")
    assert same["has_contradiction"] is False


def test_detect_contradiction_boolean(memory_manager: MemoryManager):
    memory_manager.remember("dark_mode", "ativo", workspace="personal")

    conflict = memory_manager.detect_contradiction("dark_mode", "inativo", workspace="personal")
    assert conflict["has_contradiction"] is True
    assert "boolean_polarity_conflict" in conflict["reason"]


def test_remember_with_deduplication(memory_manager: MemoryManager):
    # Primeiro salvamento
    res1 = memory_manager.remember_with_deduplication("framework", "React", workspace="development", importance=5)
    assert res1["success"] is True
    assert res1["action"] == "saved"

    # Segundo salvamento com mesmo valor (deduplicação)
    res2 = memory_manager.remember_with_deduplication("framework", "React", workspace="development", importance=8)
    assert res2["success"] is True
    assert res2["action"] == "deduplicated_refresh"

    # Terceiro salvamento com contradição bloqueada quando allow_overwrite=False
    memory_manager.remember("servidor_ativo", "sim", workspace="development")
    res3 = memory_manager.remember_with_deduplication("servidor_ativo", "não", workspace="development", allow_overwrite=False)
    assert res3["success"] is False
    assert res3["action"] == "rejected_contradiction"


def test_prune_expired_memories(memory_manager: MemoryManager):
    # Memória permanente não expira
    memory_manager.remember("perm_key", "permanente", is_permanent=True, workspace="personal")

    # Inserir manualmente memória temporária expirada no passado
    past = (datetime.datetime.now() - datetime.timedelta(days=2)).isoformat()
    with memory_manager._get_connection() as conn:
        cur = conn.cursor()
        cur.execute(
            """
            INSERT INTO memories (category, key, value, workspace, is_permanent, created_at, updated_at, expires_at)
            VALUES ('temp', 'expired_key', 'valor antigo', 'personal', 0, ?, ?, ?)
            """,
            (past, past, past),
        )
        conn.commit()

    # Confirma que existe antes do prune
    assert memory_manager.recall("expired_key", workspace="personal") is None  # recall já filtra expires_at

    # Executa o prune físico
    pruned = memory_manager.prune_expired_memories()
    assert pruned >= 1

    # Confirma que a permanente permaneceu intacta
    assert memory_manager.recall("perm_key", workspace="personal") == "permanente"
