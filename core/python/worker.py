from __future__ import annotations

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
from jarvis.memory.database import VALID_WORKSPACES, MemoryManager
from jarvis.memory.service import MemoryService
from jarvis.planning.plan_models import PlanDefinition, TaskDefinition
from jarvis.planning.planner import HierarchicalPlanner
from jarvis.security.privacy_policy import PrivacyPolicy
from jarvis.skills.contracts import SkillExecutionContext
from jarvis.skills.dispatcher import SkillDispatcher
from jarvis.skills.implementations import (
    OpenAppSkill,
    QueryMemorySkill,
    SaveMemorySkill,
    SearchFileSkill,
    SystemInfoSkill,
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
    CONTENT_KEYS: ClassVar[frozenset[str]] = frozenset({"value", "content", "query", "objective", "description", "folder", "path"})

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
registry = SkillRegistry()
registry.register(SystemInfoSkill(tool_executor))
registry.register(OpenAppSkill(tool_executor))
registry.register(QueryMemorySkill(memory))
registry.register(SaveMemorySkill(memory))
registry.register(SearchFileSkill(tool_executor))
dispatcher = SkillDispatcher(registry=registry, policy_engine=policy, approval_service=approvals, audit_log=audit)
execution = ExecutionManager(dispatcher=dispatcher, memory_manager=manager)
planner = HierarchicalPlanner(skill_registry=registry, router=None)
orchestrator = ApplicationOrchestrator(
    router=None, memory_service=memory, intent_classifier=IntentClassifier(),
    tool_executor=tool_executor, privacy_policy=PrivacyPolicy(),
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


def memory_search(args: dict[str, Any]) -> dict[str, Any]:
    query = require_text(args.get("query"), "query", 500)
    workspace = require_workspace(args.get("workspace"))
    category = args.get("category")
    if category is not None:
        category = require_text(category, "category", 40).casefold()
    rows = manager.search_memories(query, category=category, workspace=workspace, limit=10)
    return {"workspace": workspace, "count": len(rows), "items": rows}


def memory_context(args: dict[str, Any]) -> dict[str, Any]:
    query = require_text(args.get("query"), "query", 2000)
    workspace = require_workspace(args.get("workspace"))
    return {"workspace": workspace, "context": manager.build_prompt_context(query, workspace=workspace)}


def memory_save(args: dict[str, Any]) -> dict[str, Any]:
    key = require_text(args.get("key"), "key", 120).casefold()
    value = require_text(args.get("value"), "value", 2000)
    category = require_text(args.get("category", "fact"), "category", 40).casefold()
    workspace = require_workspace(args.get("workspace"))
    token = args.get("approval_token")
    if token is not None:
        token = require_text(token, "approval_token", 64)
    if manager.contains_sensitive_data(value):
        return {"success": False, "error": "SENSITIVE_DATA_BLOCKED",
                "output": "Bloqueado: o conteúdo contém dados sensíveis."}
    return serialize_skill(dispatcher.dispatch(
        "save_memory", {"key": key, "value": value, "category": category},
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
                "workspaces": sorted(VALID_WORKSPACES), "skills": sorted(ALLOWED_SKILLS)}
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
    if action == "memory_save":
        return memory_save(args)
    if action == "memory_delete":
        return memory_delete(args)
    if action == "recent_history":
        workspace = require_workspace(args.get("workspace"))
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
        skill_args = {"filename": require_text(args.get("filename"), "filename", 200)}
        if args.get("folder") is not None:
            skill_args["folder"] = require_text(args["folder"], "folder", 500)
        return run_skill("search_file", skill_args, require_workspace(args.get("workspace")))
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
