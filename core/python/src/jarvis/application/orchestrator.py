"""Orquestrador Central Híbrido (ApplicationOrchestrator) do JARVIS 2.0.

Responsabilidades:
1. Recepção de mensagens do usuário (texto ou voz).
2. Identificação de sessão e geração de correlation_id (UUID4).
3. Classificação de intenção via IntentClassifier (< 30 ms).
4. Roteamento determinístico imediato (hora, data, cancelamento, parada).
5. Roteamento de comandos de memória para o MemoryService.
6. Roteamento de comandos de ferramentas para o ToolExecutor (governado por políticas).
7. Planejamento hierárquico em DAG via HierarchicalPlanner e execução via ExecutionManager.
8. Recuperação e injeção de contexto de memória isolado por Workspace.
9. Seleção inteligente de modelo/provedor com fallback automático para Ollama local.
10. Registro seguro de telemetria e observabilidade estruturada (sem segredos).
"""
from __future__ import annotations

import datetime
import logging
import time
import uuid
from dataclasses import dataclass, field
from typing import Any

from jarvis.personality import SYSTEM_PROMPT
from jarvis.application.execution_manager import ExecutionManager, PlanExecutionSummary
from jarvis.intelligence.intent.classifier import (
    IntentClassification,
    IntentClassifier,
    IntentType,
)
from jarvis.memory.service import MemoryService
from jarvis.planning.plan_models import PlanDefinition, PlanStatus
from jarvis.planning.planner import HierarchicalPlanner
from jarvis.providers.contracts import ChatMessage, CompletionRequest
from jarvis.providers.gateway import ProviderError, ProviderRouter
from jarvis.security.privacy_policy import PrivacyPolicy
from jarvis.skills.contracts import Skill
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import (
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
    SystemInfoSkill,
)
from jarvis.skills.registry import SkillRegistry
from jarvis.tools_engine.executor import ToolExecutionResult, ToolExecutor

LOGGER = logging.getLogger(__name__)


@dataclass(frozen=True)
class OrchestrationEvent:
    session_id: str
    correlation_id: str
    intent: str
    provider: str
    latency_ms: float
    fallback_used: bool
    memory_retrieval_count: int
    success: bool
    error_code: str | None = None
    timestamp: str = field(default_factory=lambda: datetime.datetime.now(datetime.timezone.utc).isoformat())


@dataclass(frozen=True)
class OrchestratorResponse:
    text: str
    intent: IntentType
    provider: str
    correlation_id: str
    session_id: str
    latency_ms: float
    fallback_used: bool = False
    success: bool = True
    error_code: str | None = None
    plan_id: str | None = None


