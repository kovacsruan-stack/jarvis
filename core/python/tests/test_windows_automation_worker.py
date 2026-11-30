from __future__ import annotations

import io
import json
import sys
from pathlib import Path

PYTHON_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PYTHON_ROOT))

from worker_windows_automation import run  # noqa: E402


class FakeProvider:
    def list_windows(self) -> dict[str, object]:
        return {"windows": [], "truncated": False}

    def inspect_window(self, handle: int, *, depth: int = 3) -> dict[str, object]:
        return {"handle": handle, "controls": [], "depth": depth, "read_only": True}


def test_worker_processes_multiple_jsonl_requests() -> None:
    source = io.StringIO(
        json.dumps({"id": "1", "action": "list_windows", "params": {}}) + "\n"
        + json.dumps({"id": "2", "action": "inspect_window", "params": {"handle": 10}}) + "\n"
    )
    output = io.StringIO()

    run(source, output, provider=FakeProvider())  # type: ignore[arg-type]

    results = [json.loads(line) for line in output.getvalue().splitlines()]
    assert results[0]["id"] == "1"
    assert results[0]["ok"] is True
    assert results[1]["result"]["handle"] == 10
    assert results[1]["result"]["read_only"] is True


def test_worker_refuses_actions_that_are_not_allowlisted() -> None:
    source = io.StringIO(
        json.dumps({"id": "3", "action": "click", "params": {"handle": 10}}) + "\n"
    )
    output = io.StringIO()

    run(source, output, provider=FakeProvider())  # type: ignore[arg-type]

    result = json.loads(output.getvalue())
    assert result["ok"] is False
    assert result["error"]["code"] == "INVALID_REQUEST"
