"""Classificador de Intenções do JARVIS 2.0.

Responsabilidades:
- Identificar intenção do usuário em camadas hierárquicas:
  * Camada 1: Regras locais determinísticas (< 30 ms, tipicamente < 1 ms).
  * Camada 2: Modelo local (Ollama) para desambiguação semântica.
  * Camada 3: Provedor avançado (Nuvem) quando necessário e autorizado.
- Retornar objeto tipado imutável IntentClassification com flags e nível de risco.
"""
from __future__ import annotations

import enum
import logging
import re
import time
import unicodedata
from dataclasses import dataclass, field
from typing import Any

from jarvis.tools_engine.policy_engine import RiskLevel

LOGGER = logging.getLogger(__name__)


class IntentType(enum.Enum):
    DETERMINISTIC_COMMAND = "DETERMINISTIC_COMMAND"
    MEMORY_STORE = "MEMORY_STORE"
    MEMORY_QUERY = "MEMORY_QUERY"
    MEMORY_DELETE = "MEMORY_DELETE"
    MEMORY_UPDATE = "MEMORY_UPDATE"
    WORKSPACE_SWITCH = "WORKSPACE_SWITCH"
    SOFTWARE_ENGINEERING = "SOFTWARE_ENGINEERING"
    TASK_SCHEDULING = "TASK_SCHEDULING"
    PLUGIN_MANAGEMENT = "PLUGIN_MANAGEMENT"
    LOCAL_QUERY = "LOCAL_QUERY"
    ADVANCED_REASONING = "ADVANCED_REASONING"
    UNKNOWN = "UNKNOWN"


@dataclass(frozen=True)
class IntentClassification:
    intent: IntentType
    confidence: float
    requires_llm: bool
    requires_memory: bool
    requires_tool: bool
    risk_level: RiskLevel
    metadata: dict[str, Any] = field(default_factory=dict)
    raw_query: str = ""
    latency_ms: float = 0.0


def _normalize_text(text: str) -> str:
    """Remove acentos e converte para minúsculas para correspondência fonética e léxica estável."""
    nfkd = unicodedata.normalize("NFKD", text)
    ascii_text = "".join(c for c in nfkd if not unicodedata.combining(c))
    return ascii_text.strip().lower()


