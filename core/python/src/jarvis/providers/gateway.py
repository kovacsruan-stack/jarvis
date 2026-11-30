"""Local-first provider router with bounded OpenAI-compatible cloud fallback."""
from __future__ import annotations

import json
import logging
import time
import urllib.error
import urllib.request
from dataclasses import dataclass
from typing import Callable

from jarvis.providers.contracts import ChatMessage, CompletionRequest, CompletionResult, ModelProvider
from jarvis.security.windows_credentials import WindowsCredentialStore

LOGGER = logging.getLogger(__name__)


class ProviderError(RuntimeError):
    def __init__(self, provider: str, message: str, *, retryable: bool = True) -> None:
        super().__init__(message)
        self.provider = provider
        self.retryable = retryable


@dataclass(frozen=True, slots=True)
class CloudProviderConfig:
    name: str
    endpoint: str
    model: str
    timeout_seconds: float = 20.0
    enabled: bool = True


class OpenAiCompatibleProvider:
    def __init__(self, config: CloudProviderConfig, credentials: WindowsCredentialStore) -> None:
        self.name = config.name
        self._config = config
        self._credentials = credentials

    def is_available(self) -> bool:
        return self._config.enabled and bool(self._config.model.strip()) and bool(
            self._credentials.get(self.name)
        )

    def _headers(self, api_key: str) -> dict[str, str]:
        headers = {
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
            "User-Agent": "JARVIS-Desktop/0.1",
        }
        if self.name == "openrouter":
            headers["HTTP-Referer"] = "http://localhost"
            headers["X-Title"] = "JARVIS Desktop"
        return headers

    def generate(self, request: CompletionRequest) -> CompletionResult:
        api_key = self._credentials.get(self.name)
        if not api_key:
            raise ProviderError(self.name, "Credential is not configured.", retryable=False)
        payload = {
            "model": self._config.model,
            "messages": [{"role": m.role, "content": m.content} for m in request.messages],
            "max_tokens": max(1, min(request.max_tokens, 2048)),
            "temperature": max(0.0, min(request.temperature, 1.0)),
            "stream": False,
        }
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        req = urllib.request.Request(
            self._config.endpoint,
            data=body,
            headers=self._headers(api_key),
            method="POST",
        )
        started = time.monotonic()
        try:
            with urllib.request.urlopen(req, timeout=self._config.timeout_seconds) as response:
                if response.status < 200 or response.status >= 300:
                    raise ProviderError(self.name, f"HTTP {response.status}.")
                raw = response.read(1_048_577)
                if len(raw) > 1_048_576:
                    raise ProviderError(self.name, "Provider response exceeded 1 MiB.", retryable=False)
            data = json.loads(raw.decode("utf-8"))
            choices = data.get("choices") if isinstance(data, dict) else None
            message = choices[0].get("message") if choices else None
            content = message.get("content") if isinstance(message, dict) else None
            if not isinstance(content, str) or not content.strip():
                provider_error = data.get("error", {}) if isinstance(data, dict) else {}
                detail = provider_error.get("message", "") if isinstance(provider_error, dict) else ""
                finish_reason = choices[0].get("finish_reason") if choices else None
                safe_detail = str(detail).replace(api_key, "[REDACTED]")[:120]
                raise ProviderError(
                    self.name,
                    f"Provider returned an empty response (finish_reason={finish_reason}, detail={safe_detail}).",
                )
            return CompletionResult(
                provider=self.name,
                model=self._config.model,
                text=content.strip(),
                latency_ms=int((time.monotonic() - started) * 1000),
            )
        except urllib.error.HTTPError as exc:
            retryable = exc.code in {408, 425, 429} or exc.code >= 500
            try:
                error_data = json.loads(exc.read(4096).decode("utf-8", errors="replace"))
                nested = error_data.get("error", {}) if isinstance(error_data, dict) else {}
                detail = nested.get("message", "") if isinstance(nested, dict) else ""
                safe_detail = str(detail).replace(api_key, "[REDACTED]")[:140]
            except Exception:
                safe_detail = ""
            raise ProviderError(
                self.name,
                f"HTTP {exc.code}" + (f": {safe_detail}" if safe_detail else "."),
                retryable=retryable,
            ) from exc
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            raise ProviderError(self.name, f"Provider request failed ({type(exc).__name__}).") from exc


