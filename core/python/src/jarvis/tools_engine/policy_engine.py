"""Motor de Políticas de Execução e Segurança (PolicyEngine) do JARVIS 2.0.

Implementa a classificação oficial de risco:
- R0: Consulta (Hora, data, status CPU/RAM, listar tarefas) -> Permitida
- R1: Ação local reversível (Abrir app permitido, pesquisar em pastas aprovadas) -> Permitida dentro de escopo
- R2: Alteração recuperável (Criar/renomear arquivo, editar tarefa) -> Confirmação configurável
- R3: Envio externo ou operação sensível (WhatsApp, e-mail, pagamento) -> Confirmação explícita obrigatória
- R4: Destrutiva ou administrativa crítica (Excluir em massa, apagar backups, alterar UAC/NTFS) -> Bloqueada por padrão
"""
from __future__ import annotations

import enum
import logging
import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

LOGGER = logging.getLogger(__name__)


class RiskLevel(enum.Enum):
    R0_QUERY = "R0"
    R1_REVERSIBLE_LOCAL = "R1"
    R2_RECOVERABLE_CHANGE = "R2"
    R3_EXTERNAL_SENSITIVE = "R3"
    R4_DESTRUCTIVE_CRITICAL = "R4"


class PolicyDecision(enum.Enum):
    ALLOW = "ALLOW"
    REQUIRE_CONFIRMATION = "REQUIRE_CONFIRMATION"
    DENY = "DENY"


@dataclass(frozen=True)
class PolicyEvaluation:
    decision: PolicyDecision
    risk_level: RiskLevel
    reason: str


class PolicyEngine:
    ALLOWED_APPS = frozenset({
        "chrome", "google chrome", "navegador", "gmail", "gimeio", "google mail",
        "notepad", "bloco de notas",
        "code", "vscode", "visual studio code",
        "calc", "calculadora",
        "explorer", "explorador", "explorador de arquivos",
        "kovian",
        "treinador ruan",
    })

    def __init__(self, allowed_directories: list[Path] | None = None, r2_requires_confirmation: bool = False) -> None:
        self.r2_requires_confirmation = r2_requires_confirmation
        self.allowed_directories = allowed_directories or [
            Path.home() / "Documents",
            Path.home() / "Desktop",
            Path.home() / "Downloads",
            Path(r"C:\ProgramData\SentinelX\workspace"),
        ]

    def is_path_confined(self, target_path: str | Path) -> bool:
        """Confine paths to approved roots while protecting Windows system locations."""
        try:
            resolved = Path(target_path).resolve()
            win_dir = Path(os.environ.get("WINDIR", r"C:\Windows")).resolve()
            prog_files = Path(os.environ.get("ProgramFiles", r"C:\Program Files")).resolve()
            windows_temp = (win_dir / "Temp").resolve()

            if prog_files in resolved.parents or resolved == prog_files:
                return False

            is_inside_windows = win_dir in resolved.parents or resolved == win_dir
            if is_inside_windows:
                # Permit only a dedicated child sandbox explicitly supplied by the caller.
                for root in self.allowed_directories:
                    resolved_root = root.resolve()
                    root_is_scoped_temp = windows_temp in resolved_root.parents and resolved_root != windows_temp
                    if root_is_scoped_temp and (resolved_root == resolved or resolved_root in resolved.parents):
                        return True
                return False

            for root in self.allowed_directories:
                resolved_root = root.resolve()
                if resolved_root in resolved.parents or resolved == resolved_root:
                    return True
            return False
        except (OSError, RuntimeError, ValueError, TypeError):
            return False

    def is_app_allowed(self, app_name: str) -> bool:
        """Verifica se a aplicação está na allowlist estrita."""
        clean = app_name.strip().lower()
        return clean in self.ALLOWED_APPS

    def evaluate(self, tool_name: str, risk_level: RiskLevel, args: dict[str, Any]) -> PolicyEvaluation:
        """Avalia a política de segurança antes da execução de qualquer ferramenta."""
        tool_clean = tool_name.strip().lower()

        # R4: Operações destrutivas ou administrativas críticas são BLOQUEADAS POR PADRÃO
        if risk_level == RiskLevel.R4_DESTRUCTIVE_CRITICAL:
            return PolicyEvaluation(
                decision=PolicyDecision.DENY,
                risk_level=risk_level,
                reason="Operações de risco R4 (destrutivas ou administrativas críticas) são bloqueadas por padrão.",
            )

        # R3: Envio externo ou operação sensível requer SEMPRE confirmação explícita
        if risk_level == RiskLevel.R3_EXTERNAL_SENSITIVE:
            return PolicyEvaluation(
                decision=PolicyDecision.REQUIRE_CONFIRMATION,
                risk_level=risk_level,
                reason="Operações R3 envolvem redes externas ou dados sensíveis e exigem confirmação explícita.",
            )

        # Verificação específica de ferramenta de abertura de programas
        if tool_clean == "open_app":
            target = str(args.get("target", "")).strip().lower()
            if not self.is_app_allowed(target):
                return PolicyEvaluation(
                    decision=PolicyDecision.DENY,
                    risk_level=risk_level,
                    reason=f"A aplicação '{target}' não está presente na lista de aplicações autorizadas.",
                )
            return PolicyEvaluation(
                decision=PolicyDecision.ALLOW,
                risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
                reason="Aplicação presente na allowlist de programas autorizados.",
            )

        # Verificação de ferramentas que manipulam arquivos
        if "path" in args or "directory" in args or "folder" in args:
            target_p = args.get("path") or args.get("directory") or args.get("folder")
            if target_p and not self.is_path_confined(target_p):
                return PolicyEvaluation(
                    decision=PolicyDecision.DENY,
                    risk_level=risk_level,
                    reason=f"Acesso negado: o caminho '{target_p}' está fora das pastas autorizadas (sandbox).",
                )

        # R2: Alteração recuperável
        if risk_level == RiskLevel.R2_RECOVERABLE_CHANGE:
            if self.r2_requires_confirmation:
                return PolicyEvaluation(
                    decision=PolicyDecision.REQUIRE_CONFIRMATION,
                    risk_level=risk_level,
                    reason="Operação de escrita R2 configurada para requerer confirmação.",
                )
            return PolicyEvaluation(
                decision=PolicyDecision.ALLOW,
                risk_level=risk_level,
                reason="Operação R2 autorizada dentro do escopo seguro.",
            )

        # R0 e R1: Permitidas
        return PolicyEvaluation(
            decision=PolicyDecision.ALLOW,
            risk_level=risk_level,
            reason="Operação de baixo risco autorizada pela política local.",
        )
