from __future__ import annotations

import importlib.util
import json
import os
import sys
import traceback
from pathlib import Path


def emit(payload: dict[str, object]) -> None:
    sys.stdout.write(json.dumps(payload, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def load_controller():
    legacy_file = Path(
        os.environ.get(
            "JARVIS_LEGACY_HOLOGRAM_FILE",
            r"C:\ProgramData\SentinelX\workspace\jarvis\src\jarvis\hologram.py",
        )
    ).resolve()

    if not legacy_file.is_file():
        raise FileNotFoundError(f"Módulo holográfico legado não encontrado: {legacy_file}")

    spec = importlib.util.spec_from_file_location("jarvis_legacy_hologram", legacy_file)
    if spec is None or spec.loader is None:
        raise RuntimeError("Não foi possível carregar o módulo holográfico legado.")

    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.HologramController


def main() -> int:
    controller = None
    try:
        HologramController = load_controller()
        controller = HologramController(enabled=True)
        controller.start()

        ready_event = getattr(controller, "ui_ready", None)
        if ready_event is not None:
            ready_event.wait(timeout=8.0)

        emit({"ready": True})

        allowed_states = {
            "standby",
            "listening",
            "processing",
            "executing",
            "speaking",
            "success",
            "error",
        }

        for raw_line in sys.stdin:
            raw_line = raw_line.strip()
            if not raw_line:
                continue

            try:
                message = json.loads(raw_line)
                action = message.get("action")

                if action == "hide":
                    controller.hide()
                elif action == "state":
                    state = str(message.get("state", "standby"))
                    text = str(message.get("message", ""))[:160]
                    if state not in allowed_states:
                        emit({"ok": False, "error": "Estado holográfico inválido."})
                        continue
                    controller.set_state(state, text)
                elif action == "stop":
                    break
                else:
                    emit({"ok": False, "error": "Ação holográfica desconhecida."})
            except Exception as exc:
                emit({"ok": False, "error": str(exc)[:240]})

    except Exception as exc:
        traceback.print_exc(file=sys.stderr)
        emit({"ready": False, "error": str(exc)[:240]})
        return 1
    finally:
        if controller is not None:
            try:
                controller.hide()
                controller.stop()
            except Exception:
                traceback.print_exc(file=sys.stderr)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())