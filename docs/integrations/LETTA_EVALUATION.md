# Avaliação Arquitetural — Letta Code no JARVIS Desktop

**Estado:** Documento de Decisão Arquitetural (ADR) & Especificação de Integração  
**Data:** 2026-11-30  
**Classificação:** Laboratório de Reflexão e Pesquisa (Isolado)  

---

## 1. Contexto e Identidade

O [Letta Code](https://github.com/letta-ai/letta-code) (anteriormente associado ao ecossistema MemGPT/Letta) propõe um paradigma de agentes com gerenciamento explícito de estado de memória e capacidade de auto-evolução através de reflexão contínua.

No ecossistema **JARVIS Desktop**, o agente primário de produção é o **AgentRunner**, operando sobre a **JARVIS Bridge** (Node.js/Electron) e o **Python Core Worker** com memória persistente SQLite.

### Decisão Arquitetural Fundamental

> **Letta Code NÃO substitui o AgentRunner de produção nem atua como controlador em tempo real do assistente.**
> 
> Ele é integrado exclusivamente como um **laboratório de pesquisa e reflexão offline**, em ambiente controlado e isolado (`researchHarness`), subordinado às regras de governança e avaliação do JARVIS.

---

## 2. Matriz de Responsabilidades

| Dimensão | JARVIS AgentRunner (Produção) | Letta Code (Laboratório Isolado) |
|---|---|---|
| **Ciclo de Vida** | Execução contínua no Electron/Bridge | Sessões sob demanda em worktree isolada |
| **Interface do Usuário** | Holograma 3D, React, Three.js, Áudio Real | Sem acesso à UI direta ou ao pipeline de áudio |
| **Fonte da Verdade** | SQLite persistente (`jarvis.db`) com isolamento de workspaces | Cópia de trabalho somente leitura para análise de reflexão |
| **Segurança e Risco** | Políticas R0–R4, aprovação de token único e audit trail | Sem permissão de mutação ou execução de comandos do sistema |
| **Custo de Operação** | $0.00 garantido (`FREE_ONLY_MODE=true`, modelos locais e provedores gratuitos) | Estritamente local (`JARVIS_LETTA_BACKEND=local`, Ollama local) |
| **Promoção de Código** | N/A (Produção fixa) | Requer testes de regressão (Promptfoo) e aprovação humana explícita |

---

## 3. Arquitetura de Isolamento

```text
+-------------------------------------------------------------+
|                     JARVIS DESKTOP                          |
|                                                             |
|  [Electron UI] <---> [Voice Pipeline] <---> [Hologram 3D]   |
|                             |                               |
|                     [JARVIS Bridge]                         |
|                             |                               |
|                    [AgentRunner Core]                       |
|                             |                               |
|                 [SQLite Memory / Workspaces]                |
+-------------------------------------------------------------+
                              |
                     (Snapshot Sanitizado)
                              v
+-------------------------------------------------------------+
|             LABORATÓRIO DE PESQUISA (LETTA CODE)            |
|                                                             |
|  - Git Worktree Isolada (`.research/letta/`)                |
|  - Roteamento exclusivo para Ollama local (qwen2.5-coder)   |
|  - Análise de padrões de conversação e resumo de memórias   |
|  - Geração de hipóteses e sugestões de refatoração          |
+-------------------------------------------------------------+
                              |
                    (Sugestões em JSON)
                              v
+-------------------------------------------------------------+
|                 PORTÃO DE PROMOÇÃO & QUALIDADE              |
|                                                             |
|  1. Avaliação automatizada de segurança (Promptfoo)         |
|  2. Bateria completa de testes (npm test, pytest)           |
|  3. Revisão humana obrigatória (Proibido auto-merge)        |
+-------------------------------------------------------------+
```

---

## 4. Salvaguardas Mandatórias

1. **Backend Local Exclusivo:** A configuração rejeita qualquer endpoint cloud para o Letta. A variável `JARVIS_LETTA_BACKEND` deve ser estritamente `local`.
2. **Proibição de Auto-Merge:** Nenhuma sugestão, skill sintetizada ou ajuste gerado pelo Letta pode ser mesclado diretamente ao código fonte da aplicação sem revisão humana e aprovação formal.
3. **Isolamento de Credenciais:** Nenhuma chave do Windows Credential Manager ou dado confidencial é passado para o contexto do Letta.
4. **Respeito aos Workspaces:** Dados dos workspaces privados (`treinador_ruan`, `studio_rk`, `development`) nunca alimentam o laboratório sem autorização contextual.
