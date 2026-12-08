"""Authenticated Home Assistant WebSocket discovery and state event transport.

Read-only by design: this adapter exposes discovery and state subscriptions,
never arbitrary service execution.
"""
from __future__ import annotations

import asyncio
import json
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator
from urllib.parse import urlsplit, urlunsplit

from jarvis.home_assistant import ALLOWED_ENTITY_DOMAINS, HomeAssistantClient, HomeAssistantError


class HomeAssistantWebSocketClient:
    def __init__(self, base_url: str, token: str | None, timeout_seconds: float = 5.0) -> None:
        parsed = urlsplit(str(base_url).strip())
        if parsed.scheme not in {"http", "https", "ws", "wss"} or not parsed.netloc:
            raise ValueError("URL inválida para Home Assistant WebSocket.")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("URL WebSocket não pode conter credenciais, query ou fragmento.")
        scheme = {"http": "ws", "https": "wss"}.get(parsed.scheme, parsed.scheme)
        base_path = parsed.path.rstrip("/")
        self._url = urlunsplit((scheme, parsed.netloc, base_path + "/api/websocket", "", ""))
        self._token = str(token or "").strip()
        self._timeout = max(1.0, min(float(timeout_seconds), 15.0))

    @property
    def is_configured(self) -> bool:
        return bool(self._token)

    @asynccontextmanager
    async def _authenticated_connection(self) -> AsyncIterator[Any]:
        if not self._token:
            raise HomeAssistantError("CREDENTIAL_MISSING")
        try:
            import websockets

            async with websockets.connect(
                self._url,
                open_timeout=self._timeout,
                close_timeout=2,
                ping_interval=20,
                max_size=1_000_000,
            ) as websocket:
                greeting = json.loads(await asyncio.wait_for(websocket.recv(), self._timeout))
                if greeting.get("type") != "auth_required":
                    raise HomeAssistantError("INVALID_WEBSOCKET_HANDSHAKE")

                await websocket.send(json.dumps({"type": "auth", "access_token": self._token}))
                auth = json.loads(await asyncio.wait_for(websocket.recv(), self._timeout))
                if auth.get("type") == "auth_invalid":
                    raise HomeAssistantError("AUTHENTICATION_FAILED")
                if auth.get("type") != "auth_ok":
                    raise HomeAssistantError("INVALID_AUTH_RESPONSE")

                yield websocket
        except HomeAssistantError:
            raise
        except asyncio.TimeoutError:
            raise HomeAssistantError("WEBSOCKET_TIMEOUT") from None
        except Exception:
            # Avoid forwarding exception text because websocket errors may contain
            # connection details and should never be allowed to leak credentials.
            raise HomeAssistantError("WEBSOCKET_CONNECTION_FAILED") from None

    async def _request(self, websocket: Any, request_id: int, command: str, **params: Any) -> Any:
        payload = {"id": request_id, "type": command, **params}
        await websocket.send(json.dumps(payload))
        deadline = asyncio.get_running_loop().time() + self._timeout
        while True:
            remaining = deadline - asyncio.get_running_loop().time()
            if remaining <= 0:
                raise HomeAssistantError("WEBSOCKET_TIMEOUT")
            try:
                response = json.loads(await asyncio.wait_for(websocket.recv(), remaining))
            except asyncio.TimeoutError:
                raise HomeAssistantError("WEBSOCKET_TIMEOUT") from None
            if response.get("id") != request_id:
                continue
            if response.get("type") != "result" or response.get("success") is not True:
                raise HomeAssistantError("WEBSOCKET_COMMAND_FAILED")
            return response.get("result")

    @staticmethod
    def _safe_state(state: Any) -> dict[str, Any] | None:
        if not isinstance(state, dict):
            return None
        entity_id = state.get("entity_id")
        if not isinstance(entity_id, str) or "." not in entity_id:
            return None
        domain = entity_id.split(".", 1)[0]
        if domain not in ALLOWED_ENTITY_DOMAINS:
            return None
        return HomeAssistantClient._safe_entity(state)

    async def discover(self) -> dict[str, Any]:
        """Discover entities and available service names without invoking services."""
        async with self._authenticated_connection() as websocket:
            states = await self._request(websocket, 1, "get_states")
            services = await self._request(websocket, 2, "get_services")

        if not isinstance(states, list) or not isinstance(services, dict):
            raise HomeAssistantError("INVALID_DISCOVERY_RESPONSE")

        entities = [
            safe for item in states
            if (safe := self._safe_state(item)) is not None
        ]
        safe_services: dict[str, list[str]] = {}
        for domain, domain_services in services.items():
            if domain not in ALLOWED_ENTITY_DOMAINS or not isinstance(domain_services, dict):
                continue
            safe_services[domain] = sorted(
                name for name in domain_services
                if isinstance(name, str) and name.replace("_", "").isalnum()
            )

        return {
            "entities": entities,
            "services": safe_services,
            "entity_count": len(entities),
            "domain_count": len({item["domain"] for item in entities}),
        }

    async def subscribe_state_changes(self) -> AsyncIterator[dict[str, Any]]:
        """Yield sanitized state_changed events; callers own cancellation/lifecycle."""
        async with self._authenticated_connection() as websocket:
            await websocket.send(json.dumps({
                "id": 1,
                "type": "subscribe_events",
                "event_type": "state_changed",
            }))
            try:
                acknowledgement = json.loads(
                    await asyncio.wait_for(websocket.recv(), self._timeout)
                )
            except asyncio.TimeoutError:
                raise HomeAssistantError("WEBSOCKET_TIMEOUT") from None
            if (
                acknowledgement.get("type") != "result"
                or acknowledgement.get("success") is not True
            ):
                raise HomeAssistantError("EVENT_SUBSCRIPTION_FAILED")

            async for raw in websocket:
                try:
                    message = json.loads(raw)
                except (TypeError, json.JSONDecodeError):
                    continue
                if message.get("type") != "event":
                    continue
                event = message.get("event")
                if not isinstance(event, dict) or event.get("event_type") != "state_changed":
                    continue
                data = event.get("data")
                if not isinstance(data, dict):
                    continue
                entity_id = data.get("entity_id")
                old_state = self._safe_state(data.get("old_state"))
                new_state = self._safe_state(data.get("new_state"))
                if not isinstance(entity_id, str) or (old_state is None and new_state is None):
                    continue
                yield {
                    "event_type": "state_changed",
                    "entity_id": entity_id,
                    "old_state": old_state,
                    "new_state": new_state,
                    "time_fired": event.get("time_fired"),
                }