class IntentClassifier:
    """Classificador de intenções local-first com latência garantida < 30ms."""

    # Padrões determinísticos de comandos locais (R0 / R1)
    _RE_TIME = re.compile(r"\b(que horas|hora atual|horas sao|me diz a hora|qual a hora)\b")
    _RE_DATE = re.compile(r"\b(que dia|dia de hoje|qual o dia|data de hoje|data atual)\b")
    _RE_STOP = re.compile(r"\b(pare|parar|cancelar|cancele|silencio|calar a boca|interromper|abortar)\b")
    _RE_APP = re.compile(r"\b(abra|abre|abrir|iniciar|inicie|execute|executar|acesse|acessa|acessar)\s+([a-z0-9_\-\. ]+)")
    _RE_STATUS = re.compile(r"\b(status do sistema|status do pc|como esta a cpu|uso de memoria|espaco em disco)\b")

    # Padrões naturais de memória
    _RE_MEM_STORE = re.compile(
        r"\b(?:lembre[ -]?se\s+(?:de\s+que|que)?|guarde\s+(?:que)?|anote\s+(?:que)?|grave\s+(?:que)?)\s*(.+)",
        re.IGNORECASE,
    )
    _RE_MEM_QUERY_ABOUT_ME = re.compile(
        r"\b(?:o que\s+(?:voce\s+)?sabe\s+sobre\s+mim|quais\s+(?:sao\s+)?minhas\s+preferencias|o que\s+tem\s+salvo\s+sobre\s+mim)\b",
        re.IGNORECASE,
    )
    _RE_MEM_QUERY_ABOUT_PROJECT = re.compile(
        r"\b(?:o que\s+(?:voce\s+)?sabe\s+sobre\s+(?:o\s+)?(?:meu\s+)?projeto|status\s+do\s+projeto)\b",
        re.IGNORECASE,
    )
    _RE_MEM_QUERY_RECENT = re.compile(
        r"\b(?:o que\s+(?:nos\s+)?conversamos\s+(?:recentemente|antes|ontem|hoje)|historico\s+recente)\b",
        re.IGNORECASE,
    )
    _RE_MEM_DELETE = re.compile(
        r"\b(?:esqueca\s+(?:essa\s+informacao|isso|tudo|o\s+que\s+falei|minha\s+preferencia)?|apague\s+(?:essa\s+memoria|meus\s+dados|minhas\s+informacoes)?|remova\s+(?:essa\s+informacao|esse\s+dado)?)\b",
        re.IGNORECASE,
    )
    _RE_MEM_UPDATE = re.compile(
        r"\b(?:atualize\s+(?:minha\s+prefer[eê]ncia|meus\s+dados|a\s+informa[cç][aã]o)|mude\s+(?:minha\s+prefer[eê]ncia|o\s+que\s+salvou))\s*(.*)",
        re.IGNORECASE,
    )

    # Workspaces
    _RE_WORKSPACE_SWITCH = re.compile(
        r"\b(?:mudar\s+(?:para\s+o\s+)?(?:workspace|projeto|contexto)|entrar\s+no\s+(?:modo|workspace|contexto))\s+([a-z0-9_\-]+)",
        re.IGNORECASE,
    )

    # 4.0 Extensões cognitivas: Auto-programação, Agendamento e Plugins
    _RE_DEV = re.compile(
        r"\b(?:auto[- ]?program(?:e|ar|acao|a)|programe\s+um\s+sistema|desenvolva\s+um(?:a)?\s+(?:sistema|feature|modulo|funcionalidade)|crie\s+um\s+plugin|criar\s+plugin|gerar\s+codigo|refatore\s+o\s+codigo|evolua\s+o\s+projeto)\b",
        re.IGNORECASE,
    )
    _RE_SCHEDULE = re.compile(
        r"\b(?:agende\s+uma?\s+tarefa|agendar\s+tarefa|tarefas?\s+agendadas?|executar\s+periodicamente|agendamento\s+proativo|programar\s+alarme|proactive\s+scheduler)\b",
        re.IGNORECASE,
    )
    _RE_PLUGIN = re.compile(
        r"\b(?:listar\s+plugins?|plugins?\s+ativos?|descarregar\s+plugin|unload\s+plugin|gerenciar\s+plugins?)\b",
        re.IGNORECASE,
    )

    def classify(self, query: str) -> IntentClassification:
        """Classifica a intenção da consulta em Camada 1 determinística com medição de latência."""
        t_start = time.perf_counter()
        clean = query.strip()
        norm = _normalize_text(clean)

        if not norm:
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.UNKNOWN,
                confidence=0.0,
                requires_llm=False,
                requires_memory=False,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                raw_query=clean,
                latency_ms=latency,
            )

        # 1. Comandos de parada/cancelamento imediato (R0)
        if self._RE_STOP.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.DETERMINISTIC_COMMAND,
                confidence=1.0,
                requires_llm=False,
                requires_memory=False,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"action": "cancel"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 2. Consultas de Hora e Data (R0)
        if self._RE_TIME.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.DETERMINISTIC_COMMAND,
                confidence=1.0,
                requires_llm=False,
                requires_memory=False,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"action": "time"},
                raw_query=clean,
                latency_ms=latency,
            )

        if self._RE_DATE.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.DETERMINISTIC_COMMAND,
                confidence=1.0,
                requires_llm=False,
                requires_memory=False,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"action": "date"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 3. Status de hardware (R0)
        if self._RE_STATUS.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.DETERMINISTIC_COMMAND,
                confidence=1.0,
                requires_llm=False,
                requires_memory=False,
                requires_tool=True,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"action": "system_status", "tool_name": "system_status"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 4. Abertura de aplicativos permitidos (R1)
        m_app = self._RE_APP.search(norm)
        if m_app:
            target_app = m_app.group(2).strip()
            # Remove artigos iniciais ("o chrome" -> "chrome", "a calculadora" -> "calculadora")
            target_app = re.sub(r"^(?:(?:o|a|os|as|meu|minha)\s+)+", "", target_app).strip()
            target_app = {"gimeio": "gmail", "g-mail": "gmail", "google mail": "gmail"}.get(target_app, target_app)
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.DETERMINISTIC_COMMAND,
                confidence=0.95,
                requires_llm=False,
                requires_memory=False,
                requires_tool=True,
                risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
                metadata={"action": "open_app", "target": target_app, "tool_name": "open_app"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5. Comandos Naturais de Memória (R0 / R2)
        # 5a. Consulta sobre o usuário
        if self._RE_MEM_QUERY_ABOUT_ME.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_QUERY,
                confidence=0.98,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"scope": "user_profile", "query_type": "about_me"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5b. Consulta sobre projetos
        if self._RE_MEM_QUERY_ABOUT_PROJECT.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_QUERY,
                confidence=0.95,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"scope": "projects", "query_type": "about_project"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5c. Consulta de histórico recente
        if self._RE_MEM_QUERY_RECENT.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_QUERY,
                confidence=0.95,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"scope": "recent_history", "query_type": "recent"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5d. Exclusão de memória (R2)
        if self._RE_MEM_DELETE.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_DELETE,
                confidence=0.95,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                metadata={"scope": "delete"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5e. Atualização de memória (R2)
        m_update = self._RE_MEM_UPDATE.search(clean) or self._RE_MEM_UPDATE.search(norm)
        if m_update:
            raw_content = m_update.group(1).strip()
            clean_content = re.sub(r"^[:=\s]+", "", raw_content).strip()
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_UPDATE,
                confidence=0.90,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                metadata={"scope": "update", "content": clean_content},
                raw_query=clean,
                latency_ms=latency,
            )

        # 5f. Armazenamento explícito de memória (R2)
        m_store = self._RE_MEM_STORE.search(clean) or self._RE_MEM_STORE.search(norm)
        if m_store:
            fact = m_store.group(1).strip()
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.MEMORY_STORE,
                confidence=0.98,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                metadata={"scope": "store", "fact": fact},
                raw_query=clean,
                latency_ms=latency,
            )

        # 6. Troca de Workspace
        m_ws = self._RE_WORKSPACE_SWITCH.search(norm)
        if m_ws:
            ws_target = m_ws.group(1).strip()
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.WORKSPACE_SWITCH,
                confidence=0.95,
                requires_llm=False,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"target_workspace": ws_target},
                raw_query=clean,
                latency_ms=latency,
            )

        # 6b. Plugins dinâmicos
        if self._RE_PLUGIN.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.PLUGIN_MANAGEMENT,
                confidence=0.95,
                requires_llm=False,
                requires_memory=False,
                requires_tool=True,
                risk_level=RiskLevel.R1_REVERSIBLE_LOCAL,
                metadata={"scope": "plugins"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 6c. Agendamento de Tarefas proativas
        if self._RE_SCHEDULE.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.TASK_SCHEDULING,
                confidence=0.95,
                requires_llm=False,
                requires_memory=True,
                requires_tool=True,
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                metadata={"scope": "scheduler"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 6d. Engenharia de Software e Auto-Programação
        if self._RE_DEV.search(norm):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.SOFTWARE_ENGINEERING,
                confidence=0.95,
                requires_llm=True,
                requires_memory=True,
                requires_tool=True,
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                metadata={"route": "software_engineering_team"},
                raw_query=clean,
                latency_ms=latency,
            )

        # 7. Perguntas e conversação geral (Requer IA)
        # Se contiver marcadores de complexidade / planejamento
        if any(term in norm for term in ("planeje", "analise detalhada", "elabore um plano", "compare detalhadamente", "estruture")):
            latency = (time.perf_counter() - t_start) * 1000.0
            return IntentClassification(
                intent=IntentType.ADVANCED_REASONING,
                confidence=0.85,
                requires_llm=True,
                requires_memory=True,
                requires_tool=False,
                risk_level=RiskLevel.R0_QUERY,
                metadata={"route": "cloud_preferred"},
                raw_query=clean,
                latency_ms=latency,
            )

        # Perguntas cotidianas / gerais padrão
        latency = (time.perf_counter() - t_start) * 1000.0
        return IntentClassification(
            intent=IntentType.LOCAL_QUERY,
            confidence=0.80,
            requires_llm=True,
            requires_memory=True,
            requires_tool=False,
            risk_level=RiskLevel.R0_QUERY,
            metadata={"route": "local_preferred"},
            raw_query=clean,
            latency_ms=latency,
        )
