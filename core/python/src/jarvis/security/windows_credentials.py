"""Windows Credential Manager adapter for per-user JARVIS secrets."""
from __future__ import annotations

import os
from typing import Final

SERVICE_NAME: Final = "JARVIS/AI"
_ALLOWED_PROVIDERS: Final = frozenset({"openai", "gemini", "groq", "openrouter"})


class CredentialStoreError(RuntimeError):
    """Raised when Windows Credential Manager cannot store or retrieve a secret."""


class WindowsCredentialStore:
    """Stores API keys in the current Windows user's Credential Manager."""

    def __init__(self) -> None:
        if os.name != "nt":
            raise CredentialStoreError("Windows Credential Manager is available only on Windows.")
        try:
            import win32cred
        except ImportError as exc:
            raise CredentialStoreError("pywin32 is required for Windows Credential Manager.") from exc
        self._win32cred = win32cred

    @staticmethod
    def _target(provider: str) -> str:
        normalized = provider.strip().casefold()
        if normalized not in _ALLOWED_PROVIDERS:
            raise ValueError("Unsupported AI provider.")
        return f"{SERVICE_NAME}/{normalized.upper()}_API_KEY"

    def set(self, provider: str, secret: str) -> None:
        value = secret.strip()
        if not value or "\x00" in value:
            raise ValueError("API key must be a non-empty string without NUL characters.")
        if len(value.encode("utf-16-le")) > 5120:
            raise ValueError("API key exceeds the Windows Credential Manager size limit.")
        credential = {
            "Type": self._win32cred.CRED_TYPE_GENERIC,
            "TargetName": self._target(provider),
            "UserName": "JARVIS",
            "CredentialBlob": value,
            "Persist": self._win32cred.CRED_PERSIST_LOCAL_MACHINE,
            "Comment": "JARVIS AI provider credential; protected by Windows user profile.",
            "Attributes": [],
        }
        try:
            self._win32cred.CredWrite(credential, 0)
        except Exception as exc:
            raise CredentialStoreError(f"Could not store credential for {provider}.") from exc

    def get(self, provider: str) -> str | None:
        try:
            credential = self._win32cred.CredRead(
                self._target(provider), self._win32cred.CRED_TYPE_GENERIC, 0
            )
        except Exception as exc:
            if getattr(exc, "winerror", None) == 1168 or (exc.args and exc.args[0] == 1168):
                return None
            raise CredentialStoreError(f"Could not read credential for {provider}.") from exc
        blob = credential.get("CredentialBlob", "")
        if isinstance(blob, bytes):
            try:
                # Windows Credential Manager stores this pywin32 string blob as UTF-16LE.
                blob = blob.decode("utf-16-le")
            except UnicodeDecodeError:
                try:
                    blob = blob.decode("utf-8")
                except UnicodeDecodeError as exc:
                    raise CredentialStoreError(f"Credential for {provider} is unreadable.") from exc
        if isinstance(blob, str):
            blob = blob.rstrip("\x00").strip()
        if not isinstance(blob, str):
            raise CredentialStoreError(f"Credential for {provider} is unreadable.")
        return blob or None

    def has(self, provider: str) -> bool:
        return self.get(provider) is not None

    def delete(self, provider: str) -> None:
        try:
            self._win32cred.CredDelete(self._target(provider), self._win32cred.CRED_TYPE_GENERIC, 0)
        except Exception as exc:
            if getattr(exc, "winerror", None) == 1168 or (exc.args and exc.args[0] == 1168):
                return
            raise CredentialStoreError(f"Could not delete credential for {provider}.") from exc
    @staticmethod
    def _home_assistant_target() -> str:
        return "JARVIS/HOME_ASSISTANT/LONG_LIVED_ACCESS_TOKEN"

    def set_home_assistant_token(self, secret: str) -> None:
        """Armazena o token do Home Assistant no Gerenciador de Credenciais."""
        value = secret.strip()
        if not value or "\x00" in value:
            raise ValueError("Home Assistant token must be a non-empty string.")
        if len(value.encode("utf-16-le")) > 5120:
            raise ValueError("Home Assistant token exceeds the Windows Credential Manager limit.")
        credential = {
            "Type": self._win32cred.CRED_TYPE_GENERIC,
            "TargetName": self._home_assistant_target(),
            "UserName": "JARVIS",
            "CredentialBlob": value,
            "Persist": self._win32cred.CRED_PERSIST_LOCAL_MACHINE,
            "Comment": "JARVIS Home Assistant API token; protected by Windows user profile.",
            "Attributes": [],
        }
        try:
            self._win32cred.CredWrite(credential, 0)
        except Exception as exc:
            raise CredentialStoreError("Could not store Home Assistant credential.") from exc

    def get_home_assistant_token(self) -> str | None:
        """Lê o token do Home Assistant sem expô-lo em logs ou arquivos de configuração."""
        try:
            credential = self._win32cred.CredRead(
                self._home_assistant_target(), self._win32cred.CRED_TYPE_GENERIC, 0
            )
        except Exception as exc:
            if getattr(exc, "winerror", None) == 1168 or (exc.args and exc.args[0] == 1168):
                return None
            raise CredentialStoreError("Could not read Home Assistant credential.") from exc
        blob = credential.get("CredentialBlob", "")
        if isinstance(blob, bytes):
            try:
                blob = blob.decode("utf-16-le")
            except UnicodeDecodeError as exc:
                raise CredentialStoreError("Home Assistant credential is unreadable.") from exc
        if not isinstance(blob, str):
            raise CredentialStoreError("Home Assistant credential is unreadable.")
        return blob.rstrip("\x00").strip() or None

    def delete_home_assistant_token(self) -> None:
        """Remove o token do Home Assistant do Gerenciador de Credenciais."""
        try:
            self._win32cred.CredDelete(
                self._home_assistant_target(), self._win32cred.CRED_TYPE_GENERIC, 0
            )
        except Exception as exc:
            if getattr(exc, "winerror", None) == 1168 or (exc.args and exc.args[0] == 1168):
                return
            raise CredentialStoreError("Could not delete Home Assistant credential.")
