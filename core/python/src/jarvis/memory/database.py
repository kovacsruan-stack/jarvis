"""Módulo de Memória Inteligente e Persistente do JARVIS 2.0 usando SQLite e FTS5.

Suporta:
- Esquema versionado com migrações automáticas (v1 -> v2)
- Modo WAL e transações seguras
- Busca semântica rápida via SQLite FTS5 (com fallback resiliente para LIKE)
- Isolamento estrito por Workspaces (personal, ads, development, treinador_ruan, studio_rk)
- Memória permanente e transitória (com expiração)
- Armazenamento de preferências, projetos, fatos e tarefas
- Histórico contextual de conversas
- Filtro estrito de privacidade (rejeição de senhas/tokens/segredos/CPFs)
"""
from __future__ import annotations

import datetime
import json
import logging
import re
import sqlite3
from pathlib import Path
from typing import Any

LOGGER = logging.getLogger(__name__)

DEFAULT_DB_PATH = Path(__file__).resolve().parents[3] / "data" / "jarvis_memory.db"

# Workspaces oficiais do JARVIS 2.0
VALID_WORKSPACES = frozenset({
    "personal",
    "ads",
    "development",
    "treinador_ruan",
    "studio_rk",
})
SENSITIVE_FIELD_PATTERN = re.compile(
    r"(?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|passwd|secret|authorization|credential)",
    re.IGNORECASE,
)


def _contains_sensitive_data(value: Any, depth: int = 0) -> bool:
    if depth > 8:
        return True
    if isinstance(value, dict):
        return any(
            SENSITIVE_FIELD_PATTERN.search(str(key)) is not None
            or _contains_sensitive_data(nested, depth + 1)
            for key, nested in value.items()
        )
    if isinstance(value, (list, tuple)):
        return any(_contains_sensitive_data(item, depth + 1) for item in value)
    if isinstance(value, str):
        return any(pattern.search(value) is not None for pattern in SENSITIVE_TEXT_PATTERNS)
    return False


def _valid_cron_field(field: str, minimum: int, maximum: int) -> bool:
    if not field:
        return False
    for segment in field.split(","):
        if not segment:
            return False
        parts = segment.split("/")
        if len(parts) > 2:
            return False
        base = parts[0]
        if len(parts) == 2:
            if not parts[1].isdigit() or int(parts[1]) < 1 or int(parts[1]) > maximum - minimum + 1:
                return False
        if base == "*":
            continue
        if "-" in base:
            bounds = base.split("-")
            if len(bounds) != 2 or not all(bound.isdigit() for bound in bounds):
                return False
            start, end = map(int, bounds)
            if start < minimum or end > maximum or start > end:
                return False
        elif base.isdigit():
            value = int(base)
            if value < minimum or value > maximum:
                return False
        else:
            return False
    return True


def _is_valid_cron_expression(expression: str) -> bool:
    fields = expression.split()
    if len(fields) != 5:
        return False
    limits = ((0, 59), (0, 23), (1, 31), (1, 12), (0, 7))
    return all(
        _valid_cron_field(field, minimum, maximum)
        for field, (minimum, maximum) in zip(fields, limits, strict=True)
    )


def _validate_iso_datetime(value: str | None, field_name: str) -> str | None:
    if value is None:
        return None
    if not isinstance(value, str) or len(value) > 40:
        raise ValueError(f"{field_name} precisa ser uma data ISO 8601 válida.")
    try:
        parsed = datetime.datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as exc:
        raise ValueError(f"{field_name} precisa ser uma data ISO 8601 válida.") from exc
    if parsed.tzinfo is None:
        raise ValueError(f"{field_name} precisa incluir fuso horário.")
    return parsed.isoformat()


# Padrões sensíveis que NUNCA devem ser armazenados em texto plano
SENSITIVE_PATTERNS = (
    re.compile(r"\b(?:senha|password|passwd|pwd)\s*(?:[:=]|é|eh|e\b)\s*\S+", re.IGNORECASE),
    re.compile(r"\b(?:api[_-]?key|secret|token|bearer)\s*(?:[:=]|é|eh|e\b)?\s*\S+", re.IGNORECASE),
    re.compile(r"\b(?:sk-[a-zA-Z0-9]{20,}|ghp_[a-zA-Z0-9]{20,})\b", re.IGNORECASE),
    re.compile(r"\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b"),  # Cartão de crédito
    re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b"),  # CPF
)
SENSITIVE_TEXT_PATTERNS = (
    re.compile(r"(?i)\b(?:senha|password|passwd|pwd|api[_-]?key|access[_-]?token|refresh[_-]?token|secret)\s*[:=]\s*\S+"),
    re.compile(r"(?i)\bBearer\s+[A-Za-z0-9._~+/-]{16,}"),
    re.compile(r"\b(?:sk-[A-Za-z0-9]{20,}|ghp_[A-Za-z0-9]{20,})\b"),
    re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b"),
    re.compile(r"\b\d{4}[ -]?\d{4}[ -]?\d{4}[ -]?\d{4}\b"),
    re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b"),
)


class InvalidWorkspaceError(ValueError):
    """Lançada quando um workspace fornecido não está presente na allowlist oficial."""
    pass


