from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import pytest

from jarvis.memory.database import (
    InvalidWorkspaceError,
    MemoryManager,
    VALID_WORKSPACES,
)


WORKSPACES = sorted(VALID_WORKSPACES)


@pytest.mark.parametrize("workspace", WORKSPACES)
@pytest.mark.parametrize("scenario", range(12))
def test_sqlite_memory_round_trip_isolated_by_workspace(
    tmp_path: Path,
    workspace: str,
    scenario: int,
) -> None:
    database_path = tmp_path / "jarvis-memory.db"
    manager = MemoryManager(db_path=database_path)
    key = f"scenario_{scenario}_{workspace}"
    token = f"memorytoken{scenario:02d}{workspace}"
    value = f"Preferência de persistência {token}"

    assert manager.remember(
        key=key,
        value=value,
        category="preference",
        workspace=workspace,
        is_permanent=True,
        is_explicit=True,
    )
    assert manager.recall(key, workspace=workspace) == value

    # A segunda instância comprova persistência após encerrar o primeiro acesso.
    reloaded = MemoryManager(db_path=database_path)
    assert reloaded.recall(key, workspace=workspace) == value

    results = reloaded.search_memories(
        query=token,
        workspace=workspace,
        category="preference",
        limit=5,
    )
    assert any(item["key"] == key and item["value"] == value for item in results)
    assert all(item["workspace"] == workspace for item in results)

    for other_workspace in WORKSPACES:
        if other_workspace != workspace:
            assert reloaded.recall(key, workspace=other_workspace) is None
            other_results = reloaded.search_memories(
                query=token,
                workspace=other_workspace,
                limit=5,
            )
            assert all(item["key"] != key for item in other_results)


SENSITIVE_PAYLOADS = [
    "senha: segredo123",
    "senha = minhaSenhaForte",
    "password: private-password",
    "passwd=local-secret",
    "pwd: secret-value",
    "api_key=abcdef0123456789",
    "api-key: abcdef0123456789",
    "secret=abcdef0123456789",
    "token abcdef0123456789",
    "bearer: abcdef0123456789",
    "sk-" + "a" * 28,
    "ghp_" + "b" * 28,
    "4111 1111 1111 1111",
    "4111-1111-1111-1111",
    "4111111111111111",
    "123.456.789-09",
    "Meu dado: senha=abc123",
    "Configuração: api_key=xyz123456789",
    "Credencial token: secret-value-987654",
    "password eh senha-secreta",
]


@pytest.mark.parametrize("payload", SENSITIVE_PAYLOADS)
def test_sqlite_never_persists_sensitive_values(
    tmp_path: Path,
    payload: str,
) -> None:
    manager = MemoryManager(db_path=tmp_path / "sensitive.db")
    accepted = manager.remember(
        key="sensitive_scenario",
        value=payload,
        workspace="personal",
    )
    assert accepted is False
    assert manager.recall("sensitive_scenario", workspace="personal") is None


INVALID_WORKSPACES = [
    "unknown",
    "admin",
    "root",
    "../personal",
    "personal/../development",
    "studio_rk_backup",
    "studio-rk",
    "finance",
    "None",
    " ",
]


@pytest.mark.parametrize("workspace", INVALID_WORKSPACES)
def test_sqlite_rejects_unknown_workspace_names(
    tmp_path: Path,
    workspace: str,
) -> None:
    manager = MemoryManager(db_path=tmp_path / "invalid-workspace.db")
    with pytest.raises(InvalidWorkspaceError):
        manager.validate_workspace(workspace, allow_default=False)
    with pytest.raises(InvalidWorkspaceError):
        manager.remember(
            key="must_not_be_saved",
            value="conteúdo sem sensibilidade",
            workspace=workspace,
        )


@pytest.mark.parametrize("workspace", WORKSPACES[:4])
@pytest.mark.parametrize("scenario", range(5))
def test_sqlite_concurrent_writes_keep_independent_keys(
    tmp_path: Path,
    workspace: str,
    scenario: int,
) -> None:
    database_path = tmp_path / "concurrent.db"
    manager = MemoryManager(db_path=database_path)

    def write(index: int) -> bool:
        return manager.remember(
            key=f"parallel_{scenario}_{index}",
            value=f"registro concorrente {scenario} {index} workspace {workspace}",
            category="fact",
            workspace=workspace,
        )

    with ThreadPoolExecutor(max_workers=4) as executor:
        outcomes = list(executor.map(write, range(4)))

    assert outcomes == [True, True, True, True]

    reloaded = MemoryManager(db_path=database_path)
    for index in range(4):
        key = f"parallel_{scenario}_{index}"
        assert reloaded.recall(key, workspace=workspace) == (
            f"registro concorrente {scenario} {index} workspace {workspace}"
        )