class ProviderRouter:
    """Tries local inference first, then cloud providers with circuit isolation."""

    def __init__(
        self,
        providers: tuple[ModelProvider, ...],
        *,
        failure_threshold: int = 3,
        cooldown_seconds: float = 30.0,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._providers = providers
        self._failure_threshold = max(1, failure_threshold)
        self._cooldown_seconds = max(1.0, cooldown_seconds)
        self._clock = clock
        self._failures: dict[str, int] = {}
        self._open_until: dict[str, float] = {}

    def _is_open(self, name: str) -> bool:
        until = self._open_until.get(name, 0.0)
        if until and self._clock() >= until:
            self._open_until.pop(name, None)
            self._failures[name] = 0
            return False
        return bool(until)

    @staticmethod
    def _requires_cloud_first(request: CompletionRequest) -> bool:
        text = " ".join(message.content for message in request.messages if message.role == "user").casefold()
        online_intents = (
            "pesquise", "pesquisa na internet", "pesquise na internet", "notícias", "noticia",
            "hoje", "agora", "atualizado", "atualizada", "cotação", "cotacao",
            "preço atual", "preco atual", "clima", "previsão", "previsao", "resultado de hoje",
        )
        advanced_intents = (
            "arquitetura de software", "análise técnica", "analise tecnica", "debug", "depure",
            "programação", "programacao", "código", "codigo", "compare os provedores",
        )
        return any(term in text for term in (*online_intents, *advanced_intents))

    def generate(self, request: CompletionRequest) -> CompletionResult:
        last_error: ProviderError | None = None
        providers = list(self._providers)
        if not getattr(request, "allow_cloud", True):
            providers = [p for p in providers if p.name == "local"]
            if not providers:
                raise ProviderError("router", "Processamento em nuvem bloqueado por política de privacidade e provedor local indisponível.", retryable=False)
        elif self._requires_cloud_first(request):
            providers.sort(key=lambda provider: provider.name == "local")
        for provider in providers:
            if self._is_open(provider.name):
                continue
            try:
                if not provider.is_available():
                    continue
                result = provider.generate(request)
                self._failures[provider.name] = 0
                self._open_until.pop(provider.name, None)
                LOGGER.info("AI completion provider=%s model=%s latency_ms=%d", result.provider, result.model, result.latency_ms)
                return result
            except ProviderError as exc:
                last_error = exc
                if not exc.retryable:
                    LOGGER.warning("AI provider rejected request provider=%s reason=%s", provider.name, str(exc))
                    continue
                failures = self._failures.get(provider.name, 0) + 1
                self._failures[provider.name] = failures
                if failures >= self._failure_threshold:
                    self._open_until[provider.name] = self._clock() + self._cooldown_seconds
                LOGGER.warning("AI provider failed provider=%s failures=%d reason=%s", provider.name, failures, str(exc))
        if last_error:
            raise ProviderError("router", "No configured AI provider completed the request.") from last_error
        raise ProviderError("router", "No AI provider is currently configured or available.")

    def health(self) -> list[dict[str, str | int | bool]]:
        return [
            {
                "provider": provider.name,
                "available": provider.is_available(),
                "circuit_open": self._is_open(provider.name),
                "failures": self._failures.get(provider.name, 0),
            }
            for provider in self._providers
        ]


def build_cloud_providers(
    config: dict[str, object], credentials: WindowsCredentialStore
) -> tuple[OpenAiCompatibleProvider, ...]:
    entries = config.get("providers", {})
    if not isinstance(entries, dict):
        return ()
    definitions = {
        "gemini": "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        "groq": "https://api.groq.com/openai/v1/chat/completions",
        "openrouter": "https://openrouter.ai/api/v1/chat/completions",
        "openai": "https://api.openai.com/v1/chat/completions",
    }
    configured_order = config.get("provider_order", ["gemini", "groq", "openrouter", "openai"])
    order = [name for name in configured_order if name in definitions] if isinstance(configured_order, list) else list(definitions)
    providers: list[OpenAiCompatibleProvider] = []
    for name in order:
        endpoint = definitions[name]
        item = entries.get(name, {})
        if not isinstance(item, dict):
            continue
        providers.append(
            OpenAiCompatibleProvider(
                CloudProviderConfig(
                    name=name,
                    endpoint=endpoint,
                    model=str(item.get("model") or ""),
                    timeout_seconds=max(3.0, min(float(item.get("timeout_seconds", 20.0)), 60.0)),
                    enabled=bool(item.get("enabled", True)),
                ),
                credentials,
            )
        )
    return tuple(providers)