class MemoryManager:
    CURRENT_SCHEMA_VERSION = 8

    def __init__(self, db_path: Path | None = None) -> None:
        self.db_path = db_path or DEFAULT_DB_PATH
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._fts5_available = False
        self._init_database()

    def _get_connection(self) -> sqlite3.Connection:
        conn = sqlite3.connect(str(self.db_path), timeout=10.0)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("PRAGMA journal_mode=WAL;")
            conn.execute("PRAGMA busy_timeout=5000;")
        except Exception as e:
            LOGGER.debug("Não foi possível habilitar WAL ou busy_timeout: %s", e)
        return conn

    def _init_database(self) -> None:
        """Cria e migra o esquema do banco de dados SQLite de forma idempotente e segura."""
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                CREATE TABLE IF NOT EXISTS schema_migrations (
                    version INTEGER PRIMARY KEY,
                    applied_at TEXT NOT NULL
                )
                """
            )
            cur.execute("SELECT MAX(version) FROM schema_migrations")
            row = cur.fetchone()
            current_version = row[0] if (row and row[0] is not None) else 0

            # Migração v1 (baseline)
            if current_version < 1:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS memories (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        category TEXT NOT NULL,
                        key TEXT UNIQUE NOT NULL,
                        value TEXT NOT NULL,
                        confidence REAL DEFAULT 1.0,
                        is_permanent INTEGER DEFAULT 1,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        expires_at TEXT
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS conversation_turns (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        session_id TEXT NOT NULL,
                        role TEXT NOT NULL,
                        content TEXT NOT NULL,
                        timestamp TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS user_profile (
                        key TEXT PRIMARY KEY,
                        value TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (1, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Esquema SQLite v1 inicializado.")

            # Migração v2 (Sprint 2: Workspaces, is_explicit, FTS5)
            if current_version < 2:
                # Adiciona workspace e is_explicit à tabela memories se não existirem
                cur.execute("PRAGMA table_info(memories)")
                cols = {c["name"] for c in cur.fetchall()}
                if "workspace" not in cols:
                    cur.execute("ALTER TABLE memories ADD COLUMN workspace TEXT DEFAULT 'personal'")
                if "is_explicit" not in cols:
                    cur.execute("ALTER TABLE memories ADD COLUMN is_explicit INTEGER DEFAULT 1")

                # Adiciona workspace a conversation_turns
                cur.execute("PRAGMA table_info(conversation_turns)")
                turn_cols = {c["name"] for c in cur.fetchall()}
                if "workspace" not in turn_cols:
                    cur.execute("ALTER TABLE conversation_turns ADD COLUMN workspace TEXT DEFAULT 'personal'")

                # Tenta criar tabela virtual FTS5 para busca textual ultra-rápida
                try:
                    cur.execute(
                        """
                        CREATE VIRTUAL TABLE IF NOT EXISTS memories_fts USING fts5(
                            key,
                            value,
                            category,
                            workspace,
                            content=memories,
                            content_rowid=id
                        )
                        """
                    )
                    # Gatilhos para manter FTS5 em sincronia atômica
                    cur.execute(
                        """
                        CREATE TRIGGER IF NOT EXISTS memories_ai AFTER INSERT ON memories BEGIN
                            INSERT INTO memories_fts(rowid, key, value, category, workspace)
                            VALUES (new.id, new.key, new.value, new.category, new.workspace);
                        END;
                        """
                    )
                    cur.execute(
                        """
                        CREATE TRIGGER IF NOT EXISTS memories_ad AFTER DELETE ON memories BEGIN
                            INSERT INTO memories_fts(memories_fts, rowid, key, value, category, workspace)
                            VALUES ('delete', old.id, old.key, old.value, old.category, old.workspace);
                        END;
                        """
                    )
                    cur.execute(
                        """
                        CREATE TRIGGER IF NOT EXISTS memories_au AFTER UPDATE ON memories BEGIN
                            INSERT INTO memories_fts(memories_fts, rowid, key, value, category, workspace)
                            VALUES ('delete', old.id, old.key, old.value, old.category, old.workspace);
                            INSERT INTO memories_fts(rowid, key, value, category, workspace)
                            VALUES (new.id, new.key, new.value, new.category, new.workspace);
                        END;
                        """
                    )
                    # Sincroniza dados já existentes
                    cur.execute(
                        """
                        INSERT OR IGNORE INTO memories_fts(rowid, key, value, category, workspace)
                        SELECT id, key, value, category, coalesce(workspace, 'personal') FROM memories;
                        """
                    )
                    self._fts5_available = True
                    LOGGER.info("FTS5 habilitado com sucesso no SQLite.")
                except Exception as e:
                    LOGGER.warning("FTS5 não disponível no SQLite; usando fallback LIKE: %s", e)
                    self._fts5_available = False

                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (2, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migração v2 (Workspaces e FTS5) aplicada com sucesso.")

            # Migração v3 (Sprint 3: Planos, Tarefas DAG, Eventos e Idempotência)
            if current_version < 3:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plans (
                        plan_id TEXT PRIMARY KEY,
                        session_id TEXT NOT NULL,
                        correlation_id TEXT NOT NULL,
                        workspace TEXT NOT NULL,
                        objective TEXT NOT NULL,
                        status TEXT NOT NULL,
                        execution_policy TEXT NOT NULL,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plan_tasks (
                        task_id TEXT NOT NULL,
                        plan_id TEXT NOT NULL,
                        skill_id TEXT NOT NULL,
                        description TEXT NOT NULL,
                        input_json TEXT NOT NULL,
                        dependencies_json TEXT NOT NULL,
                        risk_level TEXT NOT NULL,
                        requires_approval INTEGER NOT NULL,
                        status TEXT NOT NULL,
                        attempts INTEGER NOT NULL,
                        max_attempts INTEGER NOT NULL,
                        result_json TEXT,
                        output TEXT,
                        error TEXT,
                        idempotency_key TEXT,
                        confirmation_token TEXT,
                        PRIMARY KEY (plan_id, task_id)
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS plan_execution_events (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        plan_id TEXT NOT NULL,
                        task_id TEXT,
                        event_type TEXT NOT NULL,
                        payload_json TEXT,
                        timestamp TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS idempotency_records (
                        idempotency_key TEXT PRIMARY KEY,
                        plan_id TEXT NOT NULL,
                        task_id TEXT NOT NULL,
                        result_json TEXT NOT NULL,
                        created_at TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (3, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migração v3 (Planos e Tarefas DAG) aplicada com sucesso.")

            # Migra????o v4: isolamento real de chaves de mem??ria por workspace.
            if current_version < 4:
                cur.execute("DROP TRIGGER IF EXISTS memories_ai")
                cur.execute("DROP TRIGGER IF EXISTS memories_ad")
                cur.execute("DROP TRIGGER IF EXISTS memories_au")
                cur.execute("DROP TABLE IF EXISTS memories_fts")
                cur.execute("DROP TABLE IF EXISTS memories_v4")
                cur.execute(
                    """
                    CREATE TABLE memories_v4 (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        category TEXT NOT NULL,
                        key TEXT NOT NULL,
                        value TEXT NOT NULL,
                        confidence REAL DEFAULT 1.0,
                        is_permanent INTEGER DEFAULT 1,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        expires_at TEXT,
                        workspace TEXT NOT NULL DEFAULT 'personal',
                        is_explicit INTEGER DEFAULT 1,
                        UNIQUE(workspace, key)
                    )
                    """
                )
                cur.execute(
                    """
                    INSERT INTO memories_v4 (
                        id, category, key, value, confidence, is_permanent,
                        created_at, updated_at, expires_at, workspace, is_explicit
                    )
                    SELECT
                        id, category, key, value, confidence, is_permanent,
                        created_at, updated_at, expires_at,
                        COALESCE(workspace, 'personal'), COALESCE(is_explicit, 1)
                    FROM memories
                    """
                )
                cur.execute("DROP TABLE memories")
                cur.execute("ALTER TABLE memories_v4 RENAME TO memories")
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_memories_workspace_updated "
                    "ON memories(workspace, updated_at DESC)"
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_conversation_workspace_session "
                    "ON conversation_turns(workspace, session_id, id DESC)"
                )

                try:
                    cur.execute(
                        """
                        CREATE VIRTUAL TABLE memories_fts USING fts5(
                            key, value, category, workspace,
                            content=memories, content_rowid=id
                        )
                        """
                    )
                    cur.execute(
                        """
                        INSERT INTO memories_fts(rowid, key, value, category, workspace)
                        SELECT id, key, value, category, workspace FROM memories
                        """
                    )
                    cur.execute(
                        """
                        CREATE TRIGGER memories_ai AFTER INSERT ON memories BEGIN
                            INSERT INTO memories_fts(rowid, key, value, category, workspace)
                            VALUES (new.id, new.key, new.value, new.category, new.workspace);
                        END
                        """
                    )
                    cur.execute(
                        """
                        CREATE TRIGGER memories_ad AFTER DELETE ON memories BEGIN
                            INSERT INTO memories_fts(memories_fts, rowid, key, value, category, workspace)
                            VALUES ('delete', old.id, old.key, old.value, old.category, old.workspace);
                        END
                        """
                    )
                    cur.execute(
                        """
                        CREATE TRIGGER memories_au AFTER UPDATE ON memories BEGIN
                            INSERT INTO memories_fts(memories_fts, rowid, key, value, category, workspace)
                            VALUES ('delete', old.id, old.key, old.value, old.category, old.workspace);
                            INSERT INTO memories_fts(rowid, key, value, category, workspace)
                            VALUES (new.id, new.key, new.value, new.category, new.workspace);
                        END
                        """
                    )
                    self._fts5_available = True
                except sqlite3.OperationalError as exc:
                    self._fts5_available = False
                    LOGGER.warning("FTS5 indispon??vel durante migra????o v4; busca LIKE ser?? utilizada: %s", exc)

                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (4, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migra????o v4 aplicada: mem??rias isoladas por workspace.")

            # Migra????o v5: remove tokens de aprova????o persistidos por vers??es anteriores.
            if current_version < 5:
                cur.execute("SELECT name FROM sqlite_master WHERE type = 'table'")
                existing_tables = {row["name"] for row in cur.fetchall()}
                if "plan_tasks" in existing_tables:
                    cur.execute("UPDATE plan_tasks SET confirmation_token = NULL")
                if "plan_execution_events" in existing_tables:
                    cur.execute(
                        """UPDATE plan_execution_events
                           SET payload_json = '{"approval_required": true}'
                           WHERE event_type = 'task_waiting_approval'"""
                    )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (5, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migra????o v5 aplicada: tokens antigos de aprova????o removidos do SQLite.")

            # Migração v6: importância explícita para recuperação hierárquica.
            if current_version < 6:
                cur.execute("PRAGMA table_info(memories)")
                memory_columns = {column["name"] for column in cur.fetchall()}
                if "importance" not in memory_columns:
                    cur.execute(
                        "ALTER TABLE memories ADD COLUMN importance INTEGER NOT NULL "
                        "DEFAULT 5 CHECK (importance BETWEEN 1 AND 10)"
                    )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_memories_workspace_importance "
                    "ON memories(workspace, importance DESC, updated_at DESC)"
                )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (6, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migração v6 aplicada: prioridade explícita de memórias.")

            # Migração v7: resumos progressivos de conversas e otimização cognitiva.
            if current_version < 7:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS conversation_summaries (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        session_id TEXT NOT NULL,
                        workspace TEXT NOT NULL DEFAULT 'personal',
                        summary TEXT NOT NULL,
                        turns_covered INTEGER NOT NULL DEFAULT 0,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        UNIQUE(workspace, session_id)
                    )
                    """
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_conversation_summaries_ws_session "
                    "ON conversation_summaries(workspace, session_id)"
                )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (7, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migração v7 aplicada: tabela de resumos progressivos de conversas.")

            # Migração v8 (JARVIS 4.0: Lições Aprendidas e Agendador de Tarefas Proativo)
            if current_version < 8:
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS learned_lessons (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        workspace TEXT NOT NULL DEFAULT 'personal',
                        category TEXT NOT NULL,
                        error_pattern TEXT NOT NULL,
                        root_cause TEXT NOT NULL,
                        solution TEXT NOT NULL,
                        confidence REAL DEFAULT 1.0,
                        times_applied INTEGER DEFAULT 1,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_learned_lessons_ws_cat "
                    "ON learned_lessons(workspace, category)"
                )
                cur.execute(
                    """
                    CREATE TABLE IF NOT EXISTS scheduled_tasks (
                        task_id TEXT PRIMARY KEY,
                        workspace TEXT NOT NULL DEFAULT 'personal',
                        title TEXT NOT NULL,
                        cron_or_interval TEXT NOT NULL,
                        action_type TEXT NOT NULL,
                        payload_json TEXT NOT NULL,
                        enabled INTEGER DEFAULT 1,
                        last_run_at TEXT,
                        next_run_at TEXT,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL
                    )
                    """
                )
                cur.execute(
                    "CREATE INDEX IF NOT EXISTS idx_scheduled_tasks_ws "
                    "ON scheduled_tasks(workspace, enabled)"
                )
                cur.execute(
                    "INSERT INTO schema_migrations (version, applied_at) VALUES (8, ?)",
                    (datetime.datetime.now().isoformat(),),
                )
                conn.commit()
                LOGGER.info("Migração v8 aplicada: lições aprendidas e agendador proativo.")

            # Verifica disponibilidade do FTS5
            try:
                cur.execute("SELECT 1 FROM memories_fts LIMIT 1")
                self._fts5_available = True
            except Exception:
                self._fts5_available = False

    @staticmethod
    def contains_sensitive_data(text: str) -> bool:
        """Detecta chaves de API, senhas, tokens, cartões ou credenciais no texto."""
        for pattern in SENSITIVE_PATTERNS:
            if pattern.search(text):
                return True
        return False

    @classmethod
    def validate_workspace(cls, ws: str | None, allow_default: bool = False) -> str:
        """Valida se o workspace é autorizado. Rejeita fallbacks silenciosos para valores inválidos explícitos."""
        if ws is None or ws == "":
            if allow_default:
                return "personal"
            raise InvalidWorkspaceError("Workspace não especificado.")
        clean = ws.strip().lower()
        if clean in VALID_WORKSPACES:
            return clean
        raise InvalidWorkspaceError(f"Workspace '{ws}' inválido. Workspaces autorizados: {sorted(VALID_WORKSPACES)}")

    @classmethod
    def normalize_workspace(cls, ws: str | None) -> str:
        """Compatibilidade defensiva: se ausente/None retorna 'personal'; se fornecido e inválido, lança erro."""
        if not ws:
            return "personal"
        return cls.validate_workspace(ws, allow_default=True)

    def remember(
        self,
        key: str,
        value: str,
        category: str = "fact",
        workspace: str = "personal",
        is_permanent: bool = True,
        is_explicit: bool = True,
        expires_days: int | None = None,
        importance: int = 5,
    ) -> bool:
        """Armazena uma memória com prioridade explícita de 1 a 10 e filtro de segurança."""
        clean_key = key.strip().lower()
        clean_val = value.strip()
        ws = self.normalize_workspace(workspace)

        if not clean_key or not clean_val:
            return False
        if isinstance(importance, bool) or not isinstance(importance, int) or not 1 <= importance <= 10:
            raise ValueError("importance deve ser um inteiro entre 1 e 10.")

        if self.contains_sensitive_data(clean_val) or self.contains_sensitive_data(clean_key):
            LOGGER.warning("Tentativa de gravar dado sensível (senha/chave/segredo) bloqueada pela política de privacidade.")
            return False

        now = datetime.datetime.now().isoformat()
        expires_at = None
        if expires_days and expires_days > 0:
            expires_at = (datetime.datetime.now() + datetime.timedelta(days=expires_days)).isoformat()

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO memories (
                    category, key, value, workspace, confidence, is_permanent,
                    is_explicit, importance, created_at, updated_at, expires_at
                )
                VALUES (?, ?, ?, ?, 1.0, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(workspace, key) DO UPDATE SET
                    value = excluded.value,
                    category = excluded.category,
                    workspace = excluded.workspace,
                    is_permanent = excluded.is_permanent,
                    is_explicit = excluded.is_explicit,
                    importance = excluded.importance,
                    updated_at = excluded.updated_at,
                    expires_at = excluded.expires_at
                """,
                (
                    category,
                    clean_key,
                    clean_val,
                    ws,
                    1 if is_permanent else 0,
                    1 if is_explicit else 0,
                    importance,
                    now,
                    now,
                    expires_at,
                ),
            )
            conn.commit()
            LOGGER.info("Memória salva com sucesso: [%s] ws=%s %s", category, ws, clean_key)
            return True

    def recall(self, key: str, workspace: str | None = "personal") -> str | None:
        """Retrieve an exact memory only from the requested workspace."""
        clean_key = key.strip().lower()
        ws = self.normalize_workspace(workspace)
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """SELECT value FROM memories
                   WHERE key = ? AND workspace = ?
                     AND (expires_at IS NULL OR expires_at > ?)""",
                (clean_key, ws, now),
            )
            row = cur.fetchone()
            return str(row["value"]) if row else None

    def detect_contradiction(
        self,
        key: str,
        new_value: str,
        workspace: str | None = "personal",
    ) -> dict[str, Any]:
        """Verifica se o novo valor contradiz diretamente uma memória persistente existente."""
        clean_key = key.strip().lower()
        clean_new = new_value.strip().lower()
        ws = self.normalize_workspace(workspace)
        existing = self.recall(clean_key, workspace=ws)

        if not existing:
            return {
                "has_contradiction": False,
                "existing_value": None,
                "reason": "no_prior_memory",
            }

        existing_clean = existing.strip().lower()
        if existing_clean == clean_new:
            return {
                "has_contradiction": False,
                "existing_value": existing,
                "reason": "identical_value",
            }

        # Detecção de negações e contradições polares
        negations = ("não ", "nao ", "nunca ", "jamais ")
        is_new_negation = any(clean_new.startswith(neg) or f" {neg}" in clean_new for neg in negations)
        is_existing_negation = any(existing_clean.startswith(neg) or f" {neg}" in existing_clean for neg in negations)

        if is_new_negation != is_existing_negation:
            # Uma afirma e a outra nega
            return {
                "has_contradiction": True,
                "existing_value": existing,
                "reason": f"polar_negation_conflict: '{existing}' vs '{new_value}'",
            }

        # Contradições booleanas diretas
        bool_pairs = {("sim", "não"), ("sim", "nao"), ("true", "false"), ("ativo", "inativo"), ("habilitado", "desabilitado")}
        for pos, neg in bool_pairs:
            if (existing_clean == pos and clean_new == neg) or (existing_clean == neg and clean_new == pos):
                return {
                    "has_contradiction": True,
                    "existing_value": existing,
                    "reason": f"boolean_polarity_conflict: '{existing}' vs '{new_value}'",
                }

        return {
            "has_contradiction": False,
            "existing_value": existing,
            "reason": "values_differ_without_direct_contradiction",
        }

    def remember_with_deduplication(
        self,
        key: str,
        value: str,
        category: str = "fact",
        workspace: str = "personal",
        is_permanent: bool = True,
        is_explicit: bool = True,
        expires_days: int | None = None,
        importance: int = 5,
        allow_overwrite: bool = True,
    ) -> dict[str, Any]:
        """Salva memória com checagem de duplicatas e proteção contra contradições."""
        ws = self.normalize_workspace(workspace)
        contradiction = self.detect_contradiction(key, value, workspace=ws)

        if contradiction["has_contradiction"] and not allow_overwrite:
            LOGGER.warning("Contradição detectada ao tentar memorizar [%s]: %s", key, contradiction["reason"])
            return {
                "success": False,
                "action": "rejected_contradiction",
                "contradiction": contradiction,
            }

        existing = contradiction.get("existing_value")
        if existing and existing.strip().lower() == value.strip().lower():
            # Mesma informação, apenas atualiza timestamp e importância
            now = datetime.datetime.now().isoformat()
            with self._get_connection() as conn:
                cur = conn.cursor()
                cur.execute(
                    """
                    UPDATE memories
                    SET updated_at = ?,
                        importance = MAX(importance, ?)
                    WHERE key = ? AND workspace = ?
                    """,
                    (now, importance, key.strip().lower(), ws),
                )
                conn.commit()
            return {
                "success": True,
                "action": "deduplicated_refresh",
                "key": key.strip().lower(),
                "importance": importance,
            }

        saved = self.remember(
            key=key,
            value=value,
            category=category,
            workspace=ws,
            is_permanent=is_permanent,
            is_explicit=is_explicit,
            expires_days=expires_days,
            importance=importance,
        )
        return {
            "success": saved,
            "action": "saved" if saved else "failed_sensitive_or_validation",
            "key": key.strip().lower(),
            "contradiction_resolved": contradiction["has_contradiction"],
        }

    def prune_expired_memories(self) -> int:
        """Remove memórias temporárias expiradas em todos os workspaces."""
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                DELETE FROM memories
                WHERE is_permanent = 0
                  AND expires_at IS NOT NULL
                  AND expires_at <= ?
                """,
                (now,),
            )
            deleted_count = cur.rowcount
            conn.commit()
            if deleted_count > 0:
                LOGGER.info("Prune de memórias expiradas removeu %d registros.", deleted_count)
            return deleted_count

    def save_conversation_summary(
        self,
        session_id: str,
        summary: str,
        turns_covered: int = 0,
        workspace: str = "personal",
    ) -> bool:
        """Salva ou atualiza o resumo progressivo de uma sessão conversacional."""
        ws = self.normalize_workspace(workspace)
        clean_session = session_id.strip()
        clean_sum = summary.strip()

        if not clean_session or not clean_sum:
            return False

        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO conversation_summaries (
                    session_id, workspace, summary, turns_covered, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(workspace, session_id) DO UPDATE SET
                    summary = excluded.summary,
                    turns_covered = excluded.turns_covered,
                    updated_at = excluded.updated_at
                """,
                (clean_session, ws, clean_sum, turns_covered, now, now),
            )
            conn.commit()
            LOGGER.info("Resumo da sessão %s atualizado no workspace %s.", clean_session, ws)
            return True

    def get_conversation_summary(
        self,
        session_id: str,
        workspace: str = "personal",
    ) -> str | None:
        """Recupera o resumo progressivo de uma sessão de conversa."""
        ws = self.normalize_workspace(workspace)
        clean_session = session_id.strip()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                SELECT summary FROM conversation_summaries
                WHERE session_id = ? AND workspace = ?
                """,
                (clean_session, ws),
            )
            row = cur.fetchone()
            return str(row["summary"]) if row else None

    def record_learned_lesson(
        self,
        category: str,
        error_pattern: str,
        root_cause: str,
        solution: str,
        workspace: str = "personal",
        confidence: float = 1.0,
    ) -> dict[str, Any]:
        """Registra uma lição aprendida (diagnóstico e correção de falha) no SQLite."""
        ws = self.normalize_workspace(workspace)
        if not isinstance(category, str) or not re.fullmatch(r"[a-z0-9_-]{2,32}", category.strip().lower()):
            raise ValueError("category deve conter 2 a 32 caracteres alfanuméricos, hífen ou underscore.")
        if not all(isinstance(value, str) for value in (error_pattern, root_cause, solution)):
            raise TypeError("error_pattern, root_cause e solution precisam ser strings.")
        clean_cat = category.strip().lower()
        clean_pat = error_pattern.strip()
        clean_cause = root_cause.strip()
        clean_sol = solution.strip()
        if not clean_pat or len(clean_pat) > 500:
            raise ValueError("error_pattern deve conter de 1 a 500 caracteres.")
        if not clean_cause or len(clean_cause) > 1000:
            raise ValueError("root_cause deve conter de 1 a 1.000 caracteres.")
        if not clean_sol or len(clean_sol) > 2000:
            raise ValueError("solution deve conter de 1 a 2.000 caracteres.")
        if isinstance(confidence, bool) or not isinstance(confidence, (int, float)) or not 0 <= confidence <= 1:
            raise ValueError("confidence deve estar entre 0 e 1.")
        if _contains_sensitive_data([clean_pat, clean_cause, clean_sol]):
            return {"success": False, "action": "rejected_sensitive_data"}
        now = datetime.datetime.now().isoformat()

        with self._get_connection() as conn:
            cur = conn.cursor()
            # Verifica se padrão semelhante já existe para incrementar times_applied
            cur.execute(
                """
                SELECT id, times_applied FROM learned_lessons
                WHERE workspace = ? AND category = ? AND error_pattern = ?
                """,
                (ws, clean_cat, clean_pat),
            )
            row = cur.fetchone()
            if row:
                lesson_id = row["id"]
                times = (row["times_applied"] or 1) + 1
                cur.execute(
                    """
                    UPDATE learned_lessons
                    SET times_applied = ?, solution = ?, root_cause = ?, confidence = MAX(confidence, ?), updated_at = ?
                    WHERE id = ?
                    """,
                    (times, clean_sol, clean_cause, float(confidence), now, lesson_id),
                )
                conn.commit()
                return {"success": True, "action": "updated", "id": lesson_id, "times_applied": times}

            cur.execute(
                """
                INSERT INTO learned_lessons (
                    workspace, category, error_pattern, root_cause, solution,
                    confidence, times_applied, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
                """,
                (ws, clean_cat, clean_pat, clean_cause, clean_sol, confidence, now, now),
            )
            conn.commit()
            return {"success": True, "action": "created", "id": cur.lastrowid, "times_applied": 1}

    def find_learned_lessons(
        self,
        category: str | None = None,
        query: str | None = None,
        workspace: str = "personal",
        limit: int = 5,
    ) -> list[dict[str, Any]]:
        """Recupera lições aprendidas anteriores para evitar repetição de erros conhecidos."""
        ws = self.normalize_workspace(workspace)
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 100:
            raise ValueError("limit deve estar entre 1 e 100.")
        clauses = ["workspace = ?"]
        params: list[Any] = [ws]

        if category:
            if not isinstance(category, str) or not re.fullmatch(r"[a-z0-9_-]{2,32}", category.strip().lower()):
                raise ValueError("category inválida.")
            clauses.append("category = ?")
            params.append(category.strip().lower())

        if query:
            if not isinstance(query, str) or len(query) > 200:
                raise ValueError("query deve conter até 200 caracteres.")
            clean_query = query.strip()
            if clean_query:
                clauses.append("(error_pattern LIKE ? OR root_cause LIKE ? OR solution LIKE ?)")
                wild = f"%{clean_query}%"
                params.extend([wild, wild, wild])

        sql = f"""
            SELECT id, workspace, category, error_pattern, root_cause, solution, confidence, times_applied, created_at
            FROM learned_lessons
            WHERE {" AND ".join(clauses)}
            ORDER BY times_applied DESC, updated_at DESC
            LIMIT ?
        """
        params.append(limit)

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(sql, params)
            return [dict(r) for r in cur.fetchall()]

    def schedule_task(
        self,
        task_id: str,
        title: str,
        cron_or_interval: str,
        action_type: str,
        payload: dict[str, Any] | None = None,
        workspace: str = "personal",
        next_run_at: str | None = None,
    ) -> bool:
        """Agenda uma tarefa recorrente ou pontual no assistente."""
        ws = self.normalize_workspace(workspace)
        if not isinstance(task_id, str) or not re.fullmatch(r"[a-z0-9_-]{3,64}", task_id.strip().lower()):
            raise ValueError("task_id deve conter 3 a 64 caracteres alfanuméricos, hífen ou underscore.")
        if not isinstance(title, str) or not title.strip() or len(title.strip()) > 200:
            raise ValueError("title deve conter de 1 a 200 caracteres.")
        if not isinstance(cron_or_interval, str) or len(cron_or_interval.strip()) > 100:
            raise ValueError("cron_or_interval inválido.")
        clean_schedule = cron_or_interval.strip()
        interval_match = re.fullmatch(r"every:([1-9][0-9]{0,3})(s|m|h|d)", clean_schedule)
        at_match = re.fullmatch(r"at:(.+)", clean_schedule)
        cron_match = _is_valid_cron_expression(clean_schedule)
        if not (interval_match or at_match or cron_match):
            raise ValueError("Use every:5m, at:ISO-8601 ou uma expressão cron de cinco campos.")
        if action_type not in {"notify", "remind", "check_condition", "backup_memory_database", "system_maintenance", "maintenance"}:
            raise ValueError("action_type precisa ser notify, remind, check_condition ou tarefa de manutencao.")
        if payload is not None and not isinstance(payload, dict):
            raise TypeError("payload precisa ser um objeto.")
        clean_payload = payload or {}
        if _contains_sensitive_data([title, clean_schedule, action_type, clean_payload]):
            return False
        payload_str = json.dumps(clean_payload, ensure_ascii=False, separators=(",", ":"))
        if len(payload_str.encode("utf-8")) > 4096:
            raise ValueError("payload excede o limite de 4 KB.")
        clean_next_run = _validate_iso_datetime(next_run_at, "next_run_at")
        if at_match:
            scheduled_at = _validate_iso_datetime(at_match.group(1), "at")
            if clean_next_run is not None and clean_next_run != scheduled_at:
                raise ValueError("next_run_at deve corresponder ao horário definido em at:.")
            clean_next_run = scheduled_at
        elif clean_next_run is None:
            raise ValueError("Tarefas recorrentes precisam informar next_run_at com fuso horário.")
        if interval_match:
            amount = int(interval_match.group(1))
            unit_seconds = {"s": 1, "m": 60, "h": 3600, "d": 86400}[interval_match.group(2)]
            if amount * unit_seconds > 31_536_000:
                raise ValueError("Intervalo máximo permitido é de 365 dias.")
        clean_id = task_id.strip().lower()
        now = datetime.datetime.now().isoformat()

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO scheduled_tasks (
                    task_id, workspace, title, cron_or_interval, action_type,
                    payload_json, enabled, next_run_at, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
                ON CONFLICT(task_id) DO UPDATE SET
                    title = excluded.title,
                    cron_or_interval = excluded.cron_or_interval,
                    action_type = excluded.action_type,
                    payload_json = excluded.payload_json,
                    next_run_at = excluded.next_run_at,
                    enabled = 1,
                    last_run_at = NULL,
                    updated_at = excluded.updated_at
                WHERE scheduled_tasks.workspace = excluded.workspace
                """,
                (clean_id, ws, title.strip(), clean_schedule, action_type, payload_str, clean_next_run, now, now),
            )
            conn.commit()
            return cur.rowcount > 0

    def list_scheduled_tasks(
        self,
        workspace: str = "personal",
        enabled_only: bool = True,
        limit: int = 100,
    ) -> list[dict[str, Any]]:
        """Lista tarefas agendadas apenas no workspace selecionado."""
        if not isinstance(enabled_only, bool):
            raise TypeError("enabled_only precisa ser booleano.")
        if isinstance(limit, bool) or not isinstance(limit, int) or not 1 <= limit <= 500:
            raise ValueError("limit deve estar entre 1 e 500.")
        ws = self.normalize_workspace(workspace or "personal")
        clauses = ["workspace = ?"]
        params: list[Any] = [ws]

        if enabled_only:
            clauses.append("enabled = 1")

        where = f"WHERE {' AND '.join(clauses)}"
        sql = f"""
            SELECT task_id, workspace, title, cron_or_interval, action_type, payload_json, enabled, last_run_at, next_run_at
            FROM scheduled_tasks
            {where}
            ORDER BY next_run_at ASC, updated_at DESC
            LIMIT ?
        """
        params.append(limit)

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(sql, params)
            rows = []
            for r in cur.fetchall():
                d = dict(r)
                d["payload"] = json.loads(d["payload_json"]) if d.get("payload_json") else {}
                rows.append(d)
            return rows

    def update_task_run(
        self,
        task_id: str,
        next_run_at: str | None = None,
        workspace: str = "personal",
    ) -> bool:
        """Registra execução somente dentro do workspace informado."""
        ws = self.normalize_workspace(workspace)
        if not isinstance(task_id, str) or not re.fullmatch(r"[a-z0-9_-]{3,64}", task_id.strip().lower()):
            raise ValueError("task_id inválido.")
        clean_next_run = _validate_iso_datetime(next_run_at, "next_run_at")
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            clean_id = task_id.strip().lower()
            cur.execute(
                "SELECT cron_or_interval FROM scheduled_tasks WHERE task_id = ? AND workspace = ?",
                (clean_id, ws),
            )
            existing = cur.fetchone()
            if existing is None:
                return False
            one_shot = str(existing["cron_or_interval"]).startswith("at:")
            if one_shot and clean_next_run is not None:
                raise ValueError("Tarefas at: são pontuais e não podem receber próxima execução.")
            if not one_shot and clean_next_run is None:
                raise ValueError("Tarefas recorrentes precisam receber a próxima execução.")
            cur.execute(
                """
                UPDATE scheduled_tasks
                SET last_run_at = ?, next_run_at = ?,
                    enabled = CASE WHEN cron_or_interval LIKE 'at:%' THEN 0 ELSE enabled END,
                    updated_at = ?
                WHERE task_id = ? AND workspace = ?
                """,
                (now, clean_next_run, now, clean_id, ws),
            )
            conn.commit()
            return cur.rowcount > 0

    def set_scheduled_task_enabled(
        self,
        task_id: str,
        enabled: bool,
        workspace: str = "personal",
    ) -> bool:
        """Ativa ou pausa uma tarefa agendada sem alterar seu workspace."""
        ws = self.normalize_workspace(workspace)
        if not isinstance(task_id, str) or not re.fullmatch(r"[a-z0-9_-]{3,64}", task_id.strip().lower()):
            raise ValueError("task_id inválido.")
        if not isinstance(enabled, bool):
            raise TypeError("enabled precisa ser booleano.")
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE scheduled_tasks
                SET enabled = ?, updated_at = ?
                WHERE task_id = ? AND workspace = ?
                """,
                (int(enabled), now, task_id.strip().lower(), ws),
            )
            conn.commit()
            return cur.rowcount > 0

    def delete_scheduled_task(self, task_id: str, workspace: str = "personal") -> bool:
        """Remove uma tarefa apenas do workspace proprietário."""
        ws = self.normalize_workspace(workspace)
        if not isinstance(task_id, str) or not re.fullmatch(r"[a-z0-9_-]{3,64}", task_id.strip().lower()):
            raise ValueError("task_id inválido.")
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                "DELETE FROM scheduled_tasks WHERE task_id = ? AND workspace = ?",
                (task_id.strip().lower(), ws),
            )
            conn.commit()
            return cur.rowcount > 0

    def search_memories(
        self,
        query: str,
        category: str | None = None,
        workspace: str = "personal",
        limit: int = 5,
    ) -> list[dict[str, Any]]:
        """Pesquisa memórias no workspace selecionado usando FTS5 quando disponível ou LIKE."""
        stopwords = {
            "a", "ao", "aos", "as", "com", "da", "das", "de", "do", "dos",
            "e", "em", "entre", "essa", "esse", "esta", "este", "eu", "foi",
            "isso", "isto", "me", "minha", "meu", "na", "nas", "no", "nos",
            "o", "os", "ou", "para", "pela", "pelas", "pelo", "pelos",
            "por", "qual", "quando", "que", "quem", "se", "sem", "sua",
            "suas", "seu", "seus", "um", "uma", "umas", "uns", "voce",
            "voces", "já", "ja", "não", "nao",
        }
        terms = [
            term for term in (token.strip().casefold() for token in query.split())
            if len(term) >= 2 and term not in stopwords
        ]
        if not terms:
            return []

        ws = self.normalize_workspace(workspace)
        now = datetime.datetime.now().isoformat()

        # 1. Tenta consulta via FTS5
        if self._fts5_available:
            try:
                fts_query = " OR ".join(f'"{t}"*' for t in terms)
                sql = """
                    SELECT m.category, m.key, m.value, m.workspace, m.importance,
                           bm25(memories_fts) AS relevance
                    FROM memories_fts f
                    JOIN memories m ON f.rowid = m.id
                    WHERE memories_fts MATCH ?
                      AND m.workspace = ?
                      AND (m.expires_at IS NULL OR m.expires_at > ?)
                """
                params: list[Any] = [fts_query, ws, now]
                if category:
                    sql += " AND m.category = ?"
                    params.append(category)

                sql += " ORDER BY relevance ASC, m.importance DESC, m.updated_at DESC LIMIT ?"
                params.append(limit)

                with self._get_connection() as conn:
                    cur = conn.cursor()
                    cur.execute(sql, params)
                    rows = cur.fetchall()
                    if rows:
                        return [
                            {
                                "category": r["category"],
                                "key": r["key"],
                                "value": r["value"],
                                "workspace": r["workspace"],
                                "importance": int(r["importance"]),
                                "score": round(
                                    abs(float(r["relevance"])) /
                                    (1.0 + abs(float(r["relevance"]))), 4
                                ),
                            }
                            for r in rows
                        ]
            except Exception as e:
                LOGGER.debug("Erro na busca FTS5, executando fallback: %s", e)

        # 2. Fallback resiliente via LIKE e contagem de termos
        sql = """
            SELECT category, key, value, workspace, updated_at, importance
            FROM memories
            WHERE (expires_at IS NULL OR expires_at > ?)
              AND workspace = ?
        """
        params = [now, ws]
        if category:
            sql += " AND category = ?"
            params.append(category)

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(sql, params)
            rows = cur.fetchall()

        matched = []
        for row in rows:
            text_corpus = f"{row['key']} {row['value']}".lower()
            score = sum(1 for term in terms if term in text_corpus)
            if score > 0:
                matched.append({
                    "category": row["category"],
                    "key": row["key"],
                    "value": row["value"],
                    "workspace": row["workspace"],
                    "importance": int(row["importance"]),
                    "score": score * 100 + int(row["importance"]) * 2,
                })

        matched.sort(key=lambda x: (x["score"], x["importance"]), reverse=True)
        return matched[:limit]

    def list_memories(
        self,
        category: str | None = None,
        workspace: str = "personal",
        limit: int = 50,
        min_importance: int = 1,
    ) -> list[dict[str, Any]]:
        """Lista memórias do workspace, priorizando as que têm maior importância."""
        if isinstance(min_importance, bool) or not isinstance(min_importance, int) or not 1 <= min_importance <= 10:
            raise ValueError("min_importance deve ser um inteiro entre 1 e 10.")
        safe_limit = max(1, min(int(limit), 100))
        ws = self.normalize_workspace(workspace)
        now = datetime.datetime.now().isoformat()
        sql = """
            SELECT id, category, key, value, workspace, is_explicit,
                   importance, updated_at
            FROM memories
            WHERE workspace = ? AND importance >= ?
              AND (expires_at IS NULL OR expires_at > ?)
        """
        params: list[Any] = [ws, min_importance, now]
        if category:
            sql += " AND category = ?"
            params.append(category)
        sql += " ORDER BY importance DESC, updated_at DESC LIMIT ?"
        params.append(safe_limit)

        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(sql, params)
            return [dict(r) for r in cur.fetchall()]

    def backup_database(self) -> dict[str, Any]:
        """Cria snapshot consistente do SQLite em disco sem modificar a base de origem."""
        if not self.db_path.is_file():
            raise FileNotFoundError("Banco de memória não encontrado.")

        backup_dir = self.db_path.parent / "backups"
        backup_dir.mkdir(parents=True, exist_ok=True)
        timestamp = datetime.datetime.now(datetime.timezone.utc)
        filename = "jarvis_memory_" + timestamp.strftime("%Y%m%dT%H%M%S%fZ") + ".db"
        target_path = backup_dir / filename
        temporary_path = backup_dir / (filename + ".tmp")

        source: sqlite3.Connection | None = None
        destination: sqlite3.Connection | None = None
        try:
            source = self._get_connection()
            destination = sqlite3.connect(str(temporary_path), timeout=10.0)
            destination.execute("PRAGMA busy_timeout=5000")
            source.backup(destination, pages=256, sleep=0.05)
            destination.commit()
            destination.close()
            destination = None
            source.close()
            source = None

            verification = sqlite3.connect(str(temporary_path), timeout=10.0)
            try:
                integrity = verification.execute("PRAGMA quick_check").fetchone()
                if not integrity or integrity[0] != "ok":
                    raise sqlite3.DatabaseError("O backup falhou na verificação de integridade.")
            finally:
                verification.close()

            temporary_path.replace(target_path)
            return {
                "path": str(target_path),
                "size_bytes": target_path.stat().st_size,
                "created_at": timestamp.isoformat(),
                "integrity": "ok",
            }
        except Exception:
            if destination is not None:
                destination.close()
            if source is not None:
                source.close()
            temporary_path.unlink(missing_ok=True)
            raise

    def memory_stats(self, workspace: str = "personal") -> dict[str, Any]:
        """Retorna métricas de memória sem revelar os valores armazenados."""
        ws = self.normalize_workspace(workspace)
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            row = conn.execute(
                """
                SELECT COUNT(*) AS total,
                       SUM(CASE WHEN importance >= 8 THEN 1 ELSE 0 END) AS important,
                       SUM(CASE WHEN category = 'preference' THEN 1 ELSE 0 END) AS preferences,
                       SUM(CASE WHEN category = 'project' THEN 1 ELSE 0 END) AS projects,
                       SUM(CASE WHEN category = 'task' THEN 1 ELSE 0 END) AS tasks
                FROM memories
                WHERE workspace = ? AND (expires_at IS NULL OR expires_at > ?)
                """,
                (ws, now),
            ).fetchone()
            backup_dir = self.db_path.parent / "backups"
            backup_files = list(backup_dir.glob("jarvis_memory_*.db")) if backup_dir.is_dir() else []
            backup_size = sum(item.stat().st_size for item in backup_files if item.is_file())
            return {
                "workspace": ws,
                "total": int(row["total"] or 0),
                "important": int(row["important"] or 0),
                "preferences": int(row["preferences"] or 0),
                "projects": int(row["projects"] or 0),
                "tasks": int(row["tasks"] or 0),
                "fts5_available": self._fts5_available,
                "database_size_bytes": self.db_path.stat().st_size if self.db_path.is_file() else 0,
                "backup_count": len(backup_files),
                "backup_size_bytes": backup_size,
            }

    def forget(self, key: str, workspace: str | None = "personal") -> bool:
        """Delete a memory only from the requested workspace."""
        clean_key = key.strip().lower()
        ws = self.normalize_workspace(workspace)
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                "DELETE FROM memories WHERE key = ? AND workspace = ?",
                (clean_key, ws),
            )
            conn.commit()
            return cur.rowcount > 0

    def record_turn(
        self,
        session_id: str,
        role: str,
        content: str,
        workspace: str = "personal",
    ) -> None:
        """Registra uma fala na conversa atual associada ao workspace."""
        ws = self.normalize_workspace(workspace)
        if role not in {"user", "assistant", "system"}:
            raise ValueError("Invalid conversation role.")
        clean_content = content.strip()
        if self.contains_sensitive_data(clean_content):
            LOGGER.warning("Sensitive conversation content redacted before persistence.")
            clean_content = "[REDACTED_SENSITIVE_CONTENT]"
        now = datetime.datetime.now().isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO conversation_turns (session_id, role, content, workspace, timestamp)
                VALUES (?, ?, ?, ?, ?)
                """,
                (session_id, role, clean_content, ws, now),
            )
            conn.commit()

    def get_recent_turns(
        self,
        session_id: str,
        limit: int = 6,
        workspace: str | None = "personal",
    ) -> list[dict[str, str]]:
        """Return recent turns strictly scoped to one workspace and redact legacy secrets."""
        ws = self.normalize_workspace(workspace)
        safe_limit = max(1, min(int(limit), 100))
        sql = """
            SELECT role, content
            FROM conversation_turns
            WHERE session_id = ? AND workspace = ?
            ORDER BY id DESC LIMIT ?
        """
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(sql, (session_id, ws, safe_limit))
            rows = cur.fetchall()
            result: list[dict[str, str]] = []
            for row in reversed(rows):
                content = row["content"]
                if self.contains_sensitive_data(content):
                    content = "[REDACTED_SENSITIVE_CONTENT]"
                result.append({"role": row["role"], "content": content})
            return result

    def build_prompt_context(self, user_query: str, workspace: str = "personal") -> str:
        """Constrói sumário de memórias relevantes isoladas pelo workspace selecionado."""
        ws = self.normalize_workspace(workspace)
        matches = self.search_memories(user_query, workspace=ws, limit=3)
        if not matches:
            return ""
        lines = [f"Contexto relevante da memória do JARVIS [WORKSPACE: {ws.upper()}]:"]
        for m in matches:
            lines.append(f"- [{m['category'].upper()}] {m['key']}: {m['value']}")
        return "\n".join(lines)

    # -------------------------------------------------------------------------
    # Persistência de Planos, Tarefas DAG e Idempotência (Sprint 3)
    # -------------------------------------------------------------------------

    def save_plan_state(self, plan: Any) -> None:
        """Persiste ou atualiza o estado completo de um plano e suas tarefas no SQLite."""
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO plans (plan_id, session_id, correlation_id, workspace, objective, status, execution_policy, created_at, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(plan_id) DO UPDATE SET
                    status = excluded.status,
                    execution_policy = excluded.execution_policy,
                    updated_at = excluded.updated_at
                """,
                (
                    plan.plan_id,
                    plan.session_id,
                    plan.correlation_id,
                    plan.workspace,
                    plan.objective,
                    plan.status.value if hasattr(plan.status, "value") else str(plan.status),
                    plan.execution_policy,
                    plan.created_at,
                    now,
                ),
            )
            for t in plan.tasks:
                status_str = t.status.value if hasattr(t.status, "value") else str(t.status)
                risk_str = t.risk_level.value if hasattr(t.risk_level, "value") else str(t.risk_level)
                cur.execute(
                    """
                    INSERT INTO plan_tasks (
                        task_id, plan_id, skill_id, description, input_json, dependencies_json,
                        risk_level, requires_approval, status, attempts, max_attempts,
                        result_json, output, error, idempotency_key, confirmation_token
                    )
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(plan_id, task_id) DO UPDATE SET
                        status = excluded.status,
                        attempts = excluded.attempts,
                        result_json = excluded.result_json,
                        output = excluded.output,
                        error = excluded.error,
                        confirmation_token = excluded.confirmation_token
                    """,
                    (
                        t.task_id,
                        plan.plan_id,
                        t.skill_id,
                        t.description,
                        json.dumps(t.input, ensure_ascii=False),
                        json.dumps(t.dependencies, ensure_ascii=False),
                        risk_str,
                        1 if t.requires_approval else 0,
                        status_str,
                        t.attempts,
                        t.max_attempts,
                        json.dumps(t.result, ensure_ascii=False) if t.result else None,
                        t.output,
                        t.error,
                        t.idempotency_key,
                        None,
                    ),
                )
            conn.commit()

    def update_plan_status(self, plan_id: str, status_str: str) -> None:
        """Atualiza unicamente o status do plano."""
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute("UPDATE plans SET status = ?, updated_at = ? WHERE plan_id = ?", (status_str, now, plan_id))
            conn.commit()

    def update_task_state(self, plan_id: str, task: Any) -> None:
        """Atualiza o estado de uma tarefa específica do plano."""
        status_str = task.status.value if hasattr(task.status, "value") else str(task.status)
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                UPDATE plan_tasks SET
                    status = ?,
                    attempts = ?,
                    result_json = ?,
                    output = ?,
                    error = ?,
                    confirmation_token = ?
                WHERE plan_id = ? AND task_id = ?
                """,
                (
                    status_str,
                    task.attempts,
                    json.dumps(task.result, ensure_ascii=False) if task.result else None,
                    task.output,
                    task.error,
                    None,
                    plan_id,
                    task.task_id,
                ),
            )
            conn.commit()

    def get_plan_state(self, plan_id: str) -> dict[str, Any] | None:
        """Carrega plano e tarefas do SQLite."""
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT * FROM plans WHERE plan_id = ?", (plan_id,))
            plan_row = cur.fetchone()
            if not plan_row:
                return None

            cur.execute("SELECT * FROM plan_tasks WHERE plan_id = ? ORDER BY rowid ASC", (plan_id,))
            tasks_rows = cur.fetchall()

            plan_dict = dict(plan_row)
            plan_dict["tasks"] = [dict(tr) for tr in tasks_rows]
            for t in plan_dict["tasks"]:
                t["input"] = json.loads(t["input_json"]) if t.get("input_json") else {}
                t["dependencies"] = json.loads(t["dependencies_json"]) if t.get("dependencies_json") else []
                t["result"] = json.loads(t["result_json"]) if t.get("result_json") else {}
            return plan_dict

    def list_interrupted_plans(self) -> list[dict[str, Any]]:
        """Retorna planos que estavam em execução ou foram interrompidos."""
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT plan_id FROM plans WHERE status IN ('running', 'waiting_approval', 'interrupted', 'recovery_required')")
            rows = cur.fetchall()
            plans: list[dict[str, Any]] = []
            for r in rows:
                p = self.get_plan_state(r["plan_id"])
                if p:
                    plans.append(p)
            return plans

    def record_idempotency(self, key: str, plan_id: str, task_id: str, result: dict[str, Any]) -> None:
        """Grava resultado para chave de idempotência."""
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT OR REPLACE INTO idempotency_records (idempotency_key, plan_id, task_id, result_json, created_at)
                VALUES (?, ?, ?, ?, ?)
                """,
                (key, plan_id, task_id, json.dumps(result, ensure_ascii=False), now),
            )
            conn.commit()

    def get_idempotency(self, key: str) -> dict[str, Any] | None:
        """Recupera resultado prévio de operação idempotente."""
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute("SELECT result_json FROM idempotency_records WHERE idempotency_key = ?", (key,))
            row = cur.fetchone()
            if row and row["result_json"]:
                return json.loads(row["result_json"])
        return None

    def log_plan_event(
        self,
        plan_id: str,
        event_type: str,
        task_id: str | None = None,
        payload: dict[str, Any] | None = None,
    ) -> None:
        """Registra evento na trilha de auditoria de execução de planos."""
        now = datetime.datetime.now(datetime.timezone.utc).isoformat()
        with self._get_connection() as conn:
            cur = conn.cursor()
            cur.execute(
                """
                INSERT INTO plan_execution_events (plan_id, task_id, event_type, payload_json, timestamp)
                VALUES (?, ?, ?, ?, ?)
                """,
                (
                    plan_id,
                    task_id,
                    event_type,
                    json.dumps(payload or {}, ensure_ascii=False),
                    now,
                ),
            )
            conn.commit()
