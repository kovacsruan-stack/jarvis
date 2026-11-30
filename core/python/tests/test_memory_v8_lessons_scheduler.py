"""Testes para o Schema v8 (Lições Aprendidas e Agendador de Tarefas Proativo)."""
import pytest
from pathlib import Path
from jarvis.memory.database import MemoryManager


@pytest.fixture
def memory_manager(tmp_path: Path) -> MemoryManager:
    db_file = tmp_path / "test_memory_v8.db"
    return MemoryManager(db_file)


def test_schema_version_is_8(memory_manager: MemoryManager):
    assert memory_manager.CURRENT_SCHEMA_VERSION == 8
    with memory_manager._get_connection() as conn:
        cur = conn.cursor()
        cur.execute("SELECT MAX(version) FROM schema_migrations")
        row = cur.fetchone()
        assert row[0] == 8


def test_record_and_find_learned_lessons(memory_manager: MemoryManager):
    res1 = memory_manager.record_learned_lesson(
        category="python_import",
        error_pattern="ModuleNotFoundError: No module named 'zod'",
        root_cause="Tentativa de importar zod em script Python em vez de JS",
        solution="Usar pydantic no Python ou zod no Node.js",
        workspace="development",
    )
    assert res1["success"] is True
    assert res1["action"] == "created"
    assert res1["times_applied"] == 1

    # Atualização por recorrência do mesmo erro
    res2 = memory_manager.record_learned_lesson(
        category="python_import",
        error_pattern="ModuleNotFoundError: No module named 'zod'",
        root_cause="Tentativa de importar zod em script Python em vez de JS",
        solution="Usar pydantic no Python ou zod no Node.js",
        workspace="development",
    )
    assert res2["success"] is True
    assert res2["action"] == "updated"
    assert res2["times_applied"] == 2

    # Busca por categoria
    found = memory_manager.find_learned_lessons(category="python_import", workspace="development")
    assert len(found) == 1
    assert found[0]["times_applied"] == 2
    assert "pydantic" in found[0]["solution"]

    # Isolamento de workspace
    in_personal = memory_manager.find_learned_lessons(category="python_import", workspace="personal")
    assert len(in_personal) == 0


def test_scheduled_tasks_lifecycle(memory_manager: MemoryManager):
    task_id = "backup_nightly"
    scheduled = memory_manager.schedule_task(
        task_id=task_id,
        title="Backup Noturno Automático",
        cron_or_interval="0 3 * * *",
        action_type="remind",
        payload={"compress": True},
        workspace="personal",
        next_run_at="2026-12-01T03:00:00-03:00",
    )
    assert scheduled is True

    # Listar tarefas ativas
    tasks = memory_manager.list_scheduled_tasks(workspace="personal")
    assert len(tasks) == 1
    assert tasks[0]["task_id"] == "backup_nightly"
    assert tasks[0]["payload"]["compress"] is True

    # Atualizar execução
    updated = memory_manager.update_task_run(task_id, next_run_at="2026-12-02T03:00:00-03:00", workspace="personal")
    assert updated is True

    tasks_after = memory_manager.list_scheduled_tasks(workspace="personal")
    assert tasks_after[0]["last_run_at"] is not None
    assert tasks_after[0]["next_run_at"] == "2026-12-02T03:00:00-03:00"


def test_learned_lessons_reject_secrets_and_bound_search(memory_manager: MemoryManager):
    rejected = memory_manager.record_learned_lesson(
        category="security",
        error_pattern="api_key=sk_live_1234567890abcdef",
        root_cause="Sensitive value must never be stored",
        solution="Rotate the key",
        workspace="development",
    )
    assert rejected == {"success": False, "action": "rejected_sensitive_data"}

    with pytest.raises(ValueError):
        memory_manager.record_learned_lesson(
            category="security",
            error_pattern="failure",
            root_cause="cause",
            solution="solution",
            confidence=1.5,
        )

    with pytest.raises(ValueError):
        memory_manager.find_learned_lessons(limit=101)


