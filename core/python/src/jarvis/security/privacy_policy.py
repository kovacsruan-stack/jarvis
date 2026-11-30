"""Política Central de Privacidade e Compartilhamento de Dados (PrivacyPolicy) do JARVIS 2.0.

Governa o compartilhamento de informações entre workspaces e provedores de IA (Local vs Nuvem).
Garante que dados confidenciais de clientes, empresas e finanças nunca sejam enviados
para provedores em nuvem sem autorização expressa.
"""
from __future__ import annotations

import enum
import logging
from dataclasses import dataclass
from typing import Any

from jarvis.memory.database import MemoryManager, VALID_WORKSPACES

LOGGER = logging.getLogger(__name__)


class DataClassification(enum.Enum):
    PUBLIC = "PUBLIC"
    INTERNAL = "INTERNAL"
    CONFIDENTIAL = "CONFIDENTIAL"
    RESTRICTED = "RESTRICTED"


@dataclass(frozen=True)
class WorkspacePrivacyRule:
    workspace: str
    allow_cloud: bool
    default_classification: DataClassification


class PrivacyPolicy:
    """Política de compartilhamento de dados e governança de IA."""

    DEFAULT_RULES: dict[str, WorkspacePrivacyRule] = {
        "personal": WorkspacePrivacyRule(
            workspace="personal",
            allow_cloud=True,
            default_classification=DataClassification.INTERNAL,
        ),
        "ads": WorkspacePrivacyRule(
            workspace="ads",
            allow_cloud=True,
            default_classification=DataClassification.INTERNAL,
        ),
        "development": WorkspacePrivacyRule(
            workspace="development",
            allow_cloud=True,
            default_classification=DataClassification.CONFIDENTIAL,
        ),
        # Workspaces de negócio possuem sigilo estrito: processamento local obrigatório
        "treinador_ruan": WorkspacePrivacyRule(
            workspace="treinador_ruan",
            allow_cloud=False,
            default_classification=DataClassification.CONFIDENTIAL,
        ),
        "studio_rk": WorkspacePrivacyRule(
            workspace="studio_rk",
            allow_cloud=False,
            default_classification=DataClassification.CONFIDENTIAL,
        ),
    }

    def __init__(self, rules: dict[str, WorkspacePrivacyRule] | None = None) -> None:
        self._rules = rules or dict(self.DEFAULT_RULES)

    def can_route_to_cloud(self, workspace: str, text: str = "") -> bool:
        """Authorize cloud routing only when the effective workspace rule permits it."""
        clean_ws = workspace.strip().lower()
        rule = self.get_rule(clean_ws)
        if not rule.allow_cloud:
            LOGGER.info("Cloud routing blocked by privacy policy for workspace: %s", clean_ws)
            return False
        if text and MemoryManager.contains_sensitive_data(text):
            LOGGER.warning("Sensitive data detected; cloud routing blocked.")
            return False
        return True

    @classmethod
    def is_cloud_allowed(cls, workspace: str, text: str = "") -> bool:
        """Backward-compatible class-level check using the default policy rules."""
        return cls().can_route_to_cloud(workspace, text)

    def get_rule(self, workspace: str) -> WorkspacePrivacyRule:
        clean_ws = workspace.strip().lower()
        return self._rules.get(
            clean_ws,
            WorkspacePrivacyRule(
                workspace=clean_ws,
                allow_cloud=False,
                default_classification=DataClassification.RESTRICTED,
            ),
        )
