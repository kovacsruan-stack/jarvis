"""Definições e validação de schemas tipados para ferramentas do JARVIS 2.0."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any


class SchemaValidationError(Exception):
    """Lançada quando os argumentos da ferramenta não atendem ao schema."""
    pass


@dataclass(frozen=True)
class ParameterSchema:
    name: str
    type_: type
    required: bool = True
    default: Any = None
    description: str = ""
    allowed_values: list[Any] | None = None


@dataclass(frozen=True)
class ToolSchema:
    name: str
    description: str
    parameters: list[ParameterSchema] = field(default_factory=list)

    def validate(self, args: dict[str, Any]) -> dict[str, Any]:
        """Valida e normaliza os argumentos fornecidos contra o schema."""
        validated: dict[str, Any] = {}
        param_map = {p.name: p for p in self.parameters}

        # Checa campos obrigatórios e tipos
        for p in self.parameters:
            if p.name not in args:
                if p.required:
                    raise SchemaValidationError(f"Parâmetro obrigatório ausente: '{p.name}'")
                validated[p.name] = p.default
            else:
                val = args[p.name]
                if val is not None and not isinstance(val, p.type_):
                    try:
                        val = p.type_(val)
                    except (ValueError, TypeError):
                        raise SchemaValidationError(
                            f"Tipo inválido para '{p.name}': esperado {p.type_.__name__}, recebido {type(val).__name__}"
                        )
                if p.allowed_values is not None and val not in p.allowed_values:
                    raise SchemaValidationError(
                        f"Valor inválido para '{p.name}': {val!r}. Valores permitidos: {p.allowed_values}"
                    )
                validated[p.name] = val

        # Rejeita argumentos desconhecidos
        for k in args:
            if k not in param_map:
                raise SchemaValidationError(f"Parâmetro desconhecido não autorizado pelo schema: '{k}'")

        return validated
