# JARVIS Desktop 4.0 — Catálogo Oficial de Ferramentas

**Data:** 30 de Novembro de 2026  
**Status:** Consolidado, Expandido e Auditado  
**Total de Ferramentas Registradas no Núcleo e Bridge:** 61 ferramentas

---

## 1. Ferramentas do Núcleo Persistente (`jarvis_core` - 24 Ferramentas)

| Ferramenta | Descrição | Risco | Modo |
|---|---|---|---|
| `get_memory_context` | Recupera contexto de memória recente e relevante para a intenção atual | R0 | Read-Only |
| `search_memory` | Busca textual via FTS5 BM25 no workspace selecionado | R0 | Read-Only |
| `find_learned_lessons` | Recupera soluções verificadas por categoria ou padrão de erro, com isolamento de workspace | R0 | Read-Only |
| `record_learned_lesson` | Registra padrão, causa raiz e solução após aprovação R2 e filtro de dados sensíveis | R2 | Requer Aprovação |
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

## 4. Ferramentas de Engenharia em Sandbox (jarvis_self_coding — 10 Ferramentas)

| Ferramenta | Descrição | Risco | Modo |
|---|---|---|---|
| create_evolution_sandbox | Cria snapshot do repositório em diretório temporário isolado por caminho | R2 | Modo de escrita |
| run_sandbox_quality_gate | Executa auditoria estática (segredos, sintaxe, primitivas perigosas, FREE_ONLY_MODE) e mantém execução de scripts bloqueada sem isolamento de processos | R0 | Read-Only |
| propose_evolution | Registra proposta para revisão manual R2 com resumo da auditoria estática; não cria branch nem executa merge | R2 | Modo de escrita |
| discard_evolution_sandbox | Remove somente a sandbox identificada | R2 | Modo de escrita |
| read_file_range | Lê intervalo limitado de linhas no repositório ou sandbox | R0 | Read-Only |
| apply_code_patch | Aplica patch somente dentro de sandbox; exige sandboxId | R2 | Modo de escrita |
| scaffold_project | Gera projetos Node ou FastAPI somente dentro de sandbox | R2 | Modo de escrita |
| get_code_diff | Compara conteúdo proposto sem alterar arquivos | R0 | Read-Only |
| generate_plugin_scaffold | Gera estrutura completa de plugin Zod (`index.mjs` + teste unitário) exclusivamente dentro de sandbox isolada | R2 | Modo de escrita |
| develop_software_feature | Orquestra o pipeline autônomo de 3 fases (Arquitetura -> Implementação em Sandbox -> Auditoria Estática e Proposta R2) conectado ao executor real | R2 | Modo de escrita |

## 5. Inspeção Arquitetural, Plugins e Agendador (jarvis_evolution / jarvis_plugins / jarvis_scheduler — 8 Ferramentas)

| Ferramenta | Namespace | Descrição | Risco | Modo |
|---|---|---|---|---|
| list_evolution_sandboxes | `jarvis_evolution` | Lista sandboxes de evolução ativas, arquivos modificados e status da auditoria estática | R0 | Read-Only |
| inspect_sandbox_proposal | `jarvis_evolution` | Inspeciona detalhes, quality gate e proposta R2 de uma sandbox específica | R0 | Read-Only |
| get_sandbox_review_bundle | `jarvis_evolution` | Gera pacote de revisão humana (arquivos criados/modificados, prévia, auditoria estática e checklist R2) | R0 | Read-Only |
| inspect_project_architecture | `jarvis_evolution` | Mapeia arquitetura do projeto (módulos por linguagem, símbolos exportados e dependências internas) | R0 | Read-Only |
| list_active_plugins | `jarvis_plugins` | Lista plugins dinâmicos ativos e suas ferramentas registradas | R0 | Read-Only |
| unload_plugin | `jarvis_plugins` | Descarrega plugin ativo e remove suas ferramentas com segurança | R2 | Modo de escrita |
| list_scheduled_tasks | `jarvis_scheduler` | Lista tarefas proativas agendadas, intervalos e status | R0 | Read-Only |
| toggle_scheduled_task | `jarvis_scheduler` | Habilita ou desabilita uma tarefa proativa agendada | R2 | Modo de escrita |

## 6. Verificação Visual Local (jarvis — 1 Ferramenta)

| Ferramenta | Descrição | Risco | Modo |
|---|---|---|---|
| inspect_local_web_app | Inspeciona apenas loopback, bloqueia redirects e limita a resposta a 2 MiB | R0 | Read-Only |

### Serviços Compartilhados e Segurança de Execução (4.0)

- `JarvisRuntimeServices`: gerencia `SelfCodingSandboxManager`, `ProactiveScheduler` (com limpeza automática de sandboxes >24h e broadcast de alertas proativos ao HUD via WebSocket) e endpoint somente leitura `/api/evolution`.
- `DynamicPluginManager`: plugins em processo exigem aprovação explícita, schema Zod e write mode; não carrega código arbitrário de arquivos automaticamente.
- `StaticAnalyzer`: auditoria estática sem execução detecta credenciais embutidas, `eval()`, `new Function()`, `shell=True`, violações de `FREE_ONLY_MODE`, JSON inválido e delimitadores desbalanceados.
- `SoftwareEngineeringTeam`: orquestra arquitetura, desenvolvimento e auditoria via executor real; recusa execução simulada e nunca aplica merge automático sem revisão humana R2.
- A sandbox atual isola arquivos, mas não processos do Windows. Por isso o quality gate não executa código gerado nem npm scripts; merge automático permanece bloqueado até existir isolamento real de processos (Windows Sandbox ou container restrito).