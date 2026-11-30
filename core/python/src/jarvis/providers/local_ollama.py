"""Local Ollama chat adapter; no data leaves the machine through this provider."""
from __future__ import annotations

import json
import time
import urllib.error
import urllib.request

from jarvis.providers.contracts import CompletionRequest, CompletionResult
from jarvis.providers.gateway import ProviderError


class OllamaProvider:
    name = "local"

    def __init__(self, base_url: str, model: str, timeout_seconds: float = 2.0) -> None:
        self._base_url = base_url.rstrip("/")
        self._model = model.strip()
        self._timeout = max(0.5, timeout_seconds)

    def is_available(self) -> bool:
        if not self._model:
            return False
        request = urllib.request.Request(f"{self._base_url}/api/tags", method="GET")
        try:
            with urllib.request.urlopen(request, timeout=self._timeout) as response:
                payload = json.loads(response.read(262_145).decode("utf-8"))
            models = payload.get("models", []) if isinstance(payload, dict) else []
            return any(
                isinstance(item, dict)
                and str(item.get("name", "")) == self._model
                for item in models
            )
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError, OSError):
            return False

    def generate(self, request: CompletionRequest) -> CompletionResult:
        payload = {
            "model": self._model,
            "messages": [{"role": item.role, "content": item.content} for item in request.messages],
            "stream": False,
            "think": False,
            "options": {
                "temperature": request.temperature,
                "num_predict": request.max_tokens,
                "num_ctx": 2048,
            },
        }
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        http_request = urllib.request.Request(
            f"{self._base_url}/api/chat", data=body,
            headers={"Content-Type": "application/json"}, method="POST"
        )
        started = time.monotonic()
        try:
            with urllib.request.urlopen(http_request, timeout=120.0) as response:
                raw = response.read(1_048_577)
            if len(raw) > 1_048_576:
                raise ProviderError(self.name, "Local response exceeded 1 MiB.", retryable=False)
            data = json.loads(raw.decode("utf-8"))
            message = data.get("message", {}) if isinstance(data, dict) else {}
            content = message.get("content") if isinstance(message, dict) else None
            if not isinstance(content, str) or not content.strip():
                raise ProviderError(self.name, "Local model returned an empty response.")
            return CompletionResult(self.name, self._model, content.strip(), int((time.monotonic() - started) * 1000))
        except urllib.error.HTTPError as exc:
            raise ProviderError(self.name, f"Local runtime HTTP {exc.code}.") from exc
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError, OSError) as exc:
            raise ProviderError(self.name, f"Local runtime failed ({type(exc).__name__}).") from exc
