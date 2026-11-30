# JARVIS Desktop 2.0 — Estratégia de Memória Persistente e Recuperação

**Data:** 30 de Novembro de 2026  
**Banco de Dados:** SQLite 3 (WAL mode)  
**Versão Atual do Esquema:** Schema v6  
**Módulos:** `core/python/src/jarvis/memory/database.py` e `bridge/legacy-core.mjs`

---

## 1. Arquitetura da Memória

O JARVIS utiliza o SQLite como única fonte canônica de verdade para histórico conversacional, fatos duradouros, preferências do usuário e planos de execução.

### Camadas de Armazenamento
1. **Histórico Recente (`conversation_turns`):** Armazena turnos sequenciais da sessão com timestamp, papel (`user`, `assistant`, `tool`) e isolamento por workspace. Utilizado para contexto imediato da conversa.
2. **Memória de Longo Prazo (`memories`):** Armazena entidades discretas categorizadas (`fact`, `preference`, `project`, `task`), indexadas por chave única por workspace: `UNIQUE(workspace, key)`.
3. **Índice Textual Rápido (`memories_fts`):** Tabela virtual FTS5 que sincroniza automaticamente via triggers SQLite (`AFTER INSERT`, `AFTER UPDATE`, `AFTER DELETE`) e fornece pontuação BM25 em menos de 3 milissegundos.

---

## 2. Escala de Importância (1 a 10)

Implementada na migração v6 para permitir recuperação hierárquica:
- **1 a 4:** Informações contextuais temporárias ou de baixo impacto.
- **5 a 7:** Fatos e preferências padrão (default: 5).
- **8 a 10:** Informações essenciais declaradas explicitamente pelo usuário (priorizadas nas buscas e preservadas em limpezas).

```sql
ALTER TABLE memories ADD COLUMN importance INTEGER NOT NULL DEFAULT 5 CHECK (importance BETWEEN 1 AND 10);
CREATE INDEX idx_memories_workspace_importance ON memories(workspace, importance DESC, updated_at DESC);
```

---

## 3. Isolamento Estrito de Workspaces

O banco de dados rejeita qualquer tentativa de consulta cruzada entre os cinco workspaces oficiais:
- `personal`: Fatos cotidianos e preferências pessoais do usuário.
- `ads`: Métricas, campanhas e projetos de marketing.
- `development`: Arquitetura, repositórios e código fonte.
- `treinador_ruan`: Conteúdos, treinos e clientes de consultoria.
- `studio_rk`: Identidade visual, mídia e design.

Workspaces confidenciais nunca enviam dados para provedores de nuvem; suas operações são atendidas exclusivamente pelo Ollama local.

---

## 4. Política de Privacidade e Sanitização

O método `MemoryManager.contains_sensitive_data()` analisa todo texto antes da gravação e bloqueia sumariamente:
- Padrões de senhas e segredos (`senha:`, `password=`).
- Tokens de autenticação e chaves de API (`sk-`, `ghp_`, `Bearer`).
- Números de cartões de crédito e CPFs brasileiros.

---

## 5. Estratégia de Backup Atômico

- O método `backup_database()` utiliza a API nativa de backup do SQLite (`source.backup(destination)`), gerando cópias pontuais e consistentes sem travar as operações de leitura dos agentes.
- Cada backup é verificado imediatamente através de `PRAGMA quick_check`. Cópias corrompidas são excluídas na hora.
- Backups são armazenados com carimbo de data/hora ISO UTC em subdiretório local dedicado `backups/`, preservando sempre os históricos anteriores.

### Persistência operacional de tarefas (30/11/2026)

A ferramenta `manage_tasks` agora mantém tarefas entre reinicializações do JARVIS em `%USERPROFILE%\.jarvis\tasks.json`. Cada workspace é uma coleção separada. Operações suportadas: `add`, `list`, `update`, `complete` e `delete`.

Controles: máximo de 100 workspaces, 1.000 tarefas por workspace, título até 200 caracteres, descrição até 2.000 caracteres, datas ISO validadas, prioridade enumerada, serialização de gravações no mesmo processo e escrita atômica. Se o JSON estiver inválido, a operação falha sem sobrescrever o arquivo.

**Limite conhecido:** o lock é por processo Node. Para múltiplas instâncias independentes do JARVIS gravando simultaneamente no mesmo arquivo, a próxima evolução deve migrar essa store para SQLite com transações e constraints.

### Redação de segredos no contexto conversacional

Antes de qualquer mensagem de histórico chegar ao provedor, o resumidor agora redige padrões comuns de chaves API, tokens Bearer, JWT e campos estruturados sensíveis (password, token, secret, authorization e credential), inclusive dentro de argumentos JSON de tool calls. O sinal redactedSecrets é exposto na telemetria cognitiva. Tarefas também rejeitam campos com credenciais em vez de persistir esses valores.

### Lições aprendidas e tarefas agendadas (schema v8)

- Lições aprendidas validam categoria, tamanho e confiança (0–1), rejeitam segredos e limitam buscas a 100 resultados.
- Tarefas agendadas aceitam apenas notify, remind e check_condition; cron/intervalo e datas são validados, payload limitado a 4 KB e segredos rejeitados.
- Listagem e atualização de execução são sempre limitadas ao workspace; uma colisão de task_id entre workspaces não pode sobrescrever dados de outro espaço.
- A tabela oferece persistência, mas ainda não existe um worker de scheduler que execute essas tarefas automaticamente. Nenhum comando arbitrário ou shell é executado por essa camada.
