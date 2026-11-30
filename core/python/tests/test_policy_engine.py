"""Testes automatizados de segurança para o Motor de Políticas e Execução de Ferramentas (JARVIS 2.0).

Verifica:
1. R0 e R1 permitidos dentro de escopo.
2. Bloqueio de executáveis perigosos (cmd, powershell, format, etc).
3. Bloqueio de path traversal e acesso fora da sandbox.
4. R3 requer confirmação explícita.
5. R4 bloqueado por padrão.
6. Validação e rejeição por ToolSchema.
7. Geração, uso único e expiração de tokens de aprovação (ApprovalService).
8. Sanitização de credenciais, chaves de API e senhas no AuditLog.
9. Execução coordenada pelo ToolExecutor com controle de timeouts.
"""
from __future__ import annotations

import time
from pathlib import Path

import pytest

from jarvis.tools_engine import (
    ApprovalService,
    AuditLog,
    PolicyDecision,
    PolicyEngine,
    RiskLevel,
    SchemaValidationError,
    ToolDefinition,
    ToolExecutor,
    ToolRegistry,
    ToolResult,
    ToolSchema,
    ParameterSchema,
    sanitize_dict,
)


def test_r0_and_r1_allowed_within_scope() -> None:
    engine = PolicyEngine()
    
    # R0 Consulta simples permitida
    eval_r0 = engine.evaluate("system_status", RiskLevel.R0_QUERY, {})
    assert eval_r0.decision == PolicyDecision.ALLOW

    # R1 Aplicação na allowlist permitida
    eval_r1 = engine.evaluate("open_app", RiskLevel.R1_REVERSIBLE_LOCAL, {"target": "chrome"})
    assert eval_r1.decision == PolicyDecision.ALLOW

    eval_r1_calc = engine.evaluate("open_app", RiskLevel.R1_REVERSIBLE_LOCAL, {"target": "calc"})
    assert eval_r1_calc.decision == PolicyDecision.ALLOW


def test_unauthorized_apps_denied() -> None:
    engine = PolicyEngine()

    dangerous_apps = ["cmd.exe", "powershell", "bash", "format.com", "regedit", "mimikatz"]
    for app in dangerous_apps:
        res = engine.evaluate("open_app", RiskLevel.R1_REVERSIBLE_LOCAL, {"target": app})
        assert res.decision == PolicyDecision.DENY
        assert "não está presente na lista" in res.reason


def test_path_traversal_and_sandbox_denied(tmp_path: Path) -> None:
    sandbox_root = tmp_path / "sandbox"
    sandbox_root.mkdir()
    engine = PolicyEngine(allowed_directories=[sandbox_root])

    # 1. Caminho dentro da sandbox: permitido
    safe_file = sandbox_root / "documento.txt"
    safe_file.write_text("ok")
    assert engine.is_path_confined(safe_file)
    eval_safe = engine.evaluate("read_file", RiskLevel.R1_REVERSIBLE_LOCAL, {"path": str(safe_file)})
    assert eval_safe.decision == PolicyDecision.ALLOW

    # 2. Path traversal para fora: negado
    traversal_path = sandbox_root / ".." / "system.dll"
    assert not engine.is_path_confined(traversal_path)
    eval_trav = engine.evaluate("read_file", RiskLevel.R1_REVERSIBLE_LOCAL, {"path": str(traversal_path)})
    assert eval_trav.decision == PolicyDecision.DENY
    assert "fora das pastas autorizadas" in eval_trav.reason

    # 3. Caminho do sistema operacional (C:\Windows): estritamente negado
    win_path = Path(r"C:\Windows\System32\cmd.exe")
    assert not engine.is_path_confined(win_path)
    eval_win = engine.evaluate("read_file", RiskLevel.R1_REVERSIBLE_LOCAL, {"path": str(win_path)})
    assert eval_win.decision == PolicyDecision.DENY


def test_explicit_windows_temp_sandbox_is_allowed_but_siblings_are_denied(tmp_path: Path) -> None:
    sandbox_root = tmp_path / "explicit-sandbox"
    sandbox_root.mkdir()
    engine = PolicyEngine(allowed_directories=[sandbox_root])

    safe_file = sandbox_root / "safe.txt"
    safe_file.write_text("safe", encoding="utf-8")
    assert engine.is_path_confined(safe_file)

    sibling_file = tmp_path / "outside.txt"
    sibling_file.write_text("outside", encoding="utf-8")
    assert not engine.is_path_confined(sibling_file)


