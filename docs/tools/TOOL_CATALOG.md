# JARVIS Desktop 3.0 — Catálogo Oficial de Ferramentas

**Data:** 30 de Novembro de 2026  
**Status:** Consolidado, Expandido e Auditado  
**Total de Ferramentas Ativas no Núcleo e Bridge:** 40 ferramentas

---

## 1. Ferramentas do Núcleo Persistente (`jarvis_core` - 22 Ferramentas)

| Ferramenta | Descrição | Risco | Modo |
|---|---|---|---|
| `get_memory_context` | Recupera contexto de memória recente e relevante para a intenção atual | R0 | Read-Only |
| `search_memory` | Busca textual via FTS5 BM25 no workspace selecionado | R0 | Read-Only |
| `save_memory` | Grava fato, preferência ou projeto com importância de 1 a 10 | R2 | Requer Aprovação |
| `list_memory` | Lista memórias do workspace ordenadas por importância e data | R0 | Read-Only |
| `get_memory_stats` | Retorna contagens de memórias, fatos importantes e backups | R0 | Read-Only |
| `backup_memory_database`| Cria snapshot consistente do SQLite com verificação PRAGMA | R1 | Ação Local |
| `delete_memory` | Exclui memória específica do workspace | R2 | Requer Aprovação |
| `get_recent_history` | Recupera os últimos turnos conversacionais | R0 | Read-Only |
| `list_workspaces` | Lista os cinco workspaces autorizados | R0 | Read-Only |
| `get_intent_classification` | Classifica a intenção da mensagem via Python | R0 | Read-Only |
| `get_system_status` | Status do worker Python e versão do esquema | R0 | Read-Only |
| `open_app` | Abre aplicativo da allowlist segura | R1 | Reversível |
| `search_file` | Busca de arquivos em diretórios autorizados | R0 | Read-Only |
| `home_assistant_status` | Verifica conectividade e disponibilidade do Home Assistant | R0 | Read-Only |
| `list_home_assistant_entities` | Lista entidades seguras por domínio | R0 | Read-Only |
| `get_home_assistant_entity_state` | Consulta estado de entidade específica | R0 | Read-Only |
| `control_home_assistant`| Controla lâmpadas ou ativa cenas autorizadas | R2 | Requer Aprovação |
| `execute_plan` | Inicia execução de plano DAG de tarefas | R2 | Requer Aprovação |
| `approve_plan` | Concede token de aprovação para tarefa em espera | R2 | Requer Aprovação |
| `cancel_plan` | Cancela execução de plano ativo | R1 | Reversível |
| `get_plan_status` | Consulta estado e eventos de plano persistido | R0 | Read-Only |
| `get_audit_summary` | Retorna histórico sanitizado de auditoria | R0 | Read-Only |

---

## 2. Ferramentas Auxiliares e de Hardware (`assistant_tools` e Determinísticas - 11 Ferramentas)

| Ferramenta | Módulo | Descrição | Risco |
|---|---|---|---|
| `basic_calculator` | `basic_calculator.mjs` | Aritmética, porcentagem, raiz quadrada, potência e hipotenusa | R0 |
| `financial_calculator` | `financial_calculator.mjs` | Juros compostos, aportes, margem sobre venda e projeções | R0 |
| `get_current_datetime` | `assistant_tools.mjs` | Data, hora exata e fuso horário IANA | R0 |
| `convert_units` | `assistant_tools.mjs` | Conversão de comprimento, massa, volume, velocidade, temp, dados | R0 |
| `calculate_date_difference` | `assistant_tools.mjs` | Diferença exata em dias e semanas entre datas ISO | R0 |
| `calculate_date_offset` | `assistant_tools.mjs` | Adição/subtração de dias de calendário sem desvio de fuso | R0 |
| `analyze_text` | `assistant_tools.mjs` | Contagem de palavras, frases, leitura estimada sem guardar texto | R0 |
| `get_system_resources` | `assistant_tools.mjs` | CPU, RAM, paginação do Windows, memória do processo, espaço livre em disco e GPU | R0 |
| `get_local_ai_runtime` | `assistant_tools.mjs` | Modelos instalados e carregados no Ollama, uso de VRAM | R0 |
| `display` | `displayServer` | Projeta dados e cartões visuais no holograma 3D HUD | R0 |
| `blade` | `displayServer` | Abre lâminas laterais estruturadas de informação | R0 |

---

## 3. Novas Ferramentas Práticas (`practical_tools.mjs` - 7 Ferramentas)

| Ferramenta | Módulo | Descrição | Risco |
|---|---|---|---|
| `search_document` | `practical_tools.mjs` | Busca textual delimitada dentro de documentos/código do workspace | R0 |
| `analyze_project_code` | `practical_tools.mjs` | Contagem de arquivos por extensão, diretórios e maiores arquivos | R0 |
| `manage_tasks` | `practical_tools.mjs` | Gestão de tarefas e lembretes (add, list, complete, delete) por workspace | R1 |
| `compare_texts` | `practical_tools.mjs` | Diff determinístico entre dois textos com índice de similaridade | R0 |
| `network_diagnostic` | `practical_tools.mjs` | Teste seguro de latência de porta e conectividade sem shell | R0 |
| `get_activity_report` | `practical_tools.mjs` | Relatório consolidado de métricas da sessão ativa | R0 |
| `export_report` | `practical_tools.mjs` | Gravação segura de relatórios formatados em Markdown no workspace | R1 |


### Alterações nas ferramentas práticas

- `manage_tasks`: persistência local por workspace; operações `add/list/update/complete/delete`; validação de datas, tamanho e prioridade; serialização e escrita atômica.
- `Jarvis Developer`: recebe também `search_document`, `analyze_project_code`, `compare_texts` e `export_report`.
- `Jarvis System`: recebe `network_diagnostic` e `get_activity_report`.
- `Jarvis Planner`: recebe `manage_tasks` e `get_activity_report`.
- Ferramentas sensíveis continuam limitadas por especialista e políticas R0-R4.
