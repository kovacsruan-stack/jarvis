from __future__ import annotations

import sys
import time
import unittest
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[1]
if str(PROJECT_ROOT) not in sys.path:
    sys.path.insert(0, str(PROJECT_ROOT))

from desktop.hologram import HologramController


class HologramAutoHideTests(unittest.TestCase):
    def setUp(self) -> None:
        self.controller = HologramController(enabled=True)

    def test_listening_expires_after_ten_seconds(self) -> None:
        self.controller.set_state("listening", "Aguardando comando")
        deadline = self.controller.auto_hide_deadline_ns
        self.assertIsNotNone(deadline)
        remaining_seconds = (deadline - time.monotonic_ns()) / 1_000_000_000
        self.assertGreater(remaining_seconds, 9.9)
        self.assertLessEqual(remaining_seconds, 10.0)
        self.assertFalse(self.controller._auto_hide_due(deadline - 1))
        self.assertTrue(self.controller._auto_hide_due(deadline))

    def test_success_expires_after_short_grace_period(self) -> None:
        self.controller.set_state("success", "Concluído")
        deadline = self.controller.auto_hide_deadline_ns
        self.assertIsNotNone(deadline)
        self.assertTrue(self.controller._auto_hide_due(deadline))

    def test_error_expires_without_renderer_timer(self) -> None:
        self.controller.set_state("error", "Falha")
        deadline = self.controller.auto_hide_deadline_ns
        self.assertIsNotNone(deadline)
        self.assertTrue(self.controller._auto_hide_due(deadline))

    def test_active_work_states_do_not_auto_hide(self) -> None:
        for state in ("processing", "executing", "speaking"):
            with self.subTest(state=state):
                self.controller.set_state(state, "Em andamento")
                self.assertIsNone(self.controller.auto_hide_deadline_ns)
                self.assertFalse(self.controller._auto_hide_due(10**30))

    def test_new_activity_replaces_previous_deadline(self) -> None:
        self.controller.set_state("listening")
        first_deadline = self.controller.auto_hide_deadline_ns
        self.controller.set_state("listening", "Nova atividade")
        second_deadline = self.controller.auto_hide_deadline_ns
        self.assertGreater(second_deadline, first_deadline)

    def test_hide_clears_deadline_and_marks_overlay_hidden(self) -> None:
        self.controller.set_state("listening")
        self.assertIsNotNone(self.controller.auto_hide_deadline_ns)
        self.controller.hide()
        snapshot = self.controller.snapshot()
        self.assertFalse(snapshot["visible"])
        self.assertEqual(snapshot["state"], "standby")
        self.assertIsNone(self.controller.auto_hide_deadline_ns)
        self.assertFalse(self.controller._auto_hide_due(10**30))


if __name__ == "__main__":
    unittest.main()
