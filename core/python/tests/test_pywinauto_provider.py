from __future__ import annotations

import pytest

from jarvis.automation.pywinauto_provider import (
    PyWinAutoDesktopProvider,
    PyWinAutoUnavailable,
)


class FakeWrapper:
    def __init__(
        self,
        *,
        handle: int = 10,
        title: str = "Window",
        control_type: str = "Window",
        automation_id: str = "",
        children: list[FakeWrapper] | None = None,
        visible: bool = True,
        enabled: bool = True,
        exists: bool = True,
    ) -> None:
        self._handle = handle
        self._title = title
        self._control_type = control_type
        self._automation_id = automation_id
        self._children = children or []
        self._visible = visible
        self._enabled = enabled
        self._exists = exists

    def handle(self) -> int:
        return self._handle

    def window_text(self) -> str:
        return self._title

    def class_name(self) -> str:
        return "FakeWindow"

    def process_id(self) -> int:
        return 4242

    def is_visible(self) -> bool:
        return self._visible

    def is_enabled(self) -> bool:
        return self._enabled

    def control_type(self) -> str:
        return self._control_type

    def automation_id(self) -> str:
        return self._automation_id

    def exists(self, timeout: float = 0) -> bool:
        return self._exists

    def children(self) -> list[FakeWrapper]:
        return self._children


class FakeDesktop:
    def __init__(self, windows: list[FakeWrapper]) -> None:
        self._windows = windows
        self.requested_backend: str | None = None

    def __call__(self, *, backend: str) -> FakeDesktop:
        self.requested_backend = backend
        return self

    def windows(self, *, visible_only: bool, enabled_only: bool) -> list[FakeWrapper]:
        assert visible_only is True
        assert enabled_only is False
        return self._windows

    def window(self, *, handle: int) -> FakeWrapper:
        return next(window for window in self._windows if window.handle() == handle)


def test_list_windows_returns_bounded_visible_metadata() -> None:
    desktop = FakeDesktop(
        [
            FakeWrapper(handle=10, title="Visible"),
            FakeWrapper(handle=11, title="Hidden", visible=False),
            FakeWrapper(handle=12, title="Second"),
        ]
    )
    provider = PyWinAutoDesktopProvider(desktop_factory=desktop, max_windows=1)

    result = provider.list_windows()

    assert desktop.requested_backend == "uia"
    assert result["truncated"] is True
    assert len(result["windows"]) == 1
    assert result["windows"][0]["title"] == "Visible"


def test_inspect_window_includes_safe_labels_but_never_edit_contents() -> None:
    edit = FakeWrapper(
        handle=21,
        title="PRIVATE PASSWORD VALUE",
        control_type="Edit",
        automation_id="passwordField",
    )
    button = FakeWrapper(
        handle=22,
        title="Continue",
        control_type="Button",
        automation_id="continueButton",
    )
    root = FakeWrapper(handle=20, title="Login", children=[edit, button])
    desktop = FakeDesktop([root])
    provider = PyWinAutoDesktopProvider(desktop_factory=desktop)

    result = provider.inspect_window(20, depth=2)

    assert result["read_only"] is True
    assert len(result["controls"]) == 3
    edit_node = next(node for node in result["controls"] if node["automation_id"] == "passwordField")
    button_node = next(node for node in result["controls"] if node["automation_id"] == "continueButton")
    assert "label" not in edit_node
    assert button_node["label"] == "Continue"
    assert "PRIVATE PASSWORD VALUE" not in repr(result)


def test_inspect_window_rejects_invalid_handles_and_depth() -> None:
    provider = PyWinAutoDesktopProvider(desktop_factory=FakeDesktop([FakeWrapper()]))

    with pytest.raises(ValueError):
        provider.inspect_window(True)

    with pytest.raises(ValueError):
        provider.inspect_window(10, depth=99)


def test_inspect_window_rejects_missing_windows() -> None:
    desktop = FakeDesktop([FakeWrapper(handle=10, exists=False)])
    provider = PyWinAutoDesktopProvider(desktop_factory=desktop)

    with pytest.raises(LookupError):
        provider.inspect_window(10)


def test_missing_dependency_fails_with_actionable_error(monkeypatch: pytest.MonkeyPatch) -> None:
    def missing_import() -> None:
        raise PyWinAutoUnavailable("pywinauto is not installed in the JARVIS Python runtime.")

    provider = PyWinAutoDesktopProvider(desktop_factory=lambda **_: missing_import())

    with pytest.raises(PyWinAutoUnavailable):
        provider.list_windows()
