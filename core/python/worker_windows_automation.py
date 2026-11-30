from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any, TextIO

PYTHON_ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(PYTHON_ROOT / "src"))

from jarvis.automation.pywinauto_provider import (
    PyWinAutoDesktopProvider,
    PyWinAutoUnavailable,
)

MAX_INPUT_BYTES = 16_384
MAX_OUTPUT_BYTES = 1_000_000


def _write_response(output: TextIO, response: dict[str, Any]) -> None:
    encoded = json.dumps(response, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > MAX_OUTPUT_BYTES:
        encoded = json.dumps(
            {
                "id": response.get("id"),
                "ok": False,
                "error": {
                    "code": "RESPONSE_TOO_LARGE",
                    "message": "A resposta excedeu o limite permitido.",
                },
            },
            ensure_ascii=False,
            separators=(",", ":"),
        )
    output.write(encoded + "\n")
    output.flush()


def dispatch(
    request: dict[str, Any],
    provider: PyWinAutoDesktopProvider,
) -> dict[str, Any]:
    request_id = request.get("id")
    if not isinstance(request_id, str) or not 1 <= len(request_id) <= 80:
        raise ValueError("request id inválido.")

    action = request.get("action")
    params = request.get("params", {})
    if not isinstance(params, dict):
        raise ValueError("params deve ser um objeto.")

    if action == "list_windows":
        if params:
            raise ValueError("list_windows não aceita parâmetros.")
        return provider.list_windows()

    if action == "inspect_window":
        allowed = {"handle", "depth"}
        if set(params) - allowed:
            raise ValueError("Parâmetros não permitidos para inspect_window.")
        return provider.inspect_window(
            handle=params.get("handle"),
            depth=params.get("depth", 3),
        )

    raise ValueError("Ação de automação não autorizada.")


def run(
    input_stream: TextIO = sys.stdin,
    output_stream: TextIO = sys.stdout,
    provider: PyWinAutoDesktopProvider | None = None,
) -> None:
    automation = provider or PyWinAutoDesktopProvider()

    for raw_line in input_stream:
        request_id: str | None = None
        try:
            if len(raw_line.encode("utf-8")) > MAX_INPUT_BYTES:
                raise ValueError("A solicitação excedeu o tamanho permitido.")

            request = json.loads(raw_line)
            if not isinstance(request, dict):
                raise ValueError("A solicitação deve ser um objeto JSON.")

            request_id = request.get("id")
            result = dispatch(request, automation)
            response = {
                "id": request_id,
                "ok": True,
                "result": result,
            }
        except PyWinAutoUnavailable:
            response = {
                "id": request_id,
                "ok": False,
                "error": {
                    "code": "DEPENDENCY_UNAVAILABLE",
                    "message": "O ambiente isolado de automação Windows não está disponível.",
                },
            }
        except (ValueError, TypeError, LookupError) as error:
            response = {
                "id": request_id,
                "ok": False,
                "error": {
                    "code": "INVALID_REQUEST",
                    "message": str(error)[:300],
                },
            }
        except Exception:
            response = {
                "id": request_id,
                "ok": False,
                "error": {
                    "code": "AUTOMATION_FAILED",
                    "message": "Não foi possível consultar a árvore de acessibilidade.",
                },
            }

        _write_response(output_stream, response)


if __name__ == "__main__":
    run()
