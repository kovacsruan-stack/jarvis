"""Integração local segura com a API REST do Home Assistant."""
from __future__ import annotations
import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import quote, urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener

LOGGER = logging.getLogger(__name__)
MAX_RESPONSE_BYTES = 1_000_000
ALLOWED_ENTITY_DOMAINS = frozenset({
    "light", "switch", "sensor", "binary_sensor", "climate", "fan",
    "cover", "lock", "alarm_control_panel", "media_player", "camera",
    "scene", "automation", "vacuum", "button", "number", "select",
    "water_heater", "humidifier", "remote", "update", "device_tracker",
    "person", "weather", "sun", "zone",
})


class _RejectRedirects(HTTPRedirectHandler):
    def redirect_request(self, *_args: Any, **_kwargs: Any):
        return None


class HomeAssistantError(RuntimeError):
    """Falha controlada de comunicação ou execução com o Home Assistant."""

@dataclass(frozen=True, slots=True)
class HomeAssistantResult:
    success: bool
    message: str
    entity_ids: tuple[str, ...] = ()
    entity_names: tuple[str, ...] = ()
    error_code: str | None = None

class HomeAssistantClient:
    """Cliente REST mínimo; nunca considera sucesso sem confirmar o estado final."""
    def __init__(self, base_url: str, token: str | None, timeout_seconds: float = 5.0) -> None:
        parsed = urlsplit(base_url.strip())
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ValueError("A URL do Home Assistant deve usar HTTP(S) e conter um host.")
        if parsed.username or parsed.password or parsed.query or parsed.fragment:
            raise ValueError("A URL do Home Assistant não pode conter credenciais ou parâmetros.")
        self._base_url = base_url.rstrip("/")
        self._token = (token or "").strip()
        self._timeout = max(1.0, min(float(timeout_seconds), 15.0))
        self._opener = build_opener(_RejectRedirects())

    @property
    def is_configured(self) -> bool:
        return bool(self._token)

    def _request(self, method: str, path: str, payload: dict[str, Any] | None = None) -> Any:
        if not self._token:
            raise HomeAssistantError("CREDENTIAL_MISSING")
        data = json.dumps(payload, ensure_ascii=False).encode("utf-8") if payload is not None else None
        request = Request(
            f"{self._base_url}{path}", data=data, method=method,
            headers={
                "Authorization": f"Bearer {self._token}",
                "Content-Type": "application/json",
                "Accept": "application/json",
            },
        )
        try:
            with self._opener.open(request, timeout=self._timeout) as response:
                body = response.read(MAX_RESPONSE_BYTES + 1)
                if len(body) > MAX_RESPONSE_BYTES:
                    raise HomeAssistantError("RESPONSE_TOO_LARGE")
                if not body:
                    return None
                return json.loads(body.decode("utf-8"))
        except HTTPError as exc:
            if exc.code == 401:
                raise HomeAssistantError("AUTHENTICATION_FAILED") from None
            if exc.code == 403:
                raise HomeAssistantError("ACCESS_FORBIDDEN") from None
            raise HomeAssistantError(f"HTTP_{exc.code}") from None
        except URLError as exc:
            reason = getattr(exc, "reason", None)
            LOGGER.warning("Home Assistant indisponível: %s", type(reason).__name__ if reason else "rede")
            raise HomeAssistantError("CONNECTION_FAILED") from None
        except (TimeoutError, OSError):
            raise HomeAssistantError("CONNECTION_FAILED") from None
        except (json.JSONDecodeError, UnicodeDecodeError):
            raise HomeAssistantError("INVALID_RESPONSE") from None

    def probe(self) -> dict[str, Any]:
        """Verifica disponibilidade HTTP sem enviar token nem seguir redirects."""
        class RejectRedirects(HTTPRedirectHandler):
            def redirect_request(self, *_args: Any, **_kwargs: Any):
                return None

        request = Request(
            f"{self._base_url}/api/",
            method="GET",
            headers={"Accept": "application/json"},
        )
        opener = build_opener(RejectRedirects)
        try:
            with opener.open(request, timeout=self._timeout) as response:
                body = response.read(16_385)
                return {
                    "reachable": True,
                    "http_status": int(response.status),
                    "reason": "RESPONSE_TOO_LARGE" if len(body) > 16_384 else "RESPONDING",
                }
        except HTTPError as exc:
            if 300 <= exc.code < 400:
                reason = "REDIRECT_BLOCKED"
            elif exc.code in {401, 403}:
                reason = "AUTH_REQUIRED" if exc.code == 401 else "ACCESS_FORBIDDEN"
            else:
                reason = f"HTTP_{exc.code}"
            return {
                "reachable": True,
                "http_status": int(exc.code),
                "reason": reason,
            }
        except (URLError, TimeoutError, OSError):
            return {"reachable": False, "reason": "CONNECTION_FAILED"}

    @staticmethod
    def _safe_entity(item: dict[str, Any]) -> dict[str, Any]:
        entity_id = item.get("entity_id")
        attributes = item.get("attributes")
        if not isinstance(entity_id, str) or "." not in entity_id:
            raise HomeAssistantError("INVALID_ENTITY_RESPONSE")
        attrs = attributes if isinstance(attributes, dict) else {}
        safe_attributes = {
            key: attrs[key]
            for key in (
                "friendly_name", "unit_of_measurement", "device_class",
                "state_class", "icon", "supported_features", "current_position",
                "current_temperature", "temperature", "hvac_mode",
            )
            if key in attrs and isinstance(attrs[key], (str, int, float, bool))
        }
        return {
            "entity_id": entity_id,
            "domain": entity_id.split(".", 1)[0],
            "name": str(attrs.get("friendly_name") or entity_id),
            "state": str(item.get("state", "unknown")),
            "last_changed": item.get("last_changed"),
            "last_updated": item.get("last_updated"),
            "attributes": safe_attributes,
        }

    def get_entities(self, domain: str | None = None, limit: int = 100) -> list[dict[str, Any]]:
        """Lista entidades em modo somente leitura, retornando apenas atributos seguros."""
        if domain is not None:
            domain = domain.strip().lower()
            if domain not in ALLOWED_ENTITY_DOMAINS:
                raise ValueError("Domínio do Home Assistant não permitido.")
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 500:
            raise ValueError("limit deve ficar entre 1 e 500.")

        states = self._request("GET", "/api/states")
        if not isinstance(states, list):
            raise HomeAssistantError("INVALID_STATES_RESPONSE")

        entities: list[dict[str, Any]] = []
        for item in states:
            if not isinstance(item, dict):
                continue
            entity_id = item.get("entity_id")
            if not isinstance(entity_id, str) or "." not in entity_id:
                continue
            item_domain = entity_id.split(".", 1)[0]
            if item_domain not in ALLOWED_ENTITY_DOMAINS:
                continue
            if domain is not None and item_domain != domain:
                continue
            entities.append(self._safe_entity(item))
            if len(entities) >= limit:
                break
        return entities

    def get_entity_state(self, entity_id: str) -> dict[str, Any]:
        """Consulta o estado de uma entidade específica, sem executar serviços."""
        if not isinstance(entity_id, str) or not re.fullmatch(
            r"[a-z_]+\.[a-z0-9_]+", entity_id.strip().lower()
        ):
            raise ValueError("entity_id inválido.")
        clean_entity_id = entity_id.strip().lower()
        domain = clean_entity_id.split(".", 1)[0]
        if domain not in ALLOWED_ENTITY_DOMAINS:
            raise ValueError("Domínio do Home Assistant não permitido.")
        try:
            result = self._request(
                "GET",
                f"/api/states/{quote(clean_entity_id, safe='')}",
            )
        except HomeAssistantError as exc:
            if str(exc) == "HTTP_404":
                raise HomeAssistantError("ENTITY_NOT_FOUND") from None
            raise
        if not isinstance(result, dict):
            raise HomeAssistantError("INVALID_ENTITY_RESPONSE")
        return self._safe_entity(result)

    def get_lights(self) -> list[dict[str, Any]]:
        states = self._request("GET", "/api/states")
        if not isinstance(states, list):
            raise HomeAssistantError("INVALID_STATES_RESPONSE")
        return [
            item for item in states
            if isinstance(item, dict)
            and isinstance(item.get("entity_id"), str)
            and item["entity_id"].startswith("light.")
        ]

    @staticmethod
    def _normalize(value: str) -> str:
        import unicodedata
        normalized = unicodedata.normalize("NFKD", value.casefold())
        return "".join(ch for ch in normalized if not unicodedata.combining(ch))

    @classmethod
    def _select_lights(cls, lights: list[dict[str, Any]], target_query: str | None) -> list[dict[str, Any]]:
        if not target_query:
            return lights
        ignored = {
            "a", "as", "o", "os", "da", "de", "do", "das", "dos", "na", "no",
            "para", "por", "favor", "luz", "luzes", "lampada", "lampadas",
            "iluminacao", "ligar", "liga", "ligue", "ligada", "ligado",
            "desligar", "desliga", "desligue", "acender", "acenda", "apagar", "apague",
        }
        terms = [
            word for word in cls._normalize(target_query).replace("_", " ").split()
            if word not in ignored and len(word) > 1
        ]
        if not terms:
            return lights
        matches = []
        for item in lights:
            attributes = item.get("attributes") or {}
            friendly_name = str(attributes.get("friendly_name", ""))
            searchable = cls._normalize(f"{item.get('entity_id', '')} {friendly_name}").replace("_", " ")
            if all(term in searchable for term in terms):
                matches.append(item)
        return matches

    def control_lights(self, turn_on: bool, target_query: str | None = None) -> HomeAssistantResult:
        try:
            lights = self.get_lights()
            targets = self._select_lights(lights, target_query)
            if not targets:
                return HomeAssistantResult(
                    False,
                    "Não encontrei lâmpadas correspondentes no Home Assistant. Confira o nome do dispositivo.",
                    error_code="LIGHT_NOT_FOUND",
                )
            entity_ids = tuple(str(item["entity_id"]) for item in targets)
            names = tuple(
                str((item.get("attributes") or {}).get("friendly_name") or item["entity_id"])
                for item in targets
            )
            service = "turn_on" if turn_on else "turn_off"
            self._request("POST", f"/api/services/light/{service}", {"entity_id": list(entity_ids)})

            expected_state = "on" if turn_on else "off"
            confirmed: set[str] = set()
            for attempt in range(4):
                for entity_id in entity_ids:
                    if entity_id in confirmed:
                        continue
                    state = self._request("GET", f"/api/states/{quote(entity_id, safe='')}")
                    if isinstance(state, dict) and state.get("state") == expected_state:
                        confirmed.add(entity_id)
                if len(confirmed) == len(entity_ids):
                    break
                if attempt < 3:
                    time.sleep(0.25)

            if len(confirmed) != len(entity_ids):
                pending = [entity_id for entity_id in entity_ids if entity_id not in confirmed]
                action = "ligar" if turn_on else "desligar"
                return HomeAssistantResult(
                    False,
                    f"O Home Assistant recebeu o pedido, mas não confirmou {action} {len(pending)} lâmpada(s).",
                    entity_ids, names, "STATE_NOT_CONFIRMED",
                )
            action = ("ligada" if turn_on else "desligada") if len(names) == 1 else ("ligadas" if turn_on else "desligadas")
            message = f"{names[0]} {action}." if len(names) == 1 else f"{len(names)} lâmpadas {action}."
            return HomeAssistantResult(True, message, entity_ids, names)
        except HomeAssistantError as exc:
            messages = {
                "CREDENTIAL_MISSING": "A integração com o Home Assistant ainda precisa do token de acesso.",
                "AUTHENTICATION_FAILED": "O token do Home Assistant é inválido ou expirou. Atualize a credencial.",
                "ACCESS_FORBIDDEN": "O Home Assistant recusou o acesso. Verifique as permissões do usuário.",
                "CONNECTION_FAILED": "Não consegui acessar o Home Assistant pela rede local.",
                "INVALID_RESPONSE": "O Home Assistant retornou uma resposta inválida.",
                "INVALID_STATES_RESPONSE": "Não consegui consultar os dispositivos no Home Assistant.",
            }
            code = str(exc)
            LOGGER.warning("Falha na integração Home Assistant: %s", code)
            return HomeAssistantResult(
                False,
                messages.get(code, "Ocorreu uma falha ao controlar as lâmpadas no Home Assistant."),
                error_code=code,
            )
    def activate_scene(self, scene_query: str) -> HomeAssistantResult:
        """Executa uma cena Tuya pelo nome ou entity_id no Home Assistant."""
        try:
            states = self._request("GET", "/api/states")
            if not isinstance(states, list):
                raise HomeAssistantError("INVALID_STATES_RESPONSE")
            query = self._normalize(scene_query).replace("_", " ").strip()
            terms = [term for term in query.split() if len(term) > 1]
            matches: list[dict[str, Any]] = []
            for item in states:
                entity_id = item.get("entity_id", "")
                if not isinstance(entity_id, str) or not entity_id.startswith("scene."):
                    continue
                attributes = item.get("attributes") or {}
                friendly_name = str(attributes.get("friendly_name", ""))
                searchable = self._normalize(f"{entity_id} {friendly_name}").replace("_", " ")
                if terms and all(term in searchable for term in terms):
                    matches.append(item)
            if not matches:
                return HomeAssistantResult(
                    False,
                    f"Não encontrei a cena '{scene_query}' no Home Assistant.",
                    error_code="SCENE_NOT_FOUND",
                )
            if len(matches) > 1:
                names = tuple(
                    str((item.get("attributes") or {}).get("friendly_name") or item["entity_id"])
                    for item in matches
                )
                return HomeAssistantResult(
                    False,
                    "Encontrei mais de uma cena correspondente: " + ", ".join(names) + ".",
                    tuple(str(item["entity_id"]) for item in matches),
                    names,
                    "SCENE_AMBIGUOUS",
                )
            scene = matches[0]
            entity_id = str(scene["entity_id"])
            name = str((scene.get("attributes") or {}).get("friendly_name") or entity_id)
            self._request("POST", "/api/services/scene/turn_on", {"entity_id": entity_id})
            return HomeAssistantResult(
                True,
                f"Comando enviado para a cena {name}.",
                (entity_id,),
                (name,),
            )
        except HomeAssistantError as exc:
            messages = {
                "CREDENTIAL_MISSING": "A integração com o Home Assistant ainda precisa do token de acesso.",
                "AUTHENTICATION_FAILED": "O token do Home Assistant é inválido ou expirou.",
                "ACCESS_FORBIDDEN": "O Home Assistant recusou o acesso.",
                "CONNECTION_FAILED": "Não consegui acessar o Home Assistant pela rede local.",
                "INVALID_RESPONSE": "O Home Assistant retornou uma resposta inválida.",
                "INVALID_STATES_RESPONSE": "Não consegui consultar as cenas no Home Assistant.",
            }
            code = str(exc)
            LOGGER.warning("Falha ao executar cena do Home Assistant: %s", code)
            return HomeAssistantResult(
                False,
                messages.get(code, "Ocorreu uma falha ao executar a cena no Home Assistant."),
                error_code=code,
            )
