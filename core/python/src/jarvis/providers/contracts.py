"""Provider-neutral contracts shared by local and cloud model adapters."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol


@dataclass(frozen=True, slots=True)
class ChatMessage:
    role: str
    content: str


@dataclass(frozen=True, slots=True)
class CompletionRequest:
    messages: tuple[ChatMessage, ...]
    max_tokens: int = 512
    temperature: float = 0.2
    allow_cloud: bool = True


@dataclass(frozen=True, slots=True)
class CompletionResult:
    provider: str
    model: str
    text: str
    latency_ms: int


class ModelProvider(Protocol):
    name: str

    def is_available(self) -> bool: ...

    def generate(self, request: CompletionRequest) -> CompletionResult: ...
