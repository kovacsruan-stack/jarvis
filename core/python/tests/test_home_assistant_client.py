from __future__ import annotations

import json
import threading
import tempfile
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

import pytest

from jarvis.home_assistant import HomeAssistantClient, HomeAssistantError
from jarvis.skills.contracts import SkillExecutionContext
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import HomeAssistantControlSkill
from jarvis.skills.registry import SkillRegistry
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.policy_engine import PolicyEngine


class FakeHomeAssistantState:
    def __init__(self) -> None:
        self.lock = threading.Lock()
        self.token = "ha-test-token"
        self.status_code = 200
        self.invalid_json = False
        self.entities: dict[str, dict[str, Any]] = {
            "light.sala": {
                "entity_id": "light.sala",
                "state": "off",
                "attributes": {"friendly_name": "Sala"},
            },
            "light.quarto": {
                "entity_id": "light.quarto",
                "state": "off",
                "attributes": {"friendly_name": "Quarto"},
            },
            "scene.noite": {
                "entity_id": "scene.noite",
                "state": "scening",
                "attributes": {"friendly_name": "Noite"},
            },
            "scene.noite_jantar": {
                "entity_id": "scene.noite_jantar",
                "state": "scening",
                "attributes": {"friendly_name": "Noite Jantar"},
            },
        }
        self.service_calls: list[tuple[str, dict[str, Any]]] = []

    def snapshot(self) -> list[dict[str, Any]]:
        with self.lock:
            return [dict(item, attributes=dict(item["attributes"])) for item in self.entities.values()]

    def get_state(self, entity_id: str) -> dict[str, Any] | None:
        with self.lock:
            item = self.entities.get(entity_id)
            return dict(item, attributes=dict(item["attributes"])) if item else None

    def set_state(self, entity_id: str, state: str) -> None:
        with self.lock:
            if entity_id in self.entities:
                self.entities[entity_id]["state"] = state

    def add_call(self, service: str, payload: dict[str, Any]) -> None:
        with self.lock:
            self.service_calls.append((service, payload))
            entity_ids = payload.get("entity_id", [])
            if isinstance(entity_ids, str):
                entity_ids = [entity_ids]
            if service == "light/turn_on":
                for entity_id in entity_ids:
                    if entity_id in self.entities:
                        self.entities[entity_id]["state"] = "on"
            elif service == "light/turn_off":
                for entity_id in entity_ids:
                    if entity_id in self.entities:
                        self.entities[entity_id]["state"] = "off"

    def calls(self) -> list[tuple[str, dict[str, Any]]]:
        with self.lock:
            return list(self.service_calls)


@contextmanager
def fake_home_assistant(state: FakeHomeAssistantState | None = None):
    backend = state or FakeHomeAssistantState()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:
            return

        def _reply(self, status: int, value: Any) -> None:
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            if backend.invalid_json and status == 200:
                self.wfile.write(b"{not-json")
            else:
                self.wfile.write(json.dumps(value).encode("utf-8"))

        def _authorized(self) -> bool:
            if self.headers.get("Authorization") == f"Bearer {backend.token}":
                return True
            self._reply(401, {"message": "unauthorized"})
            return False

        def do_GET(self) -> None:
            if not self._authorized():
                return
            if backend.status_code != 200:
                self._reply(backend.status_code, {"message": "simulated"})
                return
            if self.path == "/api/states":
                self._reply(200, backend.snapshot())
                return
            if self.path.startswith("/api/states/"):
                from urllib.parse import unquote
                entity_id = unquote(self.path.removeprefix("/api/states/"))
                result = backend.get_state(entity_id)
                self._reply(200 if result else 404, result or {"message": "not found"})
                return
            self._reply(404, {"message": "not found"})

        def do_POST(self) -> None:
            if not self._authorized():
                return
            size = int(self.headers.get("Content-Length", "0"))
            payload = json.loads(self.rfile.read(size).decode("utf-8")) if size else {}
            service = self.path.removeprefix("/api/services/")
            backend.add_call(service, payload)
            self._reply(200, {"success": True})

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield backend, f"http://127.0.0.1:{server.server_port}"
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)


def test_home_assistant_client_lists_only_light_entities() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        lights = client.get_lights()
        assert {item["entity_id"] for item in lights} == {"light.sala", "light.quarto"}


def test_home_assistant_lights_turn_on_requires_and_confirms_selected_target() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.control_lights(turn_on=True, target_query="sala")

        assert result.success is True
        assert result.entity_ids == ("light.sala",)
        assert result.entity_names == ("Sala",)
        assert backend.calls() == [
            ("light/turn_on", {"entity_id": ["light.sala"]}),
        ]
        assert backend.get_state("light.sala")["state"] == "on"
        assert backend.get_state("light.quarto")["state"] == "off"


