"""
Testes automatizados de Segurança e Hardening da Sprint 3.
Valida:
1. Vinculação estrita de tokens de aprovação (anti-replay e spoofing de contexto).
2. Política de Privacidade: isolamento local obrigatório para workspaces confidenciais.
3. Rejeição estrita de workspaces inválidos (InvalidWorkspaceError).
"""

import pytest
import tempfile
import shutil
from pathlib import Path

from jarvis.tools_engine.approval_service import ApprovalService
from jarvis.tools_engine.audit import AuditLog
from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.security.privacy_policy import PrivacyPolicy
from jarvis.memory.database import MemoryManager, InvalidWorkspaceError


@pytest.fixture
def sec_env():
    temp_dir = tempfile.mkdtemp()
    audit_path = Path(temp_dir) / "sec_audit.jsonl"
    db_path = Path(temp_dir) / "sec_mem.db"

    audit_log = AuditLog(log_file=audit_path)
    approval_svc = ApprovalService(default_ttl_sec=60)
    mem_mgr = MemoryManager(db_path=db_path)

    yield {
        "approval_svc": approval_svc,
        "audit_log": audit_log,
        "db": mem_mgr,
        "mem_mgr": mem_mgr,
        "temp_dir": temp_dir,
    }

    shutil.rmtree(temp_dir, ignore_errors=True)


def test_approval_token_strict_context_binding(sec_env):
    approval_svc: ApprovalService = sec_env["approval_svc"]

    req = approval_svc.request_approval(
        tool_name="critical_action",
        risk_level=RiskLevel.R3_EXTERNAL_SENSITIVE,
        args={"target": "production_server", "action": "restart"},
        reason="Manutenção programada",
        plan_id="plan-alpha",
        task_id="task-001",
        workspace="personal",
    )

    token = req.token

    # 1. Tentativa de reutilizar para outro workspace deve falhar
    valid_ws = approval_svc.verify_and_consume(
        token=token,
        tool_name="critical_action",
        args={"target": "production_server", "action": "restart"},
        workspace="treinador_ruan",
        plan_id="plan-alpha",
        task_id="task-001",
    )
    assert valid_ws is False

    # 2. Tentativa de reutilizar para outro plano/tarefa
    valid_task = approval_svc.verify_and_consume(
        token=token,
        tool_name="critical_action",
        args={"target": "production_server", "action": "restart"},
        workspace="personal",
        plan_id="plan-beta",
        task_id="task-002",
    )
    assert valid_task is False

    # 3. Tentativa de adulterar argumentos (tampering)
    valid_args = approval_svc.verify_and_consume(
        token=token,
        tool_name="critical_action",
        args={"target": "other_server", "action": "restart"},
        workspace="personal",
        plan_id="plan-alpha",
        task_id="task-001",
    )
    assert valid_args is False

    # 4. Validação correta com os parâmetros exatos deve consumir com sucesso
    valid = approval_svc.verify_and_consume(
        token=token,
        tool_name="critical_action",
        args={"target": "production_server", "action": "restart"},
        workspace="personal",
        plan_id="plan-alpha",
        task_id="task-001",
    )
    assert valid is True

    # 5. Tentativa de reutilizar após consumo (single-use) deve ser rejeitada
    valid_reuse = approval_svc.verify_and_consume(
        token=token,
        tool_name="critical_action",
        args={"target": "production_server", "action": "restart"},
        workspace="personal",
        plan_id="plan-alpha",
        task_id="task-001",
    )
    assert valid_reuse is False


def test_privacy_policy_cloud_restriction():
    # Workspaces confidenciais
    assert PrivacyPolicy.is_cloud_allowed("treinador_ruan") is False
    assert PrivacyPolicy.is_cloud_allowed("studio_rk") is False

    # Workspaces padrão
    assert PrivacyPolicy.is_cloud_allowed("personal") is True
    assert PrivacyPolicy.is_cloud_allowed("development") is True

    # Rejeição de workspace desconhecido na política
    assert PrivacyPolicy.is_cloud_allowed("unknown_workspace") is False


def test_invalid_workspace_rejection(sec_env):
    mem_mgr: MemoryManager = sec_env["mem_mgr"]

    # Deve lançar InvalidWorkspaceError e NUNCA fazer fallback silencioso
    with pytest.raises(InvalidWorkspaceError):
        mem_mgr.validate_workspace("hack_workspace", allow_default=False)

    with pytest.raises(InvalidWorkspaceError):
        mem_mgr.remember("chave", "valor", workspace="malicious_ws")

    with pytest.raises(InvalidWorkspaceError):
        mem_mgr.search_memories("termo", workspace="invalid_ws")
