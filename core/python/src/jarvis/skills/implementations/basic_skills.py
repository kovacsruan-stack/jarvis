"""Implementações Iniciais das 5 Skills Básicas do JARVIS 2.0.

1. SystemInfoSkill (system_info) - Consulta estado de CPU/RAM/Disco (R0)
2. OpenAppSkill (open_app) - Abertura de aplicativos permitidos na allowlist (R1)
3. QueryMemorySkill (query_memory) - Busca semântica de memórias no workspace ativo (R0)
4. SaveMemorySkill (save_memory) - Armazenamento de fatos/preferências com filtro de segurança (R2)
5. SearchFileSkill (search_file) - Busca segura de arquivos em diretórios autorizados (R1)
"""
from __future__ import annotations

from typing import Any

from jarvis.memory.service import MemoryService
from jarvis.skills.contracts import Skill, SkillExecutionContext, SkillResult
from jarvis.tools_engine.executor import ToolExecutor
from jarvis.tools_engine.policy_engine import RiskLevel
from jarvis.tools_engine.schemas import ParameterSchema, ToolSchema


class SystemInfoSkill(Skill):
    def __init__(self, tool_executor: ToolExecutor | None = None) -> None:
        self.tool_executor = tool_executor or ToolExecutor()

    @property
    def skill_id(self) -> str:
        return "system_info"

    @property
    def name(self) -> str:
        return "Informações do Sistema"

    @property
    def description(self) -> str:
        return "Consulta métricas de hardware: CPU, Memória RAM e espaço em disco."

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[],
        )

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R0_QUERY

    @property
    def idempotent(self) -> bool:
        return True

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        res = self.tool_executor.execute("system_status", correlation_id=context.correlation_id, actor=context.actor)
        return SkillResult(success=res.success, output=res.output, data=res.data, error=res.error)


class OpenAppSkill(Skill):
    def __init__(self, tool_executor: ToolExecutor | None = None) -> None:
        self.tool_executor = tool_executor or ToolExecutor()

    @property
    def skill_id(self) -> str:
        return "open_app"

    @property
    def name(self) -> str:
        return "Abrir Aplicação"

    @property
    def description(self) -> str:
        return "Abre aplicativos previamente autorizados pela allowlist do Windows."

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="target", type_=str, required=True, description="Nome do programa na allowlist"),
            ],
        )

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R1_REVERSIBLE_LOCAL

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        res = self.tool_executor.execute(
            "open_app",
            args=validated,
            correlation_id=context.correlation_id,
            actor=context.actor,
            confirmation_token=context.confirmation_token,
        )
        return SkillResult(
            success=res.success,
            output=res.output,
            data=res.data,
            error=res.error,
            requires_approval=res.requires_confirmation,
            confirmation_token=res.confirmation_token,
        )


class QueryMemorySkill(Skill):
    def __init__(self, memory_service: MemoryService | None = None) -> None:
        self.memory_service = memory_service or MemoryService()

    @property
    def skill_id(self) -> str:
        return "query_memory"

    @property
    def name(self) -> str:
        return "Consultar Memória"

    @property
    def description(self) -> str:
        return "Recupera fatos, decisões ou preferências do workspace ativo."

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="query", type_=str, required=True, description="Termo de busca na memória"),
                ParameterSchema(name="category", type_=str, required=False, default=None, description="Categoria opcional"),
            ],
        )

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R0_QUERY

    @property
    def idempotent(self) -> bool:
        return True

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        query = validated["query"]
        category = validated.get("category")
        ws = context.workspace or self.memory_service.active_workspace

        results = self.memory_service.manager.search_memories(query, category=category, workspace=ws, limit=5)
        if not results:
            return SkillResult(success=True, output=f"Nenhum registro correspondente no workspace '{ws}'.", data={"items": []})

        safe_results = []
        for item in results:
            value = str(item.get("value", ""))
            safe_item = dict(item)
            if self.memory_service.manager.contains_sensitive_data(value):
                safe_item["value"] = "[REDACTED_SENSITIVE_CONTENT]"
            safe_results.append(safe_item)

        lines = [f"Encontrei {len(safe_results)} memória(s) no workspace '{ws}':"]
        for item in safe_results:
            lines.append(f"- [{item['category'].upper()}] {item['key']}: {item['value']}")

        return SkillResult(success=True, output="\n".join(lines), data={"items": safe_results})


class SaveMemorySkill(Skill):
    def __init__(self, memory_service: MemoryService | None = None) -> None:
        self.memory_service = memory_service or MemoryService()

    @property
    def skill_id(self) -> str:
        return "save_memory"

    @property
    def name(self) -> str:
        return "Salvar Memória"

    @property
    def description(self) -> str:
        return "Registra um fato, nota ou preferência no workspace ativo."

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="key", type_=str, required=True, description="Identificador da memória"),
                ParameterSchema(name="value", type_=str, required=True, description="Conteúdo textual a memorizar"),
                ParameterSchema(name="category", type_=str, required=False, default="fact", description="Categoria"),
                ParameterSchema(name="importance", type_=int, required=False, default=5, description="Prioridade da memória de 1 a 10"),
            ],
        )

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R2_RECOVERABLE_CHANGE

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        ws = context.workspace or self.memory_service.active_workspace

        if self.memory_service.manager.contains_sensitive_data(validated["value"]):
            return SkillResult(success=False, output="Bloqueado: o conteúdo contém dados sensíveis proibidos.", error="SENSITIVE_DATA_BLOCKED")

        ok = self.memory_service.manager.remember(
            key=validated["key"],
            value=validated["value"],
            category=validated.get("category", "fact"),
            workspace=ws,
            is_permanent=True,
            is_explicit=True,
            importance=validated.get("importance", 5),
        )
        if ok:
            return SkillResult(success=True, output=f"Informação registrada com sucesso no workspace '{ws}'.")
        return SkillResult(success=False, output="Falha ao gravar memória.", error="STORAGE_FAILED")


class SearchFileSkill(Skill):
    def __init__(self, tool_executor: ToolExecutor | None = None) -> None:
        self.tool_executor = tool_executor or ToolExecutor()

    @property
    def skill_id(self) -> str:
        return "search_file"

    @property
    def name(self) -> str:
        return "Buscar Arquivo"

    @property
    def description(self) -> str:
        return "Pesquisa arquivos confinados nas pastas aprovadas da sandbox do usuário."

    @property
    def input_schema(self) -> ToolSchema:
        return ToolSchema(
            name=self.skill_id,
            description=self.description,
            parameters=[
                ParameterSchema(name="filename", type_=str, required=True, description="Nome ou parte do nome do arquivo"),
                ParameterSchema(name="folder", type_=str, required=False, default=None, description="Pasta raiz opcional"),
            ],
        )

    @property
    def risk_level(self) -> RiskLevel:
        return RiskLevel.R1_REVERSIBLE_LOCAL

    @property
    def idempotent(self) -> bool:
        return True

    def execute(self, args: dict[str, Any], context: SkillExecutionContext) -> SkillResult:
        validated = self.validate_input(args)
        res = self.tool_executor.execute("search_file", args=validated, correlation_id=context.correlation_id, actor=context.actor)
        return SkillResult(success=res.success, output=res.output, data=res.data, error=res.error)
