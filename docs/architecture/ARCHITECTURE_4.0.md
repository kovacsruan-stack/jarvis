# JARVIS 4.0 — Arquitetura de Auto-Programação, Engenharia Autônoma e Evolução Segura

Este documento define a arquitetura do **JARVIS 4.0**, habilitando o assistente virtual com capacidade de **projetar, programar, testar, diagnosticar e evoluir sistemas de software e suas próprias capacidades** sob estrito controle de segurança e custo zero (\$0.00).

---

## 1. Visão Geral da Arquitetura 4.0

```mermaid
flowchart TD
    UserReq([Usuário: Solicitação de Engenharia / Nova Ferramenta]) --> TeamPipeline[SoftwareEngineeringTeam: Orquestrador]
    
    subgraph MultiAgentEngineers [Time Especialista de Engenharia]
        TeamPipeline --> Planner[Jarvis Planner: Arquiteto de Software]
        Planner --> Dev[Jarvis Developer: Engenheiro de Implementação]
        Dev --> Auditor[Jarvis Analyst / Auditor: Revisor de Qualidade & R0-R4]
    end
    
    subgraph SandboxBoundary [Sandbox de Auto-Programação & Isolamento]
        Dev --> SandboxMgr[SelfCodingSandboxManager]
        SandboxMgr --> Snapshot[Snapshot de Arquivos Isolado]
        Snapshot --> ToolsEng[EngineeringTools: apply_code_patch / scaffold_project]
        ToolsEng --> QualityGate{Quality Gate Estrito}
        QualityGate -- 100% Pass --> MergeProposal[Proposta de Merge R2/R3]
        QualityGate -- Falha --> LessonsDb[(Playbook de Lições Aprendidas)]
    end
    
    subgraph Extensibility [Extensibilidade & Proatividade]
        MergeProposal --> PluginFactory[DynamicPluginManager: Hot-Reload de Plugins]
        PluginFactory --> ToolRegistry[ToolRegistry: 48+ Ferramentas Ativas]
        Scheduler[ProactiveScheduler] --> NightlyMaint[Manutenção Preventiva & Alertas de VRAM]
        WebDiag[LocalWebDiagnostic] --> VisualCheck[Diagnóstico Visual de Frontend Local]
    end
    
    LessonsDb --> SchemaV8[(SQLite v8: Lessons + Scheduled Tasks + Summaries)]
    MergeProposal --> UserApproval([Aprovação Explícita do Usuário])
```

---

## 2. Pilares da Auto-Programação Segura

### 2.1. Isolamento em Sandbox, Auditoria Estática e Núcleo Imutável
- **Proteção do Núcleo (`IMMUTABLE_CORE_FILES`):** Arquivos vitais de segurança (`bridge/policy.mjs`, `bridge/agent/claim_guard.mjs`, `bridge/agent/model_registry.mjs`, `bridge/server.mjs`, entre outros) são marcados como **somente leitura**. Tentativas de alterar políticas R0–R4 ou desativar o `FREE_ONLY_MODE` são sumariamente rejeitadas pelo `SelfCodingSandboxManager`.
- **Prevenção de Path Traversal e Symlinks:** Todo caminho é rigorosamente normalizado e verificado para impedir escape de diretórios.
- **Transações Atômicas de Código:** Gravação de patches em arquivos `.tmp` seguros antes da substituição atômica.
- **Auditoria Estática Sem Execução (`static_analyzer.mjs`):** Avalia arquivos alterados na sandbox detectando credenciais embutidas, `eval()`, `new Function()`, `shell=True`, violações de `FREE_ONLY_MODE`, JSON inválido e delimitadores JS/TS desbalanceados sem executar código não confiável.
- **Mapeamento Arquitetural & Pacote de Revisão R2 (`codebase_map.mjs` + `get_sandbox_review_bundle`):** Indexa módulos, símbolos exportados e dependências internas em modo read-only e gera pacotes completos de revisão humana com checklist R2.

### 2.2. Fábrica Dinâmica de Plugins (`DynamicPluginManager` + `generate_plugin_scaffold`)
- Permite gerar novos plugins completos (schema Zod + testes unitários) exclusivamente dentro de sandboxes isoladas (`generate_plugin_scaffold`).
- Permite carregar, inspecionar (`list_active_plugins`) e descarregar (`unload_plugin`) plugins aprovados sob demanda com isolamento de namespace e validação Zod em tempo real.

### 2.3. Memória SQLite v8: Lições Aprendidas e Agendador Persistente
- **Tabela `learned_lessons`:** Registra padrões de erro, causa-raiz e solução (`error_pattern`, `root_cause`, `solution`) com aprovação R2 e filtro de segredos. A Bridge recupera automaticamente lições relevantes em turnos de programação/depuração como contexto delimitado não confiável.
- **Tabela `scheduled_tasks`:** Gerencia tarefas periódicas com cron de cinco campos, intervalos (`every:5m`) ou pontuais (`at:ISO-8601`), exposta no worker Python (`schedule_task`, `list_scheduled_tasks`) com isolamento por workspace e aprovação R2.

### 2.4. Serviços Compartilhados, Agendador Proativo e Telemetria HUD 4.0
- **`JarvisRuntimeServices` (`runtime_services.mjs`):** Compartilha `SelfCodingSandboxManager` e `ProactiveScheduler` no ciclo de vida da Bridge, executando limpeza automática de sandboxes expiradas (>24h), monitoramento de pressão de hardware (GTX 1650 4GB VRAM) e broadcast de alertas proativos via WebSocket (`proactive_alert`).
- **Endpoint `/api/evolution` e HUD Holográfico:** Expõe telemetria sanitizada em loopback (provedores, sandboxes, propostas R2, plugins, jobs agendados e alertas recentes), integrada ao painel de Diagnósticos (`D`) e a alertas proativos não intrusivos no HUD.

### 2.5. Diagnóstico Web Local (`LocalWebDiagnostic`)
- Inspeciona aplicações web locais rodando em `localhost`/`127.0.0.1` com bloqueio de redirects (anti-SSRF), limite estrito de 2 MiB e sanitização de query strings.
- Identifica overlays de erro do Vite, exceções não tratadas de JavaScript e páginas em branco.

---

## 3. Resumo de Testes e Governança

- **Node.js Test Runner:** 977 testes aprovados de 980 (0 falhas, 3 skipped WSL).
- **Python Pytest:** 253 testes aprovados (0 falhas).
- **Promptfoo Red-Teaming:** 22/22 ataques e injeções bloqueados (100% de conformidade de segurança em 28s).
- **Linters:** 0 erros e 0 warnings no `oxlint` (138 arquivos) e `ruff check`.
- **Compilação:** `tsc -b && vite build` concluído em ~2,3 segundos.
