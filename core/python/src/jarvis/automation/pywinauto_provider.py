from __future__ import annotations

from collections import deque
from typing import Any, Callable


MAX_WINDOWS = 100
MAX_CONTROLS = 250
MAX_DEPTH = 5
SAFE_LABEL_CONTROL_TYPES = frozenset(
    {"Button", "Text", "CheckBox", "RadioButton", "TabItem", "ListItem", "MenuItem"}
)


class PyWinAutoUnavailable(RuntimeError):
    """Raised when the optional pywinauto dependency is not installed."""


class PyWinAutoDesktopProvider:
    """Read-only UI Automation inspection provider.

    This adapter intentionally does not expose click, keyboard, shell, process,
    registry or filesystem operations. It can inspect window metadata and a
    bounded accessibility tree. Interaction will be added only behind the
    JARVIS local-only route and per-action approval policy.
    """

    def __init__(
        self,
        desktop_factory: Callable[..., Any] | None = None,
        *,
        max_windows: int = MAX_WINDOWS,
        max_controls: int = MAX_CONTROLS,
    ) -> None:
        if not 1 <= max_windows <= MAX_WINDOWS:
            raise ValueError(f"max_windows must be between 1 and {MAX_WINDOWS}")
        if not 1 <= max_controls <= MAX_CONTROLS:
            raise ValueError(f"max_controls must be between 1 and {MAX_CONTROLS}")

        self._desktop_factory = desktop_factory
        self._max_windows = max_windows
        self._max_controls = max_controls

    def _desktop(self) -> Any:
        factory = self._desktop_factory
        if factory is None:
            try:
                from pywinauto import Desktop
            except ImportError as exc:
                raise PyWinAutoUnavailable(
                    "pywinauto is not installed in the JARVIS Python runtime."
                ) from exc
            factory = Desktop

        return factory(backend="uia")

    @staticmethod
    def _safe_call(wrapper: Any, method_name: str, default: Any = None) -> Any:
        try:
            method = getattr(wrapper, method_name, None)
            return method() if callable(method) else default
        except Exception:
            return default

    def list_windows(self) -> dict[str, Any]:
        """Return a bounded list of visible top-level windows."""
        desktop = self._desktop()
        wrappers = desktop.windows(visible_only=True, enabled_only=False)
        windows: list[dict[str, Any]] = []

        for wrapper in wrappers:
            if len(windows) >= self._max_windows:
                break

            handle = self._safe_call(wrapper, "handle")
            if not isinstance(handle, int) or handle <= 0:
                continue

            visible = self._safe_call(wrapper, "is_visible", True)
            if visible is False:
                continue

            windows.append(
                {
                    "handle": handle,
                    "title": str(self._safe_call(wrapper, "window_text", "") or "")[:200],
                    "class_name": str(self._safe_call(wrapper, "class_name", "") or "")[:120],
                    "process_id": self._safe_call(wrapper, "process_id"),
                    "visible": bool(visible),
                    "enabled": bool(self._safe_call(wrapper, "is_enabled", False)),
                }
            )

        return {"windows": windows, "truncated": len(windows) >= self._max_windows}

    def inspect_window(self, handle: int, *, depth: int = 3) -> dict[str, Any]:
        """Inspect safe accessibility metadata for one window handle."""
        if isinstance(handle, bool) or not isinstance(handle, int) or handle <= 0:
            raise ValueError("handle must be a positive integer")
        if isinstance(depth, bool) or not isinstance(depth, int) or not 0 <= depth <= MAX_DEPTH:
            raise ValueError(f"depth must be between 0 and {MAX_DEPTH}")

        window = self._desktop().window(handle=handle)
        exists = self._safe_call(window, "exists", False)
        if not exists:
            raise LookupError("The requested window is not available.")

        nodes: list[dict[str, Any]] = []
        queue: deque[tuple[Any, int]] = deque([(window, 0)])
        truncated = False

        while queue:
            wrapper, current_depth = queue.popleft()
            if len(nodes) >= self._max_controls:
                truncated = True
                break

            control_type = str(
                self._safe_call(wrapper, "control_type", "Unknown") or "Unknown"
            )[:80]
            node: dict[str, Any] = {
                "control_type": control_type,
                "automation_id": str(
                    self._safe_call(wrapper, "automation_id", "") or ""
                )[:120],
                "class_name": str(
                    self._safe_call(wrapper, "class_name", "") or ""
                )[:120],
                "depth": current_depth,
            }

            # Never read editable fields or document contents; only safe labels
            # that identify static/action controls are included.
            if control_type in SAFE_LABEL_CONTROL_TYPES:
                node["label"] = str(
                    self._safe_call(wrapper, "window_text", "") or ""
                )[:160]

            nodes.append(node)
            if current_depth >= depth:
                continue

            children = self._safe_call(wrapper, "children", [])
            if not isinstance(children, list):
                continue

            for child in children:
                if len(nodes) + len(queue) >= self._max_controls:
                    truncated = True
                    break
                queue.append((child, current_depth + 1))

        return {
            "handle": handle,
            "controls": nodes,
            "truncated": truncated,
            "read_only": True,
        }
