"""Serviço de Memória e Comandos Naturais do JARVIS 2.0.

Responsabilidades:
- Fornecer API de alto nível para persistência e recuperação semântica de memórias.
- Tratar comandos naturais em português brasileiro:
  * "Lembre-se que..."
  * "O que você sabe sobre mim?"
  * "O que você sabe sobre meu projeto?"
  * "O que conversamos recentemente?"
  * "Esqueça essa informação"
  * "Atualize minha preferência"
- Garantir isolamento de Workspaces e proteção de dados sensíveis.
- Evitar armazenamento indiscriminado de diálogos como fatos permanentes.
"""
from __future__ import annotations

import logging
import re
from typing import Any

from jarvis.intelligence.intent.classifier import IntentClassification, IntentType
from jarvis.memory.database import InvalidWorkspaceError, MemoryManager, VALID_WORKSPACES

LOGGER = logging.getLogger(__name__)


def _generate_memory_key(text: str, prefix: str = "fact") -> str:
    """Gera chave estável e limpa a partir do texto do usuário."""
    clean = re.sub(r"[^\w\s]", "", text.lower())
    words = [w for w in clean.split() if len(w) > 2 and w not in {"que", "com", "para", "meu", "minha", "uma", "uns"}]
    slug = "_".join(words[:4]) if words else "geral"
    return f"{prefix}_{slug}"


class MemoryService:
    def __init__(self, manager: MemoryManager | None = None, default_workspace: str = "personal") -> None:
        self.manager = manager or MemoryManager()
        self.active_workspace = self.manager.normalize_workspace(default_workspace)

    def set_active_workspace(self, workspace: str) -> str:
        """Altera o workspace ativo da sessão, rejeitando workspaces inválidos."""
        clean = self.manager.validate_workspace(workspace, allow_default=False)
        self.active_workspace = clean
        LOGGER.info("Workspace ativo alterado para: %s", self.active_workspace)
        return self.active_workspace

    def handle_natural_memory_command(
        self,
        classification: IntentClassification,
        workspace: str | None = None,
    ) -> str:
        """Processa comando natural de memória classificado pelo IntentClassifier."""
        ws = self.manager.normalize_workspace(workspace or self.active_workspace)

        if classification.intent == IntentType.WORKSPACE_SWITCH:
            target_ws = classification.metadata.get("target_workspace", "personal")
            try:
                new_ws = self.set_active_workspace(target_ws)
                return f"Workspace alterado para '{new_ws}'. As memórias e o contexto agora estão isolados neste escopo."
            except InvalidWorkspaceError as e:
                return f"Não foi possível alterar o workspace: {e}"

        if classification.intent == IntentType.MEMORY_STORE:
            fact = classification.metadata.get("fact", "").strip()
            if not fact:
                return "Não identifiquei qual informação devo memorizar. Poderia repetir?"

            # Categorização preliminar
            category = "preference" if any(w in fact.lower() for w in ("prefiro", "gosto", "preferencia", "favorito")) else "fact"
            key = _generate_memory_key(fact, prefix=category)

            # Verifica sensibilidade
            if self.manager.contains_sensitive_data(fact):
                return "Por diretrizes de segurança e privacidade, não posso armazenar senhas, tokens ou dados confidenciais."

            success = self.manager.remember(
                key=key,
                value=fact,
                category=category,
                workspace=ws,
                is_permanent=True,
                is_explicit=True,
            )
            if success:
                return f"Compreendido. Memorizei esta informação em seu perfil no workspace '{ws}': \"{fact}\"."
            return "Não foi possível memorizar esta informação devido a uma restrição de segurança."

        if classification.intent == IntentType.MEMORY_QUERY:
            scope = classification.metadata.get("scope")

            if scope == "user_profile":
                items = self.manager.list_memories(category="preference", workspace=ws, limit=10)
                if not items:
                    # Tenta fatos gerais
                    items = self.manager.list_memories(category="fact", workspace=ws, limit=10)

                if not items:
                    return f"Ainda não tenho informações ou preferências salvas sobre você no workspace '{ws}'."

                lines = [f"Aqui está o que sei sobre você no workspace '{ws}':"]
                for it in items:
                    lines.append(f"- {it['value']}")
                return "\n".join(lines)

            if scope == "projects":
                items = self.manager.list_memories(category="project", workspace=ws, limit=10)
                if not items:
                    return f"Não encontrei registros ou decisões salvas sobre projetos no workspace '{ws}'."
                lines = [f"Informações registradas sobre projetos no workspace '{ws}':"]
                for it in items:
                    lines.append(f"- [{it['key']}]: {it['value']}")
                return "\n".join(lines)

            if scope == "recent_history":
                turns = self.manager.get_recent_turns(session_id="", limit=6, workspace=ws)
                if not turns:
                    # Se session_id vazia, busca os últimos turns registrados em geral
                    with self.manager._get_connection() as conn:
                        cur = conn.cursor()
                        cur.execute(
                            "SELECT role, content FROM conversation_turns WHERE workspace = ? ORDER BY id DESC LIMIT 6",
                            (ws,),
                        )
                        rows = cur.fetchall()
                        turns = [{"role": r["role"], "content": r["content"]} for r in reversed(rows)]

                if not turns:
                    return f"Não há histórico de conversas recente registrado no workspace '{ws}'."

                lines = ["Recentemente conversamos sobre:"]
                for t in turns[-4:]:
                    role = "Você" if t["role"] == "user" else "JARVIS"
                    lines.append(f"• {role}: \"{t['content']}\"")
                return "\n".join(lines)

        if classification.intent == IntentType.MEMORY_DELETE:
            raw = classification.raw_query.casefold()
            memories = self.manager.list_memories(workspace=ws, limit=100)
            if not memories:
                return f"N\u00e3o h\u00e1 mem\u00f3rias armazenadas no workspace '{ws}' para excluir."

            # Delete only when the user explicitly identifies a stored memory key.
            matches = []
            for memory in memories:
                key_terms = [term for term in memory["key"].split("_") if len(term) > 3]
                if key_terms and any(term in raw for term in key_terms):
                    matches.append(memory)

            if len(matches) == 1:
                memory = matches[0]
                if self.manager.forget(memory["key"], workspace=ws):
                    return f"A mem\u00f3ria referente a '{memory['value']}' foi exclu\u00edda com sucesso."
                return "N\u00e3o foi poss\u00edvel excluir a mem\u00f3ria solicitada."

            if len(matches) > 1:
                labels = "; ".join(memory["key"] for memory in matches[:5])
                return f"Encontrei mais de uma mem\u00f3ria correspondente ({labels}). Especifique qual deseja excluir."

            return "Qual informa\u00e7\u00e3o deseja excluir? Informe o assunto ou a chave da mem\u00f3ria. Nenhuma mem\u00f3ria foi removida."

        if classification.intent == IntentType.MEMORY_UPDATE:
            content = classification.metadata.get("content", "").strip()
            if not content:
                return "Qual preferência você deseja atualizar? Por favor, informe o novo detalhe."

            if self.manager.contains_sensitive_data(content):
                return "A atualização contém informações sensíveis e não pôde ser salva."

            key = _generate_memory_key(content, prefix="preference")
            self.manager.remember(
                key=key,
                value=content,
                category="preference",
                workspace=ws,
                is_permanent=True,
                is_explicit=True,
            )
            return f"Sua preferência foi atualizada com sucesso no workspace '{ws}': \"{content}\"."

        return "Comando de memória não compreendido."
