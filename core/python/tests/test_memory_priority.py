from __future__ import annotations

from pathlib import Path

import pytest

from jarvis.memory.database import MemoryManager, VALID_WORKSPACES


def test_new_database_migrates_to_schema_v6_and_importance_column(tmp_path: Path) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    assert manager.CURRENT_SCHEMA_VERSION == 6

    with manager._get_connection() as connection:
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(memories)")}
        version = connection.execute("SELECT MAX(version) FROM schema_migrations").fetchone()[0]

    assert "importance" in columns
    assert version == 6


def test_memory_importance_defaults_to_five_and_can_be_marked_important(tmp_path: Path) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    assert manager.remember("default", "Preferência normal", workspace="personal")
    assert manager.remember(
        "important",
        "Projeto JARVIS usa memória local SQLite",
        workspace="personal",
        category="project",
        importance=10,
    )

    rows = {row["key"]: row for row in manager.list_memories(workspace="personal")}
    assert rows["default"]["importance"] == 5
    assert rows["important"]["importance"] == 10


@pytest.mark.parametrize("importance", [0, 11, -1, 5.5, True, "10", None])
def test_memory_importance_rejects_out_of_range_and_wrong_types(
    tmp_path: Path,
    importance: object,
) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    with pytest.raises(ValueError):
        manager.remember(
            "invalid",
            "Não deve ser salva",
            workspace="personal",
            importance=importance,  # type: ignore[arg-type]
        )
    assert manager.recall("invalid", workspace="personal") is None


def test_memory_search_ranks_explicitly_important_matching_items_first(tmp_path: Path) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    manager.remember(
        "project_low",
        "JARVIS SQLite persistent memory project",
        category="project",
        workspace="development",
        importance=2,
    )
    manager.remember(
        "project_high",
        "JARVIS SQLite persistent memory project",
        category="project",
        workspace="development",
        importance=10,
    )

    result = manager.search_memories(
        "JARVIS SQLite persistent memory",
        workspace="development",
        limit=10,
    )

    assert [item["key"] for item in result[:2]] == ["project_high", "project_low"]
    assert result[0]["importance"] == 10
    assert result[1]["importance"] == 2
    assert 0 <= result[0]["score"] <= 1
    assert 0 <= result[1]["score"] <= 1


def test_fallback_memory_search_uses_importance_as_a_ranking_signal(tmp_path: Path) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    manager._fts5_available = False
    manager.remember("low", "relevant architecture note", workspace="ads", importance=1)
    manager.remember("high", "relevant architecture note", workspace="ads", importance=9)

    results = manager.search_memories("relevant architecture", workspace="ads", limit=5)
    assert [item["key"] for item in results] == ["high", "low"]


def test_list_memories_can_filter_for_important_notes_and_preserve_workspace_scope(
    tmp_path: Path,
) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    manager.remember("personal_high", "Nota pessoal importante", workspace="personal", importance=9)
    manager.remember("personal_low", "Nota pessoal comum", workspace="personal", importance=4)
    manager.remember("studio_high", "Nota do Studio", workspace="studio_rk", importance=10)

    personal = manager.list_memories(workspace="personal", min_importance=8)
    assert [item["key"] for item in personal] == ["personal_high"]
    assert all(item["workspace"] == "personal" for item in personal)

    studio = manager.list_memories(workspace="studio_rk", min_importance=8)
    assert [item["key"] for item in studio] == ["studio_high"]


def test_memory_stats_returns_counts_without_returning_memory_content(tmp_path: Path) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    manager.remember("one", "Conteúdo A", workspace="personal", importance=9)
    manager.remember("two", "Conteúdo B", category="preference", workspace="personal", importance=5)
    manager.remember("three", "Conteúdo C", category="project", workspace="personal", importance=10)
    manager.remember("private", "Conteúdo confidencial do Studio", workspace="studio_rk", importance=10)

    stats = manager.memory_stats(workspace="personal")
    assert stats["workspace"] == "personal"
    assert stats["total"] == 3
    assert stats["important"] == 2
    assert stats["preferences"] == 1
    assert stats["projects"] == 1
    assert stats["tasks"] == 0
    assert stats["fts5_available"] == manager._fts5_available
    assert stats["database_size_bytes"] == manager.db_path.stat().st_size
    assert stats["backup_count"] == 0
    assert stats["backup_size_bytes"] == 0
    assert "items" not in stats
    assert "Conteúdo" not in str(stats)


@pytest.mark.parametrize("workspace", sorted(VALID_WORKSPACES))
def test_memory_importance_and_search_remain_isolated_for_all_workspaces(
    tmp_path: Path,
    workspace: str,
) -> None:
    manager = MemoryManager(db_path=tmp_path / "memory.db")
    key = "important_project_note"
    value = f"Memória especial de {workspace}"
    assert manager.remember(key, value, workspace=workspace, importance=10)

    for other_workspace in VALID_WORKSPACES:
        result = manager.search_memories(
            "Memória especial",
            workspace=other_workspace,
            limit=5,
        )
        if other_workspace == workspace:
            assert any(item["key"] == key and item["importance"] == 10 for item in result)
        else:
            assert all(item["key"] != key for item in result)



def test_sqlite_backup_is_atomic_consistent_and_restorable(tmp_path: Path) -> None:
    database_path = tmp_path / "data" / "jarvis_memory.db"
    manager = MemoryManager(db_path=database_path)
    assert manager.remember(
        "important_project",
        "JARVIS keeps important topics in local SQLite.",
        workspace="development",
        importance=10,
    )

    backup = manager.backup_database()
    backup_path = Path(backup["path"])

    assert backup_path.parent == database_path.parent / "backups"
    assert backup_path.is_file()
    assert backup["size_bytes"] == backup_path.stat().st_size
    assert backup["integrity"] == "ok"
    assert not list(backup_path.parent.glob("*.tmp"))

    restored = MemoryManager(db_path=backup_path)
    assert restored.recall("important_project", workspace="development") == (
        "JARVIS keeps important topics in local SQLite."
    )
    assert restored.memory_stats("development")["important"] == 1


def test_sqlite_backup_does_not_mutate_source_or_delete_previous_snapshots(
    tmp_path: Path,
) -> None:
    database_path = tmp_path / "jarvis_memory.db"
    manager = MemoryManager(db_path=database_path)
    manager.remember("stable", "source value", workspace="personal", importance=8)

    first = manager.backup_database()
    second = manager.backup_database()

    assert Path(first["path"]).is_file()
    assert Path(second["path"]).is_file()
    assert first["path"] != second["path"]
    assert len(list((database_path.parent / "backups").glob("*.db"))) == 2
    stats = manager.memory_stats(workspace="personal")
    assert stats["backup_count"] == 2
    assert stats["backup_size_bytes"] == sum(
        item.stat().st_size for item in (database_path.parent / "backups").glob("*.db")
    )
    assert stats["database_size_bytes"] == database_path.stat().st_size
    assert manager.recall("stable") == "source value"
