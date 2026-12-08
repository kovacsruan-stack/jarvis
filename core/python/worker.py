from __future__ import annotations

import asyncio
import json
import logging
import os
import sys
import uuid
from pathlib import Path
from typing import Any, ClassVar

# O protocolo com a bridge Node usa UTF-8 em todas as plataformas Windows.
for _stream in (sys.stdin, sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")

ROOT = Path(__file__).resolve().parent
sys.path.insert(0, str(ROOT / "src"))

from jarvis.application.execution_manager import ExecutionManager
from jarvis.application.orchestrator import ApplicationOrchestrator
from jarvis.intelligence.intent.classifier import IntentClassifier
from jarvis.home_assistant import HomeAssistantClient, HomeAssistantError
from jarvis.home_assistant_websocket import HomeAssistantWebSocketClient
from jarvis.memory.database import VALID_WORKSPACES, MemoryManager
from jarvis.memory.service import MemoryService
from jarvis.planning.plan_models import PlanDefinition, TaskDefinition
from jarvis.planning.planner import HierarchicalPlanner
from jarvis.security.privacy_policy import PrivacyPolicy
from jarvis.security.windows_credentials import CredentialStoreError, WindowsCredentialStore
from jarvis.skills.contracts import SkillExecutionContext
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import (
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
    SystemInfoSkill,
    HomeAssistantControlSkill,
)
from jarvis.skills.registry import SkillRegistry
from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.executor import ToolExecutor
from jarvis.tools_engine.policy_engine import PolicyDecision, PolicyEngine, RiskLevel
from jarvis.tools_engine.registry import ToolRegistry

DATA_DIR = Path(os.environ.get("JARVIS_CORE_DATA_DIR", ROOT / "data")).resolve()
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = Path(os.environ.get("JARVIS_CORE_DB_PATH", DATA_DIR / "jarvis_memory.db")).resolve()
AUDIT_PATH = DATA_DIR / "audit.jsonl"
HOME_ASSISTANT_CONFIG_PATH = ROOT / "config" / "home_assistant.json"
MAX_TEXT_LENGTH = 12000
MAX_PLAN_TASKS = 10
DEFAULT_WORKSPACE = "personal"

logging.basicConfig(
    level=os.environ.get("JARVIS_CORE_LOG_LEVEL", "WARNING").upper(),
    stream=sys.stderr,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
LOGGER = logging.getLogger("jarvis.core.worker")


class RedactedAuditLog(AuditLog):
    CONTENT_KEYS: ClassVar[frozenset[str]] = frozenset({"value", "content", "query", "objective", "description", "folder", "path", "payload", "error_pattern", "root_cause", "solution"})

    def log(self, *args: Any, **kwargs: Any):
        raw = kwargs.get("args")
        if isinstance(raw, dict):
            kwargs["args"] = {
                key: "[CONTENT_REDACTED]" if key.casefold() in self.CONTENT_KEYS else value
                for key, value in raw.items()
            }
        kwargs["output_summary"] = None
        return super().log(*args, **kwargs)


manager = MemoryManager(db_path=DB_PATH)
audit = RedactedAuditLog(log_file=AUDIT_PATH)
approvals = ApprovalService(default_ttl_sec=60.0)
policy = PolicyEngine(r2_requires_confirmation=True)
tool_executor = ToolExecutor(
    registry=ToolRegistry(), policy_engine=policy, approval_service=approvals, audit_log=audit
)
memory = MemoryService(manager=manager, default_workspace=DEFAULT_WORKSPACE)
privacy_policy = PrivacyPolicy()


def initialize_home_assistant() -> tuple[HomeAssistantClient | None, HomeAssistantWebSocketClient | None, dict[str, Any]]:
    if not HOME_ASSISTANT_CONFIG_PATH.is_file():
        return None, None, {"enabled": False, "configured": False, "reason": "CONFIG_NOT_FOUND"}
    try:
        config = json.loads(HOME_ASSISTANT_CONFIG_PATH.read_text(encoding="utf-8"))
        enabled = bool(config.get("enabled", False))
        if not enabled:
            return None, None, {"enabled": False, "configured": False, "reason": "DISABLED"}
        base_url = config.get("base_url")
        if not isinstance(base_url, str) or not base_url.strip():
            raise ValueError("home_assistant.base_url inválida.")
        base_url = base_url.strip()
        timeout = float(config.get("timeout_seconds", 5.0))
        credential_store = WindowsCredentialStore()
        token = credential_store.get_home_assistant_token()
        client = HomeAssistantClient(base_url=base_url, token=token, timeout_seconds=timeout)
        websocket_client = HomeAssistantWebSocketClient(base_url=base_url, token=token, timeout_seconds=timeout)
        metadata = {
            "enabled": True,
            "configured": client.is_configured,
            "base_url": base_url,
        }
        if not client.is_configured:
            metadata["reason"] = "CREDENTIAL_MISSING"
        return client, websocket_client, metadata
    except (OSError, ValueError, TypeError, json.JSONDecodeError, CredentialStoreError) as exc:
        LOGGER.warning("Home Assistant indisponível na inicialização (%s).", type(exc).__name__)
        return None, None, {"enabled": True, "configured": False, "reason": "INITIALIZATION_FAILED"}


home_assistant_client, home_assistant_ws_client, home_assistant_metadata = initialize_home_assistant()
registry = SkillRegistry()
registry.register(SystemInfoSkill(tool_executor))
registry.register(OpenAppSkill(tool_executor))
registry.register(QueryMemorySkill(memory))
registry.register(SaveMemorySkill(memory))
registry.register(SearchFileSkill(tool_executor))
registry.register(HomeAssistantControlSkill(home_assistant_client))
dispatcher = SkillDispatcher(registry=registry, policy_engine=policy, approval_service=approvals, audit_log=audit)
execution = ExecutionManager(dispatcher=dispatcher, memory_manager=manager)
planner = HierarchicalPlanner(skill_registry=registry, router=None)
orchestrator = ApplicationOrchestrator(
    router=None, memory_service=memory, intent_classifier=IntentClassifier(),
    tool_executor=tool_executor, privacy_policy=privacy_policy,
    skill_registry=registry, skill_dispatcher=dispatcher,
    execution_manager=execution, planner=planner, default_workspace=DEFAULT_WORKSPACE,
)
ALLOWED_SKILLS = frozenset(skill.skill_id for skill in registry.list_skills(DEFAULT_WORKSPACE))


def require_text(value: Any, field: str, limit: int = MAX_TEXT_LENGTH) -> str:
    if not isinstance(value, str):
        raise TypeError(field + " precisa ser texto.")
    clean = value.strip()
    if not clean or len(clean) > limit:
        raise ValueError(field + " está vazio ou excede o limite permitido.")
    return clean


def require_workspace(value: Any = DEFAULT_WORKSPACE) -> str:
    workspace = require_text(value, "workspace", 64).casefold()
    if workspace not in VALID_WORKSPACES:
        raise ValueError("Workspace inválido.")
    return workspace


def ensure_cloud_memory_access(workspace: str, content: str = "") -> None:
    if not privacy_policy.can_route_to_cloud(workspace, content):
        raise PermissionError(
            "Este workspace é local-only e não pode ser consultado enquanto o roteador "
            "do JARVIS ainda permite provedores em nuvem. A consulta foi bloqueada para "
            "evitar expor dados confidenciais."
        )


def make_context(workspace: str, token: str | None = None,
                 plan_id: str = "direct-memory", task_id: str = "direct-memory") -> SkillExecutionContext:
    return SkillExecutionContext(
        session_id="jarvis-agent", correlation_id=str(uuid.uuid4()),
        plan_id=plan_id, task_id=task_id, workspace=workspace,
        actor="jarvis-agent", confirmation_token=token,
    )


def serialize_skill(result: Any) -> dict[str, Any]:
    return {
        "success": bool(result.success), "output": result.output,
        "data": result.data or {}, "error": result.error,
        "requires_approval": bool(result.requires_approval),
        "approval_token": result.confirmation_token,
    }


def home_assistant_status() -> dict[str, Any]:
    status = {
        "enabled": bool(home_assistant_metadata.get("enabled")),
        "configured": bool(home_assistant_metadata.get("configured")),
        "reachable": False,
        "websocket_configured": bool(home_assistant_ws_client and home_assistant_ws_client.is_configured),
    }
    if not status["enabled"] or home_assistant_client is None:
        status["reason"] = home_assistant_metadata.get("reason", "NOT_CONFIGURED")
        return status

    if not status["configured"]:
        # A probe não envia token: distingue servidor online de credencial ausente.
        probe = home_assistant_client.probe()
        status.update(probe)
        status["configured"] = False
        if probe.get("reachable"):
            status["reason"] = "CREDENTIAL_MISSING"
        return status

    try:
        states = home_assistant_client._request("GET", "/api/states")
        if not isinstance(states, list):
            raise HomeAssistantError("INVALID_STATES_RESPONSE")
        lights = [item for item in states if isinstance(item, dict)
                  and str(item.get("entity_id", "")).startswith("light.")]
        scenes = [item for item in states if isinstance(item, dict)
                  and str(item.get("entity_id", "")).startswith("scene.")]
        status.update({
            "reachable": True,
            "light_count": len(lights),
            "scene_count": len(scenes),
        })
    except HomeAssistantError as exc:
        status["error_code"] = str(exc)
    return status




def home_assistant_entities(args: dict[str, Any]) -> dict[str, Any]:
    if home_assistant_client is None or not home_assistant_client.is_configured:
        return {
            "success": False,
            "error": "HOME_ASSISTANT_NOT_CONFIGURED",
            "output": "A credencial do Home Assistant ainda não está configurada.",
            "items": [],
        }
    domain = args.get("domain")
    if domain is not None:
        domain = require_text(domain, "domain", 32).casefold()
    limit = args.get("limit", 100)
    try:
        items = home_assistant_client.get_entities(domain=domain, limit=limit)
        return {"success": True, "count": len(items), "items": items}
    except (HomeAssistantError, ValueError, TypeError) as exc:
        return {"success": False, "error": str(exc), "items": []}


def home_assistant_websocket_discover(_args: dict[str, Any]) -> dict[str, Any]:
    if home_assistant_ws_client is None or not home_assistant_ws_client.is_configured:
        return {
            "success": False,
            "error": "HOME_ASSISTANT_NOT_CONFIGURED",
            "entities": [],
            "services": {},
        }
    try:
        result = asyncio.run(home_assistant_ws_client.discover())
        return {"success": True, **result}
    except HomeAssistantError as exc:
        return {
            "success": False,
            "error": str(exc),
            "entities": [],
            "services": {},
        }


def home_assistant_entity_state(args: dict[str, Any]) -> dict[str, Any]:
    if home_assistant_client is None or not home_assistant_client.is_configured:
        return {
            "success": False,
            "error": "HOME_ASSISTANT_NOT_CONFIGURED",
            "output": "A credencial do Home Assistant ainda não está configurada.",
        }
    entity_id = require_text(args.get("entity_id"), "entity_id", 128)
    try:
        return {
            "success": True,
            "entity": home_assistant_client.get_entity_state(entity_id),
        }
    except (HomeAssistantError, ValueError, TypeError) as exc:
        return {"success": False, "error": str(exc)}


def memory_search(args: dict[str, Any]) -> dict[str, Any]:
    query = require_text(args.get("query"), "query", 500)
    workspace = require_workspace(args.get("workspace"))
    ensure_cloud_memory_access(workspace, query)
    category = args.get("category")
    if category is not None:
        category = require_text(category, "category", 40).casefold()
    rows = manager.search_memories(query, category=category, workspace=workspace, limit=10)
    safe_rows = [
        {**row, "value": "[REDACTED_SENSITIVE_CONTENT]"}
        if manager.contains_sensitive_data(str(row.get("value", "")))
        else row
        for row in rows
    ]
    return {"workspace": workspace, "count": len(safe_rows), "items": safe_rows}




def memory_list(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    ensure_cloud_memory_access(workspace)
    category = args.get("category")
    if category is not None:
        category = require_text(category, "category", 40).casefold()
    min_importance = args.get("min_importance", 1)
    limit = args.get("limit", 30)
    if isinstance(min_importance, bool) or not isinstance(min_importance, int) or not 1 <= min_importance <= 10:
        raise ValueError("min_importance deve ser um inteiro entre 1 e 10.")
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
        raise ValueError("limit deve ser um inteiro entre 1 e 100.")

    rows = manager.list_memories(
        category=category,
        workspace=workspace,
        limit=limit,
        min_importance=min_importance,
    )
    safe_rows = []
    for row in rows:
        item = dict(row)
        if manager.contains_sensitive_data(str(item.get("value", ""))):
            item["value"] = "[REDACTED_SENSITIVE_CONTENT]"
        safe_rows.append(item)
    return {"workspace": workspace, "count": len(safe_rows), "items": safe_rows}


def memory_stats(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    ensure_cloud_memory_access(workspace)
    return manager.memory_stats(workspace=workspace)


def memory_context(args: dict[str, Any]) -> dict[str, Any]:
    query = require_text(args.get("query"), "query", 2000)
    workspace = require_workspace(args.get("workspace"))
    ensure_cloud_memory_access(workspace, query)

    # Fatos importantes persistem mesmo quando a consulta não repete as mesmas palavras.
    pinned = manager.list_memories(workspace=workspace, min_importance=8, limit=3)
    relevant = manager.search_memories(query, workspace=workspace, limit=4)
    selected: list[dict[str, Any]] = []
    seen: set[str] = set()

    for row in pinned + relevant:
        key = str(row.get("key", ""))
        value = str(row.get("value", ""))
        if not key or key in seen or manager.contains_sensitive_data(value):
            continue
        seen.add(key)
        selected.append(row)
        if len(selected) >= 6:
            break

    lines = [f"Contexto persistente [WORKSPACE: {workspace.upper()}]:"]
    for row in selected:
        importance = int(row.get("importance", 5))
        marker = "IMPORTANTE" if importance >= 8 else "memória"
        lines.append(
            f"- [{marker} {importance}/10] [{str(row['category']).upper()}] "
            f"{row['key']}: {row['value']}"
        )
    context = "\n".join(lines) if selected else ""
    return {"workspace": workspace, "count": len(selected), "context": context}


def memory_save(args: dict[str, Any]) -> dict[str, Any]:
    key = require_text(args.get("key"), "key", 120).casefold()
    value = require_text(args.get("value"), "value", 2000)
    category = require_text(args.get("category", "fact"), "category", 40).casefold()
    importance = args.get("importance", 5)
    if isinstance(importance, bool) or not isinstance(importance, int) or not 1 <= importance <= 10:
        raise ValueError("importance deve ser um inteiro entre 1 e 10.")
    workspace = require_workspace(args.get("workspace"))
    token = args.get("approval_token")
    if token is not None:
        token = require_text(token, "approval_token", 64)
    if manager.contains_sensitive_data(value):
        return {"success": False, "error": "SENSITIVE_DATA_BLOCKED",
                "output": "Bloqueado: o conteúdo contém dados sensíveis."}
    return serialize_skill(dispatcher.dispatch(
        "save_memory", {"key": key, "value": value, "category": category, "importance": importance},
        make_context(workspace, token, "direct-memory", "save-memory"),
    ))


def memory_delete(args: dict[str, Any]) -> dict[str, Any]:
    key = require_text(args.get("key"), "key", 120).casefold()
    workspace = require_workspace(args.get("workspace"))
    exact_args = {"key": key, "workspace": workspace}
    evaluation = policy.evaluate("memory_delete", RiskLevel.R2_RECOVERABLE_CHANGE, exact_args)
    token = args.get("approval_token")
    if evaluation.decision == PolicyDecision.DENY:
        return {"success": False, "error": "POLICY_DENIED", "output": evaluation.reason}
    if evaluation.decision == PolicyDecision.REQUIRE_CONFIRMATION:
        valid = bool(token) and approvals.verify_and_consume(
            token=str(token), tool_name="memory_delete", args=exact_args,
            plan_id="direct-memory", task_id="delete-memory", workspace=workspace,
        )
        if not valid:
            req = approvals.request_approval(
                tool_name="memory_delete", risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                args=exact_args, reason=evaluation.reason, plan_id="direct-memory",
                task_id="delete-memory", workspace=workspace,
            )
            audit.log(
                correlation_id=str(uuid.uuid4()), actor="jarvis-agent",
                tool_name="memory_delete", risk_level="R2",
                policy_decision=PolicyDecision.REQUIRE_CONFIRMATION.value,
                args=exact_args, status="PENDING_CONFIRMATION",
            )
            return {"success": False, "requires_approval": True, "approval_token": req.token,
                    "output": "A exclusão exige sua confirmação explícita."}
    deleted = manager.forget(key, workspace=workspace)
    audit.log(
        correlation_id=str(uuid.uuid4()), actor="jarvis-agent",
        tool_name="memory_delete", risk_level="R2",
        policy_decision=PolicyDecision.ALLOW.value, args=exact_args,
        status="SUCCESS" if deleted else "NOT_FOUND",
    )
    return {"success": deleted, "output": "Memória excluída." if deleted else "Chave não encontrada."}


def find_learned_lessons(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    query = args.get("query")
    if query is not None:
        query = require_text(query, "query", 200)
    ensure_cloud_memory_access(workspace, query or "")
    category = args.get("category")
    if category is not None:
        category = require_text(category, "category", 32).casefold()
    limit = args.get("limit", 5)
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
        raise ValueError("limit deve estar entre 1 e 100.")

    rows = manager.find_learned_lessons(
        category=category,
        query=query,
        workspace=workspace,
        limit=limit,
    )
    safe_rows = []
    for row in rows:
        item = dict(row)
        for field in ("error_pattern", "root_cause", "solution"):
            if manager.contains_sensitive_data(str(item.get(field, ""))):
                item[field] = "[REDACTED_SENSITIVE_CONTENT]"
        safe_rows.append(item)
    return {"workspace": workspace, "count": len(safe_rows), "items": safe_rows}


def record_learned_lesson(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    category = require_text(args.get("category"), "category", 32).casefold()
    error_pattern = require_text(args.get("error_pattern"), "error_pattern", 500)
    root_cause = require_text(args.get("root_cause"), "root_cause", 1000)
    solution = require_text(args.get("solution"), "solution", 2000)
    confidence = args.get("confidence", 1.0)
    if isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1:
        raise ValueError("confidence deve estar entre 0 e 1.")
    combined_lesson = " ".join((error_pattern, root_cause, solution))
    if manager.contains_sensitive_data(combined_lesson):
        return {"success": False, "error": "SENSITIVE_DATA_BLOCKED",
                "output": "A lição contém dados sensíveis e não foi armazenada."}
    ensure_cloud_memory_access(workspace, combined_lesson)

    exact_args = {
        "category": category,
        "error_pattern": error_pattern,
        "root_cause": root_cause,
        "solution": solution,
        "confidence": float(confidence),
        "workspace": workspace,
    }
    evaluation = policy.evaluate("record_learned_lesson", RiskLevel.R2_RECOVERABLE_CHANGE, exact_args)
    token = args.get("approval_token")
    if token is not None:
        token = require_text(token, "approval_token", 64)

    if evaluation.decision == PolicyDecision.DENY:
        return {"success": False, "error": "POLICY_DENIED", "output": evaluation.reason}

    if evaluation.decision == PolicyDecision.REQUIRE_CONFIRMATION:
        valid = bool(token) and approvals.verify_and_consume(
            token=str(token),
            tool_name="record_learned_lesson",
            args=exact_args,
            plan_id="direct-lessons",
            task_id="record-learned-lesson",
            workspace=workspace,
        )
        if not valid:
            request = approvals.request_approval(
                tool_name="record_learned_lesson",
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                args=exact_args,
                reason=evaluation.reason,
                plan_id="direct-lessons",
                task_id="record-learned-lesson",
                workspace=workspace,
            )
            audit.log(
                correlation_id=str(uuid.uuid4()),
                actor="jarvis-agent",
                tool_name="record_learned_lesson",
                risk_level="R2",
                policy_decision=PolicyDecision.REQUIRE_CONFIRMATION.value,
                args={**exact_args, "error_pattern": "[CONTENT_REDACTED]",
                      "root_cause": "[CONTENT_REDACTED]", "solution": "[CONTENT_REDACTED]"},
                status="PENDING_CONFIRMATION",
            )
            return {
                "success": False,
                "requires_approval": True,
                "approval_token": request.token,
                "output": "Salvar a lição exige sua confirmação explícita.",
            }

    result = manager.record_learned_lesson(**exact_args)
    audit.log(
        correlation_id=str(uuid.uuid4()),
        actor="jarvis-agent",
        tool_name="record_learned_lesson",
        risk_level="R2",
        policy_decision=PolicyDecision.ALLOW.value,
        args={**exact_args, "error_pattern": "[CONTENT_REDACTED]",
              "root_cause": "[CONTENT_REDACTED]", "solution": "[CONTENT_REDACTED]"},
        status="SUCCESS" if result.get("success") else "REJECTED",
    )
    return result


def list_scheduled_tasks_action(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    ensure_cloud_memory_access(workspace)
    enabled_only = args.get("enabled_only", True)
    if not isinstance(enabled_only, bool):
        raise TypeError("enabled_only precisa ser booleano.")
    limit = args.get("limit", 50)
    if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 200:
        raise ValueError("limit deve estar entre 1 e 200.")
    rows = manager.list_scheduled_tasks(workspace=workspace, enabled_only=enabled_only, limit=limit)
    safe_rows = []
    for row in rows:
        item = dict(row)
        if manager.contains_sensitive_data(str(item.get("title", ""))):
            item["title"] = "[REDACTED_SENSITIVE_CONTENT]"
        safe_rows.append(item)
    return {"workspace": workspace, "count": len(safe_rows), "items": safe_rows}


def schedule_task_action(args: dict[str, Any]) -> dict[str, Any]:
    workspace = require_workspace(args.get("workspace"))
    task_id = require_text(args.get("task_id"), "task_id", 64).casefold()
    title = require_text(args.get("title"), "title", 200)
    cron_or_interval = require_text(args.get("cron_or_interval"), "cron_or_interval", 100)
    action_type = require_text(args.get("action_type"), "action_type", 40).casefold()
    payload = args.get("payload")
    if payload is not None and not isinstance(payload, dict):
        raise TypeError("payload precisa ser um objeto.")
    next_run_at = args.get("next_run_at")
    if next_run_at is not None:
        next_run_at = require_text(next_run_at, "next_run_at", 64)

    combined = f"{title} {cron_or_interval} {action_type} {json.dumps(payload or {}, ensure_ascii=False)}"
    if manager.contains_sensitive_data(combined):
        return {
            "success": False,
            "error": "SENSITIVE_DATA_BLOCKED",
            "output": "A tarefa agendada contém dados sensíveis e não foi armazenada.",
        }
    ensure_cloud_memory_access(workspace, combined)

    exact_args = {
        "task_id": task_id,
        "title": title,
        "cron_or_interval": cron_or_interval,
        "action_type": action_type,
        "payload": payload or {},
        "workspace": workspace,
        "next_run_at": next_run_at,
    }
    evaluation = policy.evaluate("schedule_task", RiskLevel.R2_RECOVERABLE_CHANGE, exact_args)
    token = args.get("approval_token")
    if token is not None:
        token = require_text(token, "approval_token", 64)

    if evaluation.decision == PolicyDecision.DENY:
        return {"success": False, "error": "POLICY_DENIED", "output": evaluation.reason}

    if evaluation.decision == PolicyDecision.REQUIRE_CONFIRMATION:
        valid = bool(token) and approvals.verify_and_consume(
            token=str(token),
            tool_name="schedule_task",
            args=exact_args,
            plan_id="direct-scheduler",
            task_id="schedule-task",
            workspace=workspace,
        )
        if not valid:
            request = approvals.request_approval(
                tool_name="schedule_task",
                risk_level=RiskLevel.R2_RECOVERABLE_CHANGE,
                args=exact_args,
                reason=evaluation.reason,
                plan_id="direct-scheduler",
                task_id="schedule-task",
                workspace=workspace,
            )
            audit.log(
                correlation_id=str(uuid.uuid4()),
                actor="jarvis-agent",
                tool_name="schedule_task",
                risk_level="R2",
                policy_decision=PolicyDecision.REQUIRE_CONFIRMATION.value,
                args={"task_id": task_id, "workspace": workspace, "action_type": action_type},
                status="PENDING_CONFIRMATION",
            )
            return {
                "success": False,
                "requires_approval": True,
                "approval_token": request.token,
                "output": "Agendar esta tarefa exige sua confirmação explícita.",
            }

    saved = manager.schedule_task(**exact_args)
    audit.log(
        correlation_id=str(uuid.uuid4()),
        actor="jarvis-agent",
        tool_name="schedule_task",
        risk_level="R2",
        policy_decision=PolicyDecision.ALLOW.value,
        args={"task_id": task_id, "workspace": workspace, "action_type": action_type},
        status="SUCCESS" if saved else "REJECTED",
    )
    return {"success": bool(saved), "task_id": task_id, "workspace": workspace}


def run_skill(skill_id: str, args: dict[str, Any], workspace: str) -> dict[str, Any]:
    result = dispatcher.dispatch(
        skill_id, args, make_context(workspace, task_id="direct-" + skill_id, plan_id="direct-skill")
    )
    return serialize_skill(result)


def execute_plan(args: dict[str, Any]) -> dict[str, Any]:
    objective = require_text(args.get("objective"), "objective", 500)
    workspace = require_workspace(args.get("workspace"))
    raw_tasks = args.get("tasks")
    if not isinstance(raw_tasks, list) or not 1 <= len(raw_tasks) <= MAX_PLAN_TASKS:
        raise ValueError("O plano deve conter entre 1 e 10 tarefas.")

    tasks: list[TaskDefinition] = []
    ids: set[str] = set()
    for index, item in enumerate(raw_tasks, start=1):
        if not isinstance(item, dict):
            raise TypeError("Cada tarefa deve ser um objeto.")
        task_id = require_text(item.get("task_id", "task_" + str(index)), "task_id", 64)
        skill_id = require_text(item.get("skill_id"), "skill_id", 64)
        description = require_text(item.get("description"), "description", 180)
        task_input = item.get("input", {})
        dependencies = item.get("dependencies", [])
        if task_id in ids:
            raise ValueError("task_id duplicado: " + task_id)
        if skill_id not in ALLOWED_SKILLS:
            raise ValueError("Skill não permitida: " + skill_id)
        if skill_id in {"query_memory", "search_file"}:
            ensure_cloud_memory_access(workspace, objective)
        if not isinstance(task_input, dict) or len(task_input) > 20:
            raise ValueError("Input inválido ou grande demais.")
        if not isinstance(dependencies, list) or len(dependencies) > MAX_PLAN_TASKS:
            raise ValueError("Dependências inválidas.")
        if any(not isinstance(dep, str) for dep in dependencies):
            raise ValueError("Dependência precisa ser texto.")
        ids.add(task_id)
        tasks.append(TaskDefinition(
            task_id=task_id, skill_id=skill_id, description=description,
            input=task_input, dependencies=dependencies,
        ))

    plan = PlanDefinition.create(
        session_id="jarvis-agent", correlation_id=str(uuid.uuid4()),
        workspace=workspace, objective=objective, tasks=tasks,
        execution_policy="stop_on_failure",
    )
    order = planner.validator.validate_plan(plan)
    result = execution.execute_plan(plan)
    return {
        "plan_id": result.plan_id, "status": result.status.value,
        "execution_order": order, "completed_tasks": result.completed_tasks,
        "failed_tasks": result.failed_tasks, "skipped_tasks": result.skipped_tasks,
        "pending_approval_task": result.pending_approval_task,
        "approval_token": result.confirmation_token, "output": result.output_summary,
        "error": result.error,
    }


def dispatch(action: str, args: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(args, dict):
        raise TypeError("args precisa ser um objeto.")
    if action == "health":
        return {"status": "ready", "db_path": str(DB_PATH),
                "schema_version": manager.CURRENT_SCHEMA_VERSION,
                "workspaces": sorted(VALID_WORKSPACES), "skills": sorted(ALLOWED_SKILLS),
                "home_assistant": {
                    "enabled": bool(home_assistant_metadata.get("enabled")),
                    "configured": bool(home_assistant_metadata.get("configured")),
                }}
    if action == "memory_context":
        return memory_context(args)
    if action == "record_turn":
        manager.record_turn(
            session_id=require_text(args.get("session_id"), "session_id", 100),
            role=require_text(args.get("role"), "role", 16),
            content=require_text(args.get("content"), "content", MAX_TEXT_LENGTH),
            workspace=require_workspace(args.get("workspace")),
        )
        return {"recorded": True}
    if action == "memory_search":
        return memory_search(args)
    if action == "find_learned_lessons":
        return find_learned_lessons(args)
    if action == "record_learned_lesson":
        return record_learned_lesson(args)
    if action == "list_scheduled_tasks":
        return list_scheduled_tasks_action(args)
    if action == "schedule_task":
        return schedule_task_action(args)
    if action == "memory_list":
        return memory_list(args)
    if action == "memory_stats":
        return memory_stats(args)
    if action == "memory_backup":
        return manager.backup_database()
    if action == "memory_save":
        return memory_save(args)
    if action == "memory_delete":
        return memory_delete(args)
    if action == "recent_history":
        workspace = require_workspace(args.get("workspace"))
        ensure_cloud_memory_access(workspace)
        limit = max(1, min(int(args.get("limit", 8)), 20))
        with manager._get_connection() as conn:
            rows = conn.execute(
                "SELECT role, content, timestamp FROM conversation_turns WHERE workspace = ? ORDER BY id DESC LIMIT ?",
                (workspace, limit),
            ).fetchall()
        items = []
        for row in reversed(rows):
            content = row["content"]
            if manager.contains_sensitive_data(content):
                content = "[REDACTED_SENSITIVE_CONTENT]"
            items.append({"role": row["role"], "content": content, "timestamp": row["timestamp"]})
        return {"workspace": workspace, "count": len(items), "items": items}
    if action == "workspace_list":
        return {"workspaces": sorted(VALID_WORKSPACES)}
    if action == "system_info":
        return run_skill("system_info", {}, require_workspace(args.get("workspace")))
    if action == "open_app":
        return run_skill("open_app", {"target": require_text(args.get("target"), "target", 80)},
                         require_workspace(args.get("workspace")))
    if action == "search_file":
        workspace = require_workspace(args.get("workspace"))
        ensure_cloud_memory_access(workspace)
        skill_args = {"filename": require_text(args.get("filename"), "filename", 200)}
        if args.get("folder") is not None:
            skill_args["folder"] = require_text(args["folder"], "folder", 500)
        return run_skill("search_file", skill_args, workspace)
    if action == "home_assistant_status":
        return home_assistant_status()
    if action == "home_assistant_entities":
        return home_assistant_entities(args)
    if action == "home_assistant_websocket_discover":
        return home_assistant_websocket_discover(args)
    if action == "home_assistant_entity_state":
        return home_assistant_entity_state(args)
    if action == "home_assistant_control":
        if home_assistant_client is None or not home_assistant_client.is_configured:
            return {"success": False, "error": "HOME_ASSISTANT_NOT_CONFIGURED",
                    "output": "Home Assistant está habilitado, mas a credencial não está disponível no Windows Credential Manager."}
        workspace = require_workspace(args.get("workspace"))
        skill_args = {
            "action": require_text(args.get("action"), "action", 32),
            "target": require_text(args.get("target"), "target", 120),
        }
        token = args.get("approval_token")
        if token is not None:
            token = require_text(token, "approval_token", 64)
        return serialize_skill(dispatcher.dispatch(
            "home_assistant_control", skill_args,
            make_context(workspace, token, "direct-home-assistant", "home-assistant-control"),
        ))
    if action == "execute_plan":
        return execute_plan(args)
    if action == "approve_plan":
        result = execution.resume_plan_with_approval(
            require_text(args.get("plan_id"), "plan_id", 80),
            require_text(args.get("task_id"), "task_id", 64),
            require_text(args.get("approval_token"), "approval_token", 64),
        )
        return {"plan_id": result.plan_id, "status": result.status.value,
                "completed_tasks": result.completed_tasks, "failed_tasks": result.failed_tasks,
                "skipped_tasks": result.skipped_tasks, "pending_approval_task": result.pending_approval_task,
                "approval_token": result.confirmation_token, "output": result.output_summary, "error": result.error}
    if action == "plan_status":
        plan_id = require_text(args.get("plan_id"), "plan_id", 80)
        state = manager.get_plan_state(plan_id)
        return {"found": bool(state), "plan": state}
    if action == "cancel_plan":
        plan_id = require_text(args.get("plan_id"), "plan_id", 80)
        return {"cancelled": execution.cancel_plan(plan_id), "plan_id": plan_id}
    if action == "audit_summary":
        limit = max(1, min(int(args.get("limit", 20)), 100))
        return {"records": [
            {"timestamp": r.timestamp, "correlation_id": r.correlation_id,
             "tool_name": r.tool_name, "risk_level": r.risk_level,
             "decision": r.policy_decision, "status": r.status,
             "duration_ms": r.duration_ms, "error": r.error}
            for r in audit.get_records(limit)
        ]}
    if action == "classify_intent":
        c = orchestrator.classifier.classify(require_text(args.get("query"), "query", 2000))
        return {"intent": c.intent.value, "confidence": c.confidence, "requires_tool": c.requires_tool,
                "metadata": c.metadata, "latency_ms": c.latency_ms}
    raise ValueError("Operação desconhecida: " + action)


def main() -> int:
    for raw in sys.stdin:
        if not raw.strip():
            continue
        request_id = None
        try:
            request = json.loads(raw)
            request_id = request.get("id")
            action = require_text(request.get("action"), "action", 64)
            response = {"id": request_id, "ok": True, "result": dispatch(action, request.get("args", {}))}
        except Exception as exc:
            LOGGER.exception("Falha ao processar operação do worker.")
            response = {"id": request_id, "ok": False,
                        "error": {"type": type(exc).__name__, "message": str(exc)[:500]}}
        try:
            sys.stdout.write(json.dumps(response, ensure_ascii=False, default=str) + "\n")
            sys.stdout.flush()
        except (BrokenPipeError, OSError):
            return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
