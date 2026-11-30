# JARVIS Desktop 2.0 — Arquitetura de Inteligência, Hardware e Automação

**Data:** 30 de Novembro de 2026  
**Repositório:** `D:\GitHub\jarvis-main\jarvis-main`  
**Objetivo:** Assistente multimodal de elite, com inteligência local, memória SQLite duradoura, governança de risco R0–R4 e otimização para 16 GB RAM / 4 GB VRAM (GTX 1650).

---

## 1. Visão Geral da Arquitetura

O JARVIS Desktop 2.0 adota uma estrutura em camadas, separando rigorosamente a interface visual e auditiva da execução de modelos neurais e ferramentas de sistema.

```text
+-----------------------------------------------------------------------------------+
|                            CAMADA DE APRESENTAÇÃO (UI)                            |
|                                                                                   |
|  [Holograma 3D Three.js]   [Interface React 19]   [HUD Blades]   [Voz/VAD Vosk]   |
+-----------------------------------------------------------------------------------+
                                         │  (WebSocket / IPC Seguro)
                                         ▼
+-----------------------------------------------------------------------------------+
|                             JARVIS BRIDGE (Node.js 24)                            |
|                                                                                   |
|  [ProcessSupervisor]  [ClaimGuard]  [TaskRouter]  [JarvisAgentCoordinator]        |
|                                                                                   |
|  [ProviderRouter ($0.00)]                                                         |
|    ├── Ollama Local (qwen3:1.7b, qwen2.5-coder:3b)                                 |
|    ├── Gemini Provedor Gratuito (Fallback 1)                                      |
|    └── OpenRouter Provedor :free (Fallback 2)                                     |
|                                                                                   |
|  [HardwareResourceManager & ModelLifecycleManager]                                |
|    └── Monitora CPU, RAM, GTX 1650 (VRAM), Disco e Ciclo de Vida Ollama           |
+-----------------------------------------------------------------------------------+
                                         │  (Stdio IPC Tipado / JSON-RPC)
                                         ▼
+-----------------------------------------------------------------------------------+
|                        NÚCLEO PERSISTENTE (Python 3.13)                           |
|                                                                                   |
|  [MemoryManager (SQLite Schema v6)]                                               |
|    ├── FTS5 BM25 + Fallback LIKE                                                  |
|    ├── Workspaces Isolados (personal, ads, dev, treinador_ruan, studio_rk)        |
|    ├── Escala de Importância (1 a 10)                                             |
|    └── Snapshots Atômicos (PRAGMA quick_check)                                    |
|                                                                                   |
|  [Policy Engine & Risk Model R0-R4]                                               |
|    ├── R0 (Consulta) / R1 (Ação Reversível)                                        |
|    ├── R2/R3 (Aprovação Explícita de Token Único)                                  |
|    └── R4 (Bloqueio Sumário de PowerShell, Registry, Services e UAC)              |
|                                                                                   |
|  [DAG Task Planner & ExecutionManager]                                            |
|  [Home Assistant Client (Localhost / Bearer Token / R0-R2)]                        |
|  [Windows Accessibility Worker (pywinauto)]                                       |
+-----------------------------------------------------------------------------------+
```

---

## 2. Princípios Arquiteturais Inegociáveis

1. **Custo $0.00 Garantido:** Toda a operação do JARVIS é mantida com modelos locais (`Ollama`) ou camadas gratuitas de provedores de nuvem (`FREE_ONLY_MODE=true`).
2. **Exclusão de Alucinações de Execução (`ClaimGuard`):** Nenhuma mensagem alegando que uma ação foi feita (ex.: "enviei e-mail", "transferi valor", "alterei arquivo") é transmitida ao usuário sem a execução bem-sucedida e confirmada da respectiva ferramenta.
3. **Cálculo Determinístico em CPU:** Operações aritméticas e financeiras não são delegadas à imaginação de modelos de 1.7B ou 3B; elas passam pelo pré-processamento exato do `BasicCalculator` e `FinancialCalculator`.
4. **Isolamento Estrito de Workspaces:** Dados pessoais, comerciais ou de treino nunca cruzam as fronteiras do SQLite sem solicitação explícita.
