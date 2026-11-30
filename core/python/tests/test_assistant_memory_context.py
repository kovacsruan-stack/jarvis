from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

from jarvis.memory.database import MemoryManager


def test_worker_includes_pinned_important_memory_even_without_keyword_match(
    tmp_path: Path,
) -> None:
    data_dir = tmp_path / "data"
    database_path = data_dir / "jarvis_memory.db"
    manager = MemoryManager(db_path=database_path)

    assert manager.remember(
        key="jarvis_architecture",
        value="O JARVIS deve usar SQLite local como memória persistente canônica.",
        category="project",
        workspace="personal",
        importance=10,
    )
    assert manager.remember(
        key="old_weather_note",
        value="A previsão do tempo foi consultada em outra ocasião.",
        category="fact",
        workspace="personal",
        importance=3,
    )

    request = {
        "id": "important-memory-context",
        "action": "memory_context",
        "args": {
            "query": "Qual é o codinome do laboratório espacial?",
            "workspace": "personal",
        },
    }
    environment = os.environ.copy()
    environment.update({
        "JARVIS_CORE_DATA_DIR": str(data_dir),
        "JARVIS_CORE_DB_PATH": str(database_path),
        "JARVIS_CORE_LOG_LEVEL": "ERROR",
    })

    worker_path = Path(__file__).resolve().parents[1] / "worker.py"
    completed = subprocess.run(
        [sys.executable, str(worker_path)],
        input=json.dumps(request, ensure_ascii=False) + "\n",
        text=True,
        capture_output=True,
        timeout=20,
        env=environment,
        check=False,
    )

    assert completed.returncode == 0, completed.stderr
    response = json.loads(completed.stdout.strip().splitlines()[-1])
    assert response["ok"] is True
    context = response["result"]["context"]
    assert "jarvis_architecture" in context
    assert "IMPORTANTE 10/10" in context
    assert "old_weather_note" not in context
    assert "O JARVIS deve usar SQLite local" in context