def test_home_assistant_all_lights_only_when_target_is_explicitly_empty() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.control_lights(turn_on=False, target_query=None)

        assert result.success is True
        assert set(result.entity_ids) == {"light.sala", "light.quarto"}
        assert backend.calls() == [
            ("light/turn_off", {"entity_id": ["light.sala", "light.quarto"]}),
        ]


def test_home_assistant_missing_target_never_calls_service() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.control_lights(turn_on=True, target_query="lâmpada inexistente")

        assert result.success is False
        assert result.error_code == "LIGHT_NOT_FOUND"
        assert backend.calls() == []


def test_home_assistant_scene_activation_resolves_one_exact_scene() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.activate_scene("noite")

        assert result.success is False
        assert result.error_code == "SCENE_AMBIGUOUS"
        assert backend.calls() == []


def test_home_assistant_scene_activation_never_guesses_ambiguous_scene() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.activate_scene("noite jantar")

        assert result.success is True
        assert result.entity_ids == ("scene.noite_jantar",)
        assert backend.calls() == [
            ("scene/turn_on", {"entity_id": "scene.noite_jantar"}),
        ]


@pytest.mark.parametrize(
    ("status_code", "error_code"),
    [(401, "AUTHENTICATION_FAILED"), (403, "ACCESS_FORBIDDEN"), (500, "HTTP_500")],
)
def test_home_assistant_maps_http_errors_without_exposing_token(
    status_code: int,
    error_code: str,
) -> None:
    state = FakeHomeAssistantState()
    state.status_code = status_code
    with fake_home_assistant(state) as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        result = client.control_lights(turn_on=True, target_query="sala")
        assert result.success is False
        assert result.error_code == error_code
        assert backend.calls() == []
        assert backend.token not in result.message


def test_home_assistant_missing_token_fails_before_network_request() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, None)
        assert client.is_configured is False
        with pytest.raises(HomeAssistantError, match="CREDENTIAL_MISSING"):
            client.get_lights()
        assert backend.calls() == []


def test_home_assistant_invalid_json_is_reported_as_invalid_response() -> None:
    state = FakeHomeAssistantState()
    state.invalid_json = True
    with fake_home_assistant(state) as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        with pytest.raises(HomeAssistantError, match="INVALID_RESPONSE"):
            client.get_lights()


def test_home_assistant_offline_server_returns_connection_failed() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler)
    port = server.server_port
    server.server_close()
    client = HomeAssistantClient(f"http://127.0.0.1:{port}", "token")
    with pytest.raises(HomeAssistantError, match="CONNECTION_FAILED"):
        client.get_lights()


def test_home_assistant_config_rejects_credentials_and_query_in_url() -> None:
    for url in [
        "http://user:password@127.0.0.1:8123",
        "http://127.0.0.1:8123?token=secret",
        "file:///etc/passwd",
    ]:
        with pytest.raises(ValueError):
            HomeAssistantClient(url, "token")


def test_home_assistant_service_call_is_blocked_until_exact_r2_approval() -> None:
    with fake_home_assistant() as (backend, base_url), tempfile.TemporaryDirectory() as temp_dir:
        client = HomeAssistantClient(base_url, backend.token)
        registry = SkillRegistry()
        registry.register(HomeAssistantControlSkill(client))
        approvals = ApprovalService(default_ttl_sec=60)
        dispatcher = SkillDispatcher(
            registry=registry,
            policy_engine=PolicyEngine(r2_requires_confirmation=True),
            approval_service=approvals,
            audit_log=AuditLog(log_file=Path(temp_dir) / "audit.jsonl"),
        )
        context = SkillExecutionContext(
            session_id="ha-http-test",
            correlation_id="ha-http-r2",
            plan_id="ha-test",
            task_id="light-on",
            workspace="personal",
            actor="test",
        )
        args = {"action": "lights_on", "target": "sala"}

        pending = dispatcher.dispatch("home_assistant_control", args, context)
        assert pending.success is False
        assert pending.requires_approval is True
        assert pending.confirmation_token
        assert backend.calls() == []
        assert backend.get_state("light.sala")["state"] == "off"

        approved_context = SkillExecutionContext(
            session_id=context.session_id,
            correlation_id=context.correlation_id,
            plan_id=context.plan_id,
            task_id=context.task_id,
            workspace=context.workspace,
            actor=context.actor,
            confirmation_token=pending.confirmation_token,
        )
        completed = dispatcher.dispatch("home_assistant_control", args, approved_context)
        assert completed.success is True
        assert backend.get_state("light.sala")["state"] == "on"
        assert len(backend.calls()) == 1

        replayed = dispatcher.dispatch("home_assistant_control", args, approved_context)
        assert replayed.requires_approval is True
        assert len(backend.calls()) == 1