def test_r3_requires_confirmation() -> None:
    engine = PolicyEngine()
    res = engine.evaluate("send_whatsapp_message", RiskLevel.R3_EXTERNAL_SENSITIVE, {"to": "5511999999999"})
    assert res.decision == PolicyDecision.REQUIRE_CONFIRMATION
    assert "confirmação explícita" in res.reason


def test_r4_destructive_blocked_by_default() -> None:
    engine = PolicyEngine()
    res = engine.evaluate("wipe_disk", RiskLevel.R4_DESTRUCTIVE_CRITICAL, {"target": "D:\\"})
    assert res.decision == PolicyDecision.DENY
    assert "bloqueadas por padrão" in res.reason


def test_schema_validation_strict() -> None:
    schema = ToolSchema(
        name="test_tool",
        description="Tool de teste",
        parameters=[
            ParameterSchema(name="count", type_=int, required=True),
            ParameterSchema(name="tag", type_=str, required=False, default="default_tag"),
        ],
    )

    # Argumentos válidos
    valid = schema.validate({"count": 5})
    assert valid == {"count": 5, "tag": "default_tag"}

    # Falta parâmetro obrigatório
    with pytest.raises(SchemaValidationError, match="obrigatório ausente"):
        schema.validate({})

    # Parâmetro desconhecido
    with pytest.raises(SchemaValidationError, match="não autorizado pelo schema"):
        schema.validate({"count": 2, "injected_param": "malicious"})


def test_approval_service_token_lifecycle() -> None:
    service = ApprovalService(default_ttl_sec=2.0)
    args = {"target": "user@example.com", "subject": "Oi"}
    
    req = service.request_approval("send_email", RiskLevel.R3_EXTERNAL_SENSITIVE, args, "Envio externo")
    token = req.token
    assert len(token) >= 6

    # 1. Falha com argumentos divergentes
    tampered_args = {"target": "evil@example.com", "subject": "Oi"}
    assert not service.verify_and_consume(token, "send_email", tampered_args)

    # 2. Sucesso com argumentos corretos (single-use)
    assert service.verify_and_consume(token, "send_email", args)

    # 3. Falha no segundo consumo (token já consumido)
    assert not service.verify_and_consume(token, "send_email", args)

    # 4. Expiração
    req_exp = service.request_approval("send_email", RiskLevel.R3_EXTERNAL_SENSITIVE, args, "Envio", timeout_sec=0.05)
    time.sleep(0.06)
    assert not service.verify_and_consume(req_exp.token, "send_email", args)


def test_scope_bound_approval_rejects_missing_or_mismatched_scope() -> None:
    service = ApprovalService()
    args = {"target": "production"}
    request = service.request_approval(
        "deploy", RiskLevel.R3_EXTERNAL_SENSITIVE, args, "deployment",
        plan_id="plan-1", task_id="task-1", workspace="development",
    )

    assert len(request.token) >= 32
    assert not service.verify_and_consume(request.token, "deploy", args)
    assert not service.verify_and_consume(
        request.token, "deploy", args,
        plan_id="plan-1", task_id="task-1", workspace="personal",
    )
    assert service.verify_and_consume(
        request.token, "deploy", args,
        plan_id="plan-1", task_id="task-1", workspace="development",
    )


def test_approval_request_copies_nested_arguments() -> None:
    service = ApprovalService()
    args = {"payload": {"target": "safe"}}
    request = service.request_approval("deploy", RiskLevel.R3_EXTERNAL_SENSITIVE, args, "deployment")
    args["payload"]["target"] = "tampered"

    assert not service.verify_and_consume(request.token, "deploy", args)
    assert service.verify_and_consume(request.token, "deploy", {"payload": {"target": "safe"}})