class ApplicationOrchestrator:
    def __init__(
        self,
        router: ProviderRouter | None = None,
        memory_service: MemoryService | None = None,
        intent_classifier: IntentClassifier | None = None,
        tool_executor: ToolExecutor | None = None,
        privacy_policy: PrivacyPolicy | None = None,
        skill_registry: SkillRegistry | None = None,
        skill_dispatcher: SkillDispatcher | None = None,
        execution_manager: ExecutionManager | None = None,
        planner: HierarchicalPlanner | None = None,
        default_workspace: str = "personal",
    ) -> None:
        self.router = router
        self.memory = memory_service or MemoryService(default_workspace=default_workspace)
        self.classifier = intent_classifier or IntentClassifier()
        self.tool_executor = tool_executor or ToolExecutor()
        self.privacy_policy = privacy_policy or PrivacyPolicy()

        # Configura Catálogo de Skills e Implementações Básicas
        if skill_registry is None:
            self.skill_registry = SkillRegistry()
            self.skill_registry.register(SystemInfoSkill(self.tool_executor))
            self.skill_registry.register(OpenAppSkill(self.tool_executor))
            self.skill_registry.register(QueryMemorySkill(self.memory))
            self.skill_registry.register(SaveMemorySkill(self.memory))
            self.skill_registry.register(SearchFileSkill(self.tool_executor))
        else:
            self.skill_registry = skill_registry

        self.skill_dispatcher = skill_dispatcher or SkillDispatcher(
            registry=self.skill_registry,
            policy_engine=self.tool_executor.policy_engine,
            approval_service=self.tool_executor.approval_service,
            audit_log=self.tool_executor.audit_log,
        )

        self.execution_manager = execution_manager or ExecutionManager(
            dispatcher=self.skill_dispatcher,
            memory_manager=self.memory.manager,
        )

        self.planner = planner or HierarchicalPlanner(
            skill_registry=self.skill_registry,
            router=self.router,
        )

        self._history_by_session: dict[tuple[str, str], list[ChatMessage]] = {}
        self._telemetry_events: list[OrchestrationEvent] = []
        self._last_plan_by_session: dict[tuple[str, str], PlanDefinition] = {}

        # Restore state without automatically replaying operations after a crash.
        try:
            recovered_plans = self.execution_manager.recover_interrupted_plans()
            for recovered_plan in recovered_plans:
                self._last_plan_by_session[(recovered_plan.session_id, recovered_plan.workspace)] = recovered_plan
            if recovered_plans:
                LOGGER.warning(
                    "Recovered %d interrupted plan(s); non-idempotent tasks require human review.",
                    len(recovered_plans),
                )
        except Exception:
            LOGGER.exception("Could not recover interrupted plans; automatic execution remains disabled.")

    def handle_request(
        self,
        query: str,
        session_id: str | None = None,
        correlation_id: str | None = None,
        workspace: str | None = None,
    ) -> OrchestratorResponse:
        """Processa a solicitação do usuário pelo pipeline orquestrado ponta a ponta."""
        t_start = time.perf_counter()
        sid = session_id or str(uuid.uuid4())
        cid = correlation_id or str(uuid.uuid4())
        ws = self.memory.manager.normalize_workspace(workspace or self.memory.active_workspace)

        clean_query = query.strip()
        if not clean_query:
            lat = (time.perf_counter() - t_start) * 1000.0
            return OrchestratorResponse(
                text="Não compreendi o comando. Poderia repetir?",
                intent=IntentType.UNKNOWN,
                provider="local_rule",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
                success=False,
            )

        # 0. Verifica se é comando de confirmação/autorização de etapa pendente
        norm_q = clean_query.lower()
        if norm_q in {"confirmar", "confirmo", "autorizar", "autorizo", "sim, autorizo", "prosseguir"}:
            last_plan = self._last_plan_by_session.get((sid, ws))
            if last_plan and last_plan.status == PlanStatus.WAITING_APPROVAL:
                # Localiza a tarefa pendente
                waiting_task = next((t for t in last_plan.tasks if t.status.value == "waiting_approval"), None)
                if waiting_task and waiting_task.confirmation_token:
                    summary = self.execution_manager.resume_plan_with_approval(
                        last_plan.plan_id,
                        waiting_task.task_id,
                        waiting_task.confirmation_token,
                    )
                    lat = (time.perf_counter() - t_start) * 1000.0
                    self._record_telemetry(sid, cid, "PLAN_RESUME", "execution_manager", lat, False, 0, summary.status == PlanStatus.COMPLETED)
                    return OrchestratorResponse(
                        text=summary.output_summary,
                        intent=IntentType.DETERMINISTIC_COMMAND,
                        provider="execution_manager",
                        correlation_id=cid,
                        session_id=sid,
                        latency_ms=lat,
                        success=summary.status == PlanStatus.COMPLETED,
                        plan_id=last_plan.plan_id,
                    )

        # 1. Classificação de Intenção (< 30ms)
        classification = self.classifier.classify(clean_query)
        LOGGER.info(
            "Intenção classificada: %s (confiança=%.2f, latência=%.2fms) [cid=%s]",
            classification.intent.value,
            classification.confidence,
            classification.latency_ms,
            cid,
        )

        # 2. Comandos determinísticos de parada e cancelamento
        if classification.intent == IntentType.DETERMINISTIC_COMMAND and classification.metadata.get("action") == "cancel":
            # Cancela planos ativos da sessão se houver
            last_plan = self._last_plan_by_session.get((sid, ws))
            if last_plan and last_plan.status in {PlanStatus.RUNNING, PlanStatus.WAITING_APPROVAL}:
                self.execution_manager.cancel_plan(last_plan.plan_id)
                msg = "A execução do plano foi interrompida e o progresso foi preservado."
            else:
                msg = "Comando cancelado."

            lat = (time.perf_counter() - t_start) * 1000.0
            self._record_telemetry(sid, cid, classification.intent.value, "local_rule", lat, False, 0, True)
            return OrchestratorResponse(
                text=msg,
                intent=classification.intent,
                provider="local_rule",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
            )

        # 3. Comandos determinísticos de hora e data
        if classification.intent == IntentType.DETERMINISTIC_COMMAND and classification.metadata.get("action") == "time":
            now = datetime.datetime.now()
            resp_text = f"Agora são {now.hour} horas e {now.minute:02d} minutos."
            lat = (time.perf_counter() - t_start) * 1000.0
            self._record_telemetry(sid, cid, classification.intent.value, "local_rule", lat, False, 0, True)
            return OrchestratorResponse(
                text=resp_text,
                intent=classification.intent,
                provider="local_rule",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
            )

        if classification.intent == IntentType.DETERMINISTIC_COMMAND and classification.metadata.get("action") == "date":
            now = datetime.datetime.now()
            dias = ["segunda-feira", "terça-feira", "quarta-feira", "quinta-feira", "sexta-feira", "sábado", "domingo"]
            meses = ["janeiro", "fevereiro", "março", "abril", "maio", "junho", "julho", "agosto", "setembro", "outubro", "novembro", "dezembro"]
            dia_sem = dias[now.weekday()]
            mes_nome = meses[now.month - 1]
            resp_text = f"Hoje é {dia_sem}, dia {now.day} de {mes_nome} de {now.year}."
            lat = (time.perf_counter() - t_start) * 1000.0
            self._record_telemetry(sid, cid, classification.intent.value, "local_rule", lat, False, 0, True)
            return OrchestratorResponse(
                text=resp_text,
                intent=classification.intent,
                provider="local_rule",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
            )

        # 4. Comandos de execução de ferramentas locais atômicas (R1 / R0)
        if classification.requires_tool:
            tool_name = classification.metadata.get("tool_name", "")
            args: dict[str, Any] = {}
            if tool_name == "open_app":
                args = {"target": classification.metadata.get("target", "")}

            tool_res: ToolExecutionResult = self.tool_executor.execute(
                tool_name=tool_name,
                args=args,
                correlation_id=cid,
                actor="user",
            )
            lat = (time.perf_counter() - t_start) * 1000.0
            self._record_telemetry(sid, cid, classification.intent.value, "tool_executor", lat, False, 0, tool_res.success)
            return OrchestratorResponse(
                text=tool_res.output,
                intent=classification.intent,
                provider="tool_executor",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
                success=tool_res.success,
                error_code=tool_res.error,
            )

        # 5. Comandos Naturais de Memória e Troca de Workspace
        if classification.intent in {
            IntentType.MEMORY_STORE,
            IntentType.MEMORY_QUERY,
            IntentType.MEMORY_DELETE,
            IntentType.MEMORY_UPDATE,
            IntentType.WORKSPACE_SWITCH,
        }:
            mem_text = self.memory.handle_natural_memory_command(classification, workspace=ws)
            lat = (time.perf_counter() - t_start) * 1000.0
            self._record_telemetry(sid, cid, classification.intent.value, "memory_service", lat, False, 1, True)
            return OrchestratorResponse(
                text=mem_text,
                intent=classification.intent,
                provider="memory_service",
                correlation_id=cid,
                session_id=sid,
                latency_ms=lat,
            )

        # 6. Planejamento de Objetivos Compostos (Hierarchical Planner + Execution Manager)
        # Se for comando composto ("verifique o sistema e salve na memoria" / "analise meu projeto e...")
        is_composite = any(marker in norm_q for marker in (" e salvar", " e guarde", " e procure", " e resuma", "planeje"))
        if is_composite or classification.intent == IntentType.ADVANCED_REASONING:
            try:
                plan = self.planner.plan_objective(clean_query, sid, cid, ws)
                if plan and len(plan.tasks) > 1:
                    self._last_plan_by_session[(sid, ws)] = plan
                    summary = self.execution_manager.execute_plan(plan)
                    lat = (time.perf_counter() - t_start) * 1000.0
                    self._record_telemetry(sid, cid, "PLAN_EXECUTION", "execution_manager", lat, False, 1, summary.status == PlanStatus.COMPLETED)
                    return OrchestratorResponse(
                        text=summary.output_summary,
                        intent=IntentType.ADVANCED_REASONING,
                        provider="execution_manager",
                        correlation_id=cid,
                        session_id=sid,
                        latency_ms=lat,
                        success=summary.status in {PlanStatus.COMPLETED, PlanStatus.WAITING_APPROVAL},
                        error_code=summary.error,
                        plan_id=plan.plan_id,
                    )
            except Exception as e:
                LOGGER.info("Objetivo não convertido em plano DAG direto (%s), roteando para conversação.", e)

        # 7. Perguntas e Raciocínio (Roteamento Híbrido com Fallback)
        return self._handle_llm_query(clean_query, sid, cid, ws, classification, t_start)

    def _handle_llm_query(
        self,
        query: str,
        sid: str,
        cid: str,
        ws: str,
        classification: IntentClassification,
        t_start: float,
    ) -> OrchestratorResponse:
        """Gera resposta via IA híbrida com injeção de contexto e fallback resiliente."""
        # Recupera memórias contextuais isoladas pelo workspace
        mem_matches = self.memory.manager.search_memories(query, workspace=ws, limit=3)
        mem_count = len(mem_matches)

        mem_context_str = ""
        if mem_matches:
            lines = [f"<RELEVANTE_MEMORIA_DO_USUARIO_WORKSPACE_{ws.upper()}>"]
            for m in mem_matches:
                lines.append(f"- [{m['category'].upper()}] {m['key']}: {m['value']}")
            lines.append("</RELEVANTE_MEMORIA_DO_USUARIO>")
            mem_context_str = "\n".join(lines)

        system_instruction = SYSTEM_PROMPT

        history_key = (sid, ws)
        history = self._history_by_session.setdefault(history_key, [])
        messages: list[ChatMessage] = [ChatMessage("system", system_instruction)]

        if mem_context_str:
            messages.append(ChatMessage("system", mem_context_str))

        messages.extend(history[-6:])
        messages.append(ChatMessage("user", query))

        provider_name = "unknown"
        fallback_used = False
        response_text = ""
        success = True
        error_code = None

        if self.router:
            try:
                privacy_context = "\n".join(message.content for message in messages[1:])
                cloud_allowed = self.privacy_policy.can_route_to_cloud(ws, privacy_context)
                result = self.router.generate(CompletionRequest(
                    tuple(messages),
                    max_tokens=220,
                    temperature=0.2,
                    allow_cloud=cloud_allowed,
                ))
                response_text = result.text
                provider_name = result.provider
                # Se o roteador teve que cair para local quando o usuário pediu raciocínio avançado
                if classification.intent == IntentType.ADVANCED_REASONING and provider_name == "local":
                    fallback_used = True
            except ProviderError as e:
                LOGGER.warning("Falha nos provedores primários: %s. Aplicando mensagem resiliente.", e)
                fallback_used = True
                success = False
                error_code = "PROVIDER_UNAVAILABLE"
                response_text = (
                    "O processamento inteligente avançado está temporariamente indisponível. "
                    "Os comandos determinísticos locais e a memória continuam operando normalmente."
                )
            except Exception as e:
                LOGGER.exception("Erro inesperado no roteamento de IA: %s", e)
                success = False
                error_code = "INTERNAL_ERROR"
                response_text = "Desculpe, ocorreu um erro interno ao processar sua solicitação."
        else:
            provider_name = "fallback_mock"
            response_text = f"JARVIS Local (Workspace: {ws}): {query}"

        # Atualiza histórico da sessão e grava turnos no banco de dados SQLite
        history.extend((ChatMessage("user", query), ChatMessage("assistant", response_text)))
        self._history_by_session[history_key] = history[-8:]
        self.memory.manager.record_turn(session_id=sid, role="user", content=query, workspace=ws)
        self.memory.manager.record_turn(session_id=sid, role="assistant", content=response_text, workspace=ws)

        lat = (time.perf_counter() - t_start) * 1000.0
        self._record_telemetry(sid, cid, classification.intent.value, provider_name, lat, fallback_used, mem_count, success, error_code)

        return OrchestratorResponse(
            text=response_text,
            intent=classification.intent,
            provider=provider_name,
            correlation_id=cid,
            session_id=sid,
            latency_ms=lat,
            fallback_used=fallback_used,
            success=success,
            error_code=error_code,
        )

    def _record_telemetry(
        self,
        session_id: str,
        correlation_id: str,
        intent: str,
        provider: str,
        latency_ms: float,
        fallback_used: bool,
        memory_retrieval_count: int,
        success: bool,
        error_code: str | None = None,
    ) -> None:
        """Registra evento de telemetria estruturada e segura (sem segredos)."""
        evt = OrchestrationEvent(
            session_id=session_id,
            correlation_id=correlation_id,
            intent=intent,
            provider=provider,
            latency_ms=round(latency_ms, 2),
            fallback_used=fallback_used,
            memory_retrieval_count=memory_retrieval_count,
            success=success,
            error_code=error_code,
        )
        self._telemetry_events.append(evt)
        if len(self._telemetry_events) > 300:
            self._telemetry_events.pop(0)

    def get_telemetry(self, limit: int = 50) -> list[OrchestrationEvent]:
        """Retorna eventos recentes de telemetria."""
        return list(self._telemetry_events[-limit:])