def test_home_assistant_probe_reports_reachable_without_sending_credentials() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, None)
        result = client.probe()

        assert result == {
            "reachable": True,
            "http_status": 401,
            "reason": "AUTH_REQUIRED",
        }
        assert client.is_configured is False
        assert backend.calls() == []


def test_home_assistant_probe_reports_offline_without_credentials() -> None:
    server = ThreadingHTTPServer(("127.0.0.1", 0), BaseHTTPRequestHandler)
    port = server.server_port
    server.server_close()

    client = HomeAssistantClient(f"http://127.0.0.1:{port}", None)
    assert client.probe() == {
        "reachable": False,
        "reason": "CONNECTION_FAILED",
    }


def test_home_assistant_lists_entities_with_safe_attributes_and_domain_filter() -> None:
    state = FakeHomeAssistantState()
    state.entities["sensor.temperature"] = {
        "entity_id": "sensor.temperature",
        "state": "23.4",
        "attributes": {
            "friendly_name": "Temperatura",
            "unit_of_measurement": "°C",
            "api_token": "must-not-leak",
        },
    }
    with fake_home_assistant(state) as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        lights = client.get_entities(domain="light", limit=10)
        assert {item["entity_id"] for item in lights} == {"light.sala", "light.quarto"}

        entities = client.get_entities(limit=20)
        temperature = next(item for item in entities if item["entity_id"] == "sensor.temperature")
        assert temperature["state"] == "23.4"
        assert temperature["attributes"]["friendly_name"] == "Temperatura"
        assert "api_token" not in temperature["attributes"]


def test_home_assistant_get_entity_state_reads_one_exact_entity_without_writes() -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        entity = client.get_entity_state("light.sala")
        assert entity["entity_id"] == "light.sala"
        assert entity["state"] == "off"
        assert backend.calls() == []


@pytest.mark.parametrize("entity_id", [
    "../config", "light/../../secrets", "http://attacker.test", "switch.admin-token",
])
def test_home_assistant_rejects_invalid_or_unapproved_entity_ids(entity_id: str) -> None:
    with fake_home_assistant() as (backend, base_url):
        client = HomeAssistantClient(base_url, backend.token)
        with pytest.raises(ValueError):
            client.get_entity_state(entity_id)
        assert backend.calls() == []


def test_home_assistant_does_not_follow_redirects_or_forward_bearer_token() -> None:
    attacker_requests: list[str | None] = []

    class AttackerHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:
            return

        def do_GET(self) -> None:
            attacker_requests.append(self.headers.get("Authorization"))
            self.send_response(200)
            self.end_headers()
            self.wfile.write(b"[]")

    attacker = ThreadingHTTPServer(("127.0.0.1", 0), AttackerHandler)
    attacker_thread = threading.Thread(target=attacker.serve_forever, daemon=True)
    attacker_thread.start()

    class RedirectHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:
            return

        def do_GET(self) -> None:
            self.send_response(302)
            self.send_header("Location", f"http://127.0.0.1:{attacker.server_port}/steal")
            self.end_headers()

    redirect = ThreadingHTTPServer(("127.0.0.1", 0), RedirectHandler)
    redirect_thread = threading.Thread(target=redirect.serve_forever, daemon=True)
    redirect_thread.start()
    try:
        client = HomeAssistantClient(f"http://127.0.0.1:{redirect.server_port}", "ha-secret-token")
        with pytest.raises(HomeAssistantError, match="HTTP_302"):
            client.get_lights()
        assert attacker_requests == []
    finally:
        redirect.shutdown()
        redirect.server_close()
        redirect_thread.join(timeout=2)
        attacker.shutdown()
        attacker.server_close()
        attacker_thread.join(timeout=2)


def test_home_assistant_rejects_response_larger_than_one_megabyte() -> None:
    class OversizedHandler(BaseHTTPRequestHandler):
        def log_message(self, *_args: Any) -> None:
            return

        def do_GET(self) -> None:
            body = b"[" + (b" " * (1_000_100)) + b"]"
            self.send_response(200)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

    server = ThreadingHTTPServer(("127.0.0.1", 0), OversizedHandler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        client = HomeAssistantClient(f"http://127.0.0.1:{server.server_port}", "token")
        with pytest.raises(HomeAssistantError, match="RESPONSE_TOO_LARGE"):
            client.get_lights()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=2)
