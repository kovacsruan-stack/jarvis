from __future__ import annotations

import asyncio
import json

import pytest
import websockets

from jarvis.home_assistant import HomeAssistantError
from jarvis.home_assistant_websocket import HomeAssistantWebSocketClient


def test_home_assistant_websocket_discovers_entities_and_services() -> None:
    async def scenario() -> None:
        async def handler(websocket):
            await websocket.send(json.dumps({"type": "auth_required"}))
            auth = json.loads(await websocket.recv())
            assert auth["type"] == "auth"
            assert auth["access_token"] == "test-token"
            await websocket.send(json.dumps({"type": "auth_ok"}))

            states_request = json.loads(await websocket.recv())
            assert states_request["type"] == "get_states"
            await websocket.send(json.dumps({
                "id": states_request["id"],
                "type": "result",
                "success": True,
                "result": [
                    {"entity_id": "light.sala", "state": "on", "attributes": {"friendly_name": "Sala"}},
                    {"entity_id": "lock.porta", "state": "locked", "attributes": {"friendly_name": "Porta"}},
                    {"entity_id": "unknown.private", "state": "secret", "attributes": {"friendly_name": "Privado"}},
                ],
            }))

            services_request = json.loads(await websocket.recv())
            assert services_request["type"] == "get_services"
            await websocket.send(json.dumps({
                "id": services_request["id"],
                "type": "result",
                "success": True,
                "result": {
                    "light": {"turn_on": {}, "turn_off": {}},
                    "lock": {"lock": {}, "unlock": {}},
                    "unknown": {"dangerous": {}},
                },
            }))

        async with websockets.serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            client = HomeAssistantWebSocketClient(f"http://127.0.0.1:{port}", "test-token")
            result = await client.discover()
            assert result["entity_count"] == 2
            assert {item["entity_id"] for item in result["entities"]} == {"light.sala", "lock.porta"}
            assert result["services"] == {
                "light": ["turn_off", "turn_on"],
                "lock": ["lock", "unlock"],
            }

    asyncio.run(scenario())


def test_home_assistant_websocket_refuses_missing_token() -> None:
    client = HomeAssistantWebSocketClient("http://127.0.0.1:8123", None)
    with pytest.raises(HomeAssistantError, match="CREDENTIAL_MISSING"):
        asyncio.run(client.discover())


def test_home_assistant_websocket_rejects_unsafe_url() -> None:
    with pytest.raises(ValueError):
        HomeAssistantWebSocketClient("http://user:password@localhost:8123", "token")


def test_home_assistant_websocket_yields_sanitized_state_events() -> None:
    async def scenario() -> None:
        async def handler(websocket):
            await websocket.send(json.dumps({"type": "auth_required"}))
            await websocket.recv()
            await websocket.send(json.dumps({"type": "auth_ok"}))
            subscription = json.loads(await websocket.recv())
            assert subscription["type"] == "subscribe_events"
            assert subscription["event_type"] == "state_changed"
            await websocket.send(json.dumps({
                "id": subscription["id"],
                "type": "result",
                "success": True,
                "result": {},
            }))
            await websocket.send(json.dumps({
                "type": "event",
                "event": {
                    "event_type": "state_changed",
                    "time_fired": "2026-12-01T12:00:00+00:00",
                    "data": {
                        "entity_id": "light.sala",
                        "old_state": {
                            "entity_id": "light.sala",
                            "state": "off",
                            "attributes": {"friendly_name": "Sala", "secret_token": "must-not-leak"},
                        },
                        "new_state": {
                            "entity_id": "light.sala",
                            "state": "on",
                            "attributes": {"friendly_name": "Sala", "secret_token": "must-not-leak"},
                        },
                    },
                },
            }))

        async with websockets.serve(handler, "127.0.0.1", 0) as server:
            port = server.sockets[0].getsockname()[1]
            client = HomeAssistantWebSocketClient(f"http://127.0.0.1:{port}", "test-token")
            stream = client.subscribe_state_changes()
            event = await anext(stream)
            await stream.aclose()
            assert event["entity_id"] == "light.sala"
            assert event["old_state"]["state"] == "off"
            assert event["new_state"]["state"] == "on"
            assert "secret_token" not in event["new_state"]["attributes"]

    asyncio.run(scenario())
