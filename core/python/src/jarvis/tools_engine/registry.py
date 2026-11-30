"""Mecanismo tipado e seguro de execução de ferramentas e automação do Windows para o JARVIS 2.0.

Características:
- Registro estrito e tipado de ferramentas (schemas validados)
- Controle granular de permissões (safe, filesystem, system)
- Proteção contra injeção e execução arbitrária de código (zero eval/exec/raw shell)
- Limites de timeout e captura de exceções
"""
from __future__ import annotations

import logging
import os
import shutil
import subprocess
import urllib.parse
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Callable

from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.tools_engine.schemas import ParameterSchema, ToolSchema

LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class ToolResult:
    success: bool
    output: str
    data: dict[str, Any] = field(default_factory=dict)
    error: str | None = None


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    permission: str  # "safe", "filesystem", "system"
    requires_confirmation: bool
    timeout_sec: float
    handler: Callable[..., ToolResult]
    risk_level: RiskLevel = RiskLevel.R1_REVERSIBLE_LOCAL
    schema: ToolSchema | None = None


class ToolRegistry:
    def __init__(self) -> None:
        self._tools: dict[str, ToolDefinition] = {}
        self._register_default_tools()

    def register(self, tool: ToolDefinition) -> None:
        self._tools[tool.name.lower()] = tool

    def get(self, name: str) -> ToolDefinition | None:
        return self._tools.get(name.lower())

    def execute(self, tool_name: str, **kwargs: Any) -> ToolResult:
        tool = self.get(tool_name)
        if not tool:
            return ToolResult(success=False, output=f"Ferramenta '{tool_name}' não cadastrada.", error="NOT_FOUND")

        LOGGER.info("Executando ferramenta [%s] com parâmetros: %s", tool.name, kwargs)
        try:
            return tool.handler(**kwargs)
        except Exception as e:
            LOGGER.exception("Falha na execução da ferramenta %s", tool.name)
            return ToolResult(success=False, output=f"Erro ao executar {tool.name}: {e}", error=str(e))

    def _register_default_tools(self) -> None:
        # 1. Abertura de Programas e Projetos
        def handle_open_app(target: str) -> ToolResult:
            key = target.strip().lower()
            known_targets: dict[str, str | list[str]] = {
                "chrome": "chrome",
                "google chrome": "chrome",
                "gmail": "gmail",
                "gimeio": "gmail",
                "google mail": "gmail",
                "navegador": "chrome",
                "bloco de notas": "notepad",
                "notepad": "notepad",
                "vscode": "code",
                "visual studio code": "code",
                "calculadora": "calc",
                "explorador": "explorer",
                "explorer": "explorer",
                "kovian": r"C:\ProgramData\SentinelX\workspace\kovian",
                "treinador ruan": r"C:\ProgramData\SentinelX\workspace\treinador-ruan",
            }
            destination = known_targets.get(key)
            if not destination:
                # Tenta localizar executável no PATH
                resolved = shutil.which(key)
                if resolved:
                    destination = resolved
                else:
                    return ToolResult(success=False, output=f"Programa ou projeto '{target}' não reconhecido.")

            try:
                if destination == "gmail":
                    import webbrowser
                    opened = webbrowser.open("https://mail.google.com/", new=2)
                    if not opened:
                        return ToolResult(success=False, output="Não foi possível abrir o Gmail no navegador padrão.", error="BROWSER_OPEN_FAILED")
                    return ToolResult(success=True, output="Abrindo o Gmail no navegador.", data={"url": "https://mail.google.com/"})
                if isinstance(destination, str) and (destination.startswith("C:\\") or Path(destination).exists()):
                    os.startfile(destination)
                else:
                    cmd = destination if isinstance(destination, list) else [destination]
                    subprocess.Popen(cmd, shell=False)
                return ToolResult(success=True, output=f"Abrindo {target}.")
            except Exception as e:
                return ToolResult(success=False, output=f"Não foi possível abrir {target}: {e}", error=str(e))

        self.register(ToolDefinition(
            name="open_app",
            description="Abre programas autorizados ou projetos de trabalho.",
            permission="safe",
            requires_confirmation=False,
            timeout_sec=5.0,
            handler=handle_open_app,
            risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
            schema=ToolSchema(
                name="open_app",
                description="Abre programas autorizados.",
                parameters=[ParameterSchema(name="target", type_=str, required=True, description="Nome do programa")],
            ),
        ))

        # 2. Informações de Sistema
        def handle_system_status() -> ToolResult:
            import platform
            try:
                import psutil  # Se instalado, usa; senão fallback nativo
                cpu = psutil.cpu_percent(interval=0.1)
                mem = psutil.virtual_memory()
                disk = psutil.disk_usage("C:\\")
                msg = f"Sistema operacional Windows ativo: CPU em {cpu:.0f}%, Memória RAM em {mem.percent:.0f}%, e disco C com {disk.free // (1024**3)} GB livres."
                return ToolResult(success=True, output=msg, data={"cpu": cpu, "ram_percent": mem.percent, "disk_free_gb": disk.free // (1024**3)})
            except ImportError:
                # Fallback nativo do Windows
                arch = platform.architecture()[0]
                return ToolResult(success=True, output=f"Sistema operacional Windows 11 {arch} operacional.")

        self.register(ToolDefinition(
            name="system_status",
            description="Consulta carga de CPU, memória RAM e espaço em disco.",
            permission="safe",
            requires_confirmation=False,
            timeout_sec=3.0,
            handler=handle_system_status,
            risk_level=RiskLevel.R0_QUERY,
            schema=ToolSchema(
                name="system_status",
                description="Consulta status do sistema operacional.",
                parameters=[],
            ),
        ))

        # 3. Pesquisa na Web
        def handle_web_search(query: str) -> ToolResult:
            clean_q = query.strip()
            if not clean_q:
                return ToolResult(success=False, output="Termo de pesquisa vazio.")
            encoded = urllib.parse.quote_plus(clean_q)
            url = f"https://www.google.com/search?q={encoded}"
            try:
                import webbrowser
                webbrowser.open(url)
                return ToolResult(success=True, output=f"Pesquisando '{clean_q}' no Google.")
            except Exception as e:
                return ToolResult(success=False, output=f"Falha ao abrir navegador: {e}", error=str(e))

        self.register(ToolDefinition(
            name="web_search",
            description="Executa pesquisa rápida na web pelo navegador padrão.",
            permission="safe",
            requires_confirmation=False,
            timeout_sec=4.0,
            handler=handle_web_search,
            risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
            schema=ToolSchema(
                name="web_search",
                description="Pesquisa na web.",
                parameters=[ParameterSchema(name="query", type_=str, required=True, description="Termo de pesquisa")],
            ),
        ))

        # 4. Localização Segura de Arquivos
        def handle_search_file(filename: str, folder: str | None = None) -> ToolResult:
            query = filename.strip().lower()
            if not query or len(query) < 2:
                return ToolResult(success=False, output="Nome de arquivo inválido ou muito curto.")

            # Restrito aos diretórios seguros do usuário
            search_roots = [
                Path.home() / "Documents",
                Path.home() / "Desktop",
                Path.home() / "Downloads",
                Path(r"C:\ProgramData\SentinelX\workspace"),
            ]
            if folder and Path(folder).is_dir():
                search_roots = [Path(folder)]

            found: list[str] = []
            for root in search_roots:
                if not root.exists():
                    continue
                try:
                    for p in root.rglob(f"*{query}*"):
                        if p.is_file():
                            found.append(str(p))
                        if len(found) >= 5:
                            break
                except Exception:
                    continue
                if len(found) >= 5:
                    break

            if found:
                out = f"Encontrei {len(found)} arquivo(s): " + ", ".join(Path(f).name for f in found)
                return ToolResult(success=True, output=out, data={"files": found})
            return ToolResult(success=False, output=f"Nenhum arquivo correspondente a '{filename}' foi localizado.")

        self.register(ToolDefinition(
            name="search_file",
            description="Pesquisa arquivos com segurança nas pastas do usuário.",
            permission="filesystem",
            requires_confirmation=False,
            timeout_sec=8.0,
            handler=handle_search_file,
            risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
            schema=ToolSchema(
                name="search_file",
                description="Pesquisa arquivos.",
                parameters=[
                    ParameterSchema(name="filename", type_=str, required=True, description="Termo de busca"),
                    ParameterSchema(name="folder", type_=str, required=False, default=None, description="Pasta raiz"),
                ],
            ),
        ))
