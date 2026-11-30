from __future__ import annotations

import io
import json
import sys
from pathlib import Path

PYTHON_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(PYTHON_ROOT))

from worker_windows_automation import MAX_OUTPUT_BYTES, run  # noqa: E402


class FakeProvider:
    def list_windows(self) -> dict[str, object]:
        return {"windows": [], "truncated": False}

    def inspect_window(self, handle: int, *, depth: int = 3) -> dict[str, object]:
        if isinstance(handle, bool) or not isinstance(handle, int) or handle <= 0:
            raise ValueError("handle must be a positive integer")
        if isinstance(depth, bool) or not isinstance(depth, int) or not 0 <= depth <= 5:
            raise ValueError("depth must be between 0 and 5")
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


def test_worker_reports_missing_optional_dependency_without_crashing(monkeypatch) -> None:
    import builtins

    original_import = builtins.__import__

    def import_without_pywinauto(name, globals=None, locals=None, fromlist=(), level=0):
        if name == "pywinauto":
            raise ImportError("simulated missing dependency")
        return original_import(name, globals, locals, fromlist, level)

    monkeypatch.setattr(builtins, "__import__", import_without_pywinauto)
    source = io.StringIO(
        json.dumps({"id": "missing", "action": "list_windows", "params": {}}) + "\n"
    )
    output = io.StringIO()

    run(source, output)

    result = json.loads(output.getvalue())
    assert result["id"] == "missing"
    assert result["ok"] is False
    assert result["error"]["code"] == "DEPENDENCY_UNAVAILABLE"
    assert "not installed" not in result["error"]["message"].lower()


def test_worker_rejects_malformed_json_and_non_object_params() -> None:
    source = io.StringIO(
        "{not-json}\n"
        + json.dumps({"id": "bad-params", "action": "inspect_window", "params": []})
        + "\n"
    )
    output = io.StringIO()

    run(source, output, provider=FakeProvider())  # type: ignore[arg-type]

    results = [json.loads(line) for line in output.getvalue().splitlines()]
    assert len(results) == 2
    assert all(result["ok"] is False for result in results)
    assert all(result["error"]["code"] == "INVALID_REQUEST" for result in results)


def test_worker_rejects_input_larger_than_limit() -> None:
    source = io.StringIO('{"id":"large","action":"list_windows","params":{}}' + (" " * 20_000) + "\n")
    output = io.StringIO()

    run(source, output, provider=FakeProvider())  # type: ignore[arg-type]

    result = json.loads(output.getvalue())
    assert result["ok"] is False
    assert result["error"]["code"] == "INVALID_REQUEST"
    assert "tamanho permitido" in result["error"]["message"]


def test_worker_caps_oversized_provider_responses() -> None:
    class HugeProvider(FakeProvider):
        def list_windows(self) -> dict[str, object]:
            return {"content": "x" * (MAX_OUTPUT_BYTES + 100)}

    source = io.StringIO(
        json.dumps({"id": "huge", "action": "list_windows", "params": {}}) + "\n"
    )
    output = io.StringIO()

    run(source, output, provider=HugeProvider())  # type: ignore[arg-type]

    result = json.loads(output.getvalue())
    assert result["id"] == "huge"
    assert result["ok"] is False
    assert result["error"]["code"] == "RESPONSE_TOO_LARGE"


def test_worker_refuses_invalid_window_handles_and_depth() -> None:
    for params in [
        {"handle": True, "depth": 1},
        {"handle": -1, "depth": 1},
        {"handle": 10, "depth": 6},
        {"handle": 10, "depth": True},
    ]:
        source = io.StringIO(
            json.dumps({"id": "invalid", "action": "inspect_window", "params": params}) + "\n"
        )
        output = io.StringIO()

        run(source, output, provider=FakeProvider())  # type: ignore[arg-type]

        result = json.loads(output.getvalue())
        assert result["ok"] is False
        assert result["error"]["code"] == "INVALID_REQUEST"
