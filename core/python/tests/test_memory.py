from pathlib import Path
import sqlite3
import pytest
from jarvis.memory import MemoryManager

def test_memory_crud_and_privacy(tmp_path: Path) -> None:
    db_file = tmp_path / "test_memory.db"
    mem = MemoryManager(db_path=db_file)

    # 1. Salvar e recuperar
    assert mem.remember("projeto_atual", "KOVIAN e Treinador Ruan", category="project")
    assert mem.recall("projeto_atual") == "KOVIAN e Treinador Ruan"

    # 2. Rejeição de senhas/chaves
    assert not mem.remember("minha_senha", "senha: 12345678")
    assert not mem.remember("token_secreto", "sk-abcdefghijklmnopqrstuvwxyz123456789")
    assert mem.recall("minha_senha") is None

    # 3. Busca contextual
    mem.remember("preferencia_respostas", "Gosta de respostas curtas e objetivas", category="preference")
    search_results = mem.search_memories("qual o meu projeto")
    assert any("KOVIAN" in r["value"] for r in search_results)

    # 4. Turnos de conversação
    mem.record_turn("sess_1", "user", "Jarvis, que horas são?")
    mem.record_turn("sess_1", "assistant", "Agora são oito horas.")
    mem.record_turn("sess_1", "user", "Minha senha e SecretPassword999!")
    turns = mem.get_recent_turns("sess_1")
    assert len(turns) == 3
    assert "SecretPassword999!" not in str(turns)
    assert turns[-1]["content"] == "[REDACTED_SENSITIVE_CONTENT]"

    mem.record_turn("sess_1", "user", "personal only", workspace="personal")
    mem.record_turn("sess_1", "user", "business only", workspace="studio_rk")
    personal_turns = mem.get_recent_turns("sess_1", workspace="personal")
    business_turns = mem.get_recent_turns("sess_1", workspace="studio_rk")
    assert all("business only" not in item["content"] for item in personal_turns)
    assert any("business only" in item["content"] for item in business_turns)
    assert turns[0]["role"] == "user"
    assert turns[1]["role"] == "assistant"

    # 5. Excluir memória
    assert mem.forget("projeto_atual")
    assert mem.recall("projeto_atual") is None

    assert mem.remember("shared_fact", "personal value", workspace="personal")
    assert mem.remember("shared_fact", "business value", workspace="studio_rk")
    assert mem.recall("shared_fact") == "personal value"
    assert mem.recall("shared_fact", workspace="studio_rk") == "business value"
    assert mem.forget("shared_fact")
    assert mem.recall("shared_fact", workspace="studio_rk") == "business value"


def test_schema_v3_migrates_to_workspace_composite_memory_keys(tmp_path: Path) -> None:
    db_file = tmp_path / "legacy_v3.db"
    now = "2026-01-01T00:00:00"
    with sqlite3.connect(db_file) as conn:
        conn.execute("CREATE TABLE schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)")
        conn.execute("INSERT INTO schema_migrations(version, applied_at) VALUES (3, ?)", (now,))
        conn.execute(
            """CREATE TABLE memories (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                category TEXT NOT NULL,
                key TEXT UNIQUE NOT NULL,
                value TEXT NOT NULL,
                confidence REAL DEFAULT 1.0,
                is_permanent INTEGER DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                expires_at TEXT,
                workspace TEXT DEFAULT 'personal',
                is_explicit INTEGER DEFAULT 1
            )"""
        )
        conn.execute(
            """CREATE TABLE conversation_turns (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                timestamp TEXT NOT NULL,
                workspace TEXT DEFAULT 'personal'
            )"""
        )
        conn.execute(
            """INSERT INTO memories(category,key,value,created_at,updated_at,workspace)
               VALUES('fact','legacy_fact','preserved','2026-01-01','2026-01-01','personal')"""
        )
        conn.execute("CREATE TABLE plan_tasks (confirmation_token TEXT)")
        conn.execute("INSERT INTO plan_tasks(confirmation_token) VALUES ('legacy-token-value')")
        conn.execute("CREATE TABLE plan_execution_events (event_type TEXT, payload_json TEXT)")
        conn.execute(
            "INSERT INTO plan_execution_events(event_type,payload_json) VALUES (?, ?)",
            ("task_waiting_approval", '{"token":"legacy-token-value"}'),
        )

    manager = MemoryManager(db_path=db_file)
    assert manager.CURRENT_SCHEMA_VERSION == 5
    assert manager.recall("legacy_fact") == "preserved"
    assert manager.remember("legacy_fact", "business copy", workspace="studio_rk")
    assert manager.recall("legacy_fact") == "preserved"
    assert manager.recall("legacy_fact", workspace="studio_rk") == "business copy"
    with sqlite3.connect(db_file) as conn:
        assert conn.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0] == 5
        assert conn.execute("PRAGMA quick_check").fetchone()[0] == "ok"
        assert conn.execute("SELECT confirmation_token FROM plan_tasks").fetchone()[0] is None
        event_payload = conn.execute("SELECT payload_json FROM plan_execution_events").fetchone()[0]
        assert "legacy-token-value" not in event_payload
        assert "approval_required" in event_payload