def test_audit_log_redacts_credentials(tmp_path: Path) -> None:
    audit_file = tmp_path / "audit.jsonl"
    audit = AuditLog(log_file=audit_file)

    sensitive_dict = {
        "user": "ruan",
        "password": "SuperSecretPassword123!",
        "api_key": "AIzaSySecretApiKey1234567890",
        "auth_token": "Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9",
        "safe_param": "dados_publicos",
    }

    sanitized = sanitize_dict(sensitive_dict)
    assert sanitized["user"] == "ruan"
    assert sanitized["safe_param"] == "dados_publicos"
    assert sanitized["password"] == "[REDACTED]"
    assert sanitized["api_key"] == "[REDACTED]"
    assert sanitized["auth_token"] == "[REDACTED]"

    rec = audit.log(
        correlation_id="trace-123",
        actor="assistant",
        tool_name="cloud_login",
        risk_level="R3",
        policy_decision="ALLOW",
        args=sensitive_dict,
        status="SUCCESS",
        duration_ms=45.2,
    )
    assert rec.sanitized_args["password"] == "[REDACTED]"
    assert rec.sanitized_args["api_key"] == "[REDACTED]"
    
    # Confirma que no arquivo JSONL também foi persistido redigido
    content = audit_file.read_text(encoding="utf-8")
    assert "SuperSecretPassword123!" not in content
    assert "AIzaSySecretApiKey1234567890" not in content
    assert "[REDACTED]" in content


def test_tool_executor_complete_flow() -> None:
    registry = ToolRegistry()
    policy = PolicyEngine()
    approval = ApprovalService()
    audit = AuditLog()
    executor = ToolExecutor(registry=registry, policy_engine=policy, approval_service=approval, audit_log=audit)

    # 1. R0 system_status executado com sucesso
    res_status = executor.execute("system_status")
    assert res_status.success
    assert res_status.decision == PolicyDecision.ALLOW
    assert res_status.duration_ms > 0

    # 2. Bloqueio de aplicação perigosa
    res_danger = executor.execute("open_app", {"target": "powershell.exe"})
    assert not res_danger.success
    assert res_danger.decision == PolicyDecision.DENY
    assert res_danger.error == "POLICY_DENIED"

    # 3. Ferramenta R3 com confirmação
    def sensitive_action(param: str) -> ToolResult:
        return ToolResult(success=True, output=f"Ação sensível concluída: {param}")

    registry.register(ToolDefinition(
        name="sensitive_action",
        description="Ação R3",
        permission="system",
        requires_confirmation=True,
        timeout_sec=5.0,
        handler=sensitive_action,
        risk_level=RiskLevel.R3_EXTERNAL_SENSITIVE,
        schema=ToolSchema(
            name="sensitive_action",
            description="Ação R3",
            parameters=[ParameterSchema(name="param", type_=str, required=True)],
        ),
    ))

    # Primeira execução sem token: solicita aprovação
    res_step1 = executor.execute("sensitive_action", {"param": "valor_importante"})
    assert not res_step1.success
    assert res_step1.requires_confirmation
    assert res_step1.confirmation_token is not None

    # Segunda execução com o token correto: executa com sucesso
    res_step2 = executor.execute(
        "sensitive_action",
        {"param": "valor_importante"},
        confirmation_token=res_step1.confirmation_token,
    )
    assert res_step2.success
    assert "Ação sensível concluída" in res_step2.output


def test_tool_executor_timeout_returns_without_waiting_for_handler() -> None:
    import threading

    registry = ToolRegistry()
    release_worker = threading.Event()

    def slow_handler() -> ToolResult:
        release_worker.wait(timeout=1.0)
        return ToolResult(success=True, output="finished")

    registry.register(ToolDefinition(
        name="slow_test_tool",
        description="slow handler for timeout test",
        permission="system",
        requires_confirmation=False,
        timeout_sec=0.05,
        handler=slow_handler,
        risk_level=RiskLevel.R0_QUERY,
        schema=ToolSchema(name="slow_test_tool", description="slow", parameters=[]),
    ))
    executor = ToolExecutor(registry=registry)
    started = time.perf_counter()
    result = executor.execute("slow_test_tool")
    elapsed = time.perf_counter() - started
    release_worker.set()

    assert not result.success
    assert result.error == "TIMEOUT"
    assert elapsed < 0.25


def test_gmail_is_an_allowed_browser_destination() -> None:
    engine = PolicyEngine()
    result = engine.evaluate("open_app", RiskLevel.R1_REVERSIBLE_LOCAL, {"target": "gmail"})
    assert result.decision == PolicyDecision.ALLOW
