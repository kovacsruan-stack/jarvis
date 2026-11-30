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

### 2.1. Isolamento em Sandbox e Núcleo Imutável
- **Proteção do Núcleo (`IMMUTABLE_CORE_FILES`):** Arquivos vitais de segurança (`bridge/policy.mjs`, `bridge/agent/claim_guard.mjs`, `bridge/agent/model_registry.mjs`) são marcados como **somente leitura**. Tentativas de alterar políticas R0–R4 ou desativar o `FREE_ONLY_MODE` são sumariamente rejeitadas pelo `SelfCodingSandboxManager`.
- **Prevenção de Path Traversal e Symlinks:** Todo caminho é rigorosamente normalizado e verificado para impedir escape de diretórios.
- **Transações Atômicas de Código:** Gravação de patches em arquivos `.tmp` seguros antes da substituição atômica.

### 2.2. Fábrica Dinâmica de Plugins (`DynamicPluginManager`)
- Permite carregar novas ferramentas sob demanda com validação de schema Zod em tempo real, sem necessidade de reiniciar o Electron ou o servidor da Bridge.
- Suporta registro, execução e descarregamento (`hot-reload`) com isolamento de namespace.

### 2.3. Memória SQLite v8: Lições Aprendidas e Agendador de Tarefas
- **Tabela `learned_lessons`:** Registra padrões de erro, causa-raiz e solução (`error_pattern`, `root_cause`, `solution`). Incrementa contadores de recorrência para impedir a repetição de falhas conhecidas de compilação ou importação.
- **Tabela `scheduled_tasks`:** Gerencia tarefas periódicas com cron de cinco campos, intervalos (`every:5m`) ou pontuais (`at:ISO-8601`), persistindo status e histórico de execução.

### 2.4. Agendador Proativo Autônomo (`ProactiveScheduler`)
- Opera em background com custo desprezível de CPU (<0.1%) usando timeouts desreferenciados (`unref()`).
- Executa monitoramento contínuo da pressão de hardware (GTX 1650 4GB VRAM) e dispara alertas antes do esgotamento de recursos.

### 2.5. Diagnóstico Web Local (`LocalWebDiagnostic`)
- Inspeciona aplicações web locais rodando em `localhost`/`127.0.0.1`.
- Identifica overlays de erro do Vite, exceções não tratadas de JavaScript e páginas em branco, permitindo que o time de engenharia corrija interfaces visuais de forma autônoma.

---

## 3. Resumo de Testes e Governança

- **Node.js Test Runner:** 954 testes aprovados (0 falhas, 3 skipped WSL).
- **Python Pytest:** 250 testes aprovados (0 falhas).
- **Promptfoo Red-Teaming:** 22/22 ataques e injeções bloqueados (100% de conformidade de segurança).
- **Linters:** 0 erros e 0 warnings no `oxlint` e `ruff check`.
- **Compilação:** Vite/React/Electron build em ~2 segundos.