def test_scheduler_enforces_workspace_privacy_and_safe_actions(memory_manager: MemoryManager):
    assert memory_manager.schedule_task(
        task_id="daily_reminder",
        title="Daily reminder",
        cron_or_interval="every:1d",
        action_type="remind",
        payload={"message": "Check your plan"},
        workspace="personal",
        next_run_at="2026-12-01T09:00:00-03:00",
    )

    # The same global task_id cannot overwrite another workspace's record.
    assert not memory_manager.schedule_task(
        task_id="daily_reminder",
        title="Cross-workspace overwrite",
        cron_or_interval="every:1d",
        action_type="remind",
        payload={},
        workspace="ads",
        next_run_at="2026-12-01T09:00:00-03:00",
    )

    assert memory_manager.list_scheduled_tasks(workspace=None)[0]["title"] == "Daily reminder"
    assert memory_manager.list_scheduled_tasks(workspace="ads") == []
    assert not memory_manager.update_task_run(
        "daily_reminder",
        next_run_at="2026-12-02T09:00:00-03:00",
        workspace="ads",
    )

    assert not memory_manager.schedule_task(
        task_id="secret_reminder",
        title="Reminder",
        cron_or_interval="every:1d",
        action_type="remind",
        payload={"api_key": "sk_live_1234567890abcdef"},
    )

    with pytest.raises(ValueError):
        memory_manager.schedule_task(
            task_id="unsafe_action",
            title="Unsafe",
            cron_or_interval="every:1d",
            action_type="execute_shell",
        )

    with pytest.raises(ValueError):
        memory_manager.schedule_task(
            task_id="naive_datetime",
            title="Naive datetime",
            cron_or_interval="at:2026-12-01T09:00:00",
            action_type="remind",
        )

def test_scheduler_validates_cron_intervals_and_workspace_lifecycle(memory_manager: MemoryManager):
    with pytest.raises(ValueError):
        memory_manager.schedule_task(
            task_id="bad_cron",
            title="Cron inválido",
            cron_or_interval="99 3 * * *",
            action_type="remind",
            workspace="personal",
            next_run_at="2026-12-01T03:00:00-03:00",
        )

    with pytest.raises(ValueError):
        memory_manager.schedule_task(
            task_id="bad_interval",
            title="Intervalo excessivo",
            cron_or_interval="every:9999d",
            action_type="remind",
            workspace="personal",
            next_run_at="2026-12-01T03:00:00-03:00",
        )

    with pytest.raises(ValueError):
        memory_manager.schedule_task(
            task_id="missing_next",
            title="Sem próxima execução",
            cron_or_interval="0 3 * * *",
            action_type="remind",
            workspace="personal",
        )

    assert memory_manager.schedule_task(
        task_id="workspace_job",
        title="Tarefa isolada",
        cron_or_interval="every:1h",
        action_type="notify",
        workspace="development",
        next_run_at="2026-12-01T04:00:00-03:00",
    )
    assert memory_manager.set_scheduled_task_enabled("workspace_job", False, "development")
    assert memory_manager.list_scheduled_tasks(workspace="development") == []
    assert memory_manager.set_scheduled_task_enabled("workspace_job", True, "development")
    assert len(memory_manager.list_scheduled_tasks(workspace="development")) == 1
    assert memory_manager.delete_scheduled_task("workspace_job", "personal") is False
    assert memory_manager.delete_scheduled_task("workspace_job", "development") is True


def test_one_shot_task_is_disabled_after_completion(memory_manager: MemoryManager):
    assert memory_manager.schedule_task(
        task_id="remind_once",
        title="Lembrete pontual",
        cron_or_interval="at:2026-12-02T08:00:00-03:00",
        action_type="notify",
        workspace="personal",
    )
    assert memory_manager.update_task_run("remind_once", workspace="personal")
    assert memory_manager.list_scheduled_tasks(workspace="personal") == []
    all_tasks = memory_manager.list_scheduled_tasks(workspace="personal", enabled_only=False)
    assert all_tasks[0]["enabled"] == 0
