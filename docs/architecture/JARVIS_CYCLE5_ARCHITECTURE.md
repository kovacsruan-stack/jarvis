# JARVIS 4.0 — Arquitetura do Ciclo 5 (Inteligência Operacional e Autonomia Local)

Data: `2026-12-01`

## 1. Visão Geral

O Ciclo 5 evolui o JARVIS 4.0 de um assistente reativo para um **sistema operacional pessoal local**, conectando em um fluxo único e auditável:

1. **Memória Local Multicamada** (`bridge/agent/learning/adaptive_learning.mjs`): curto prazo com resumo automático, longo prazo/semântica com deduplicação, detecção de contradições e expiração TTL, episódica, procedimental e indexação de documentos locais.
2. **Motor de Planejamento e Verificação** (`bridge/agent/autonomy/planner_engine.mjs`): decompõe objetivos complexos em etapas tipadas com níveis de risco `R0–R4`, aplica autorização centralizada, suporta interrupção (`AbortSignal`) e retomada (`resumePlan`), e **exige verificação de estado pós-execução** em ações do Home Assistant.
3. **Home Assistant Operacional** (`bridge/integrations/home_assistant_adapter.mjs`, `bridge/credentials.mjs`, `core/python/config/home_assistant.json`): preserva integralmente a credencial recuperada no Windows Credential Manager (`JARVIS/HOME_ASSISTANT/LONG_LIVED_ACCESS_TOKEN`), adiciona histórico de estados por entidade e método `executeAndVerifyDomainAction`.
4. **13 Agentes Especializados com Não-Escalada** (`bridge/agent/specialized_agents.mjs`): cobertura completa de Orquestração, Pesquisa, Programação, Automação Residencial, Diagnóstico do Sistema, Arquivos, Produtividade, Análise de Dados, Segurança, Memória, Planejamento, Voz e Gemma Local — com guarda `canDelegate()` que impede delegação para agentes de risco superior.
5. **Painel Operacional Real no HUD** (`bridge/http_routes.mjs` -> `GET /api/operations/overview`, `src/ui/ControlCenter.tsx` -> aba `OPERAÇÕES`): expõe estado real de Home Assistant, hardware, agentes, workflows, segurança e capacidades (`TESTED` vs `PLANNED`).

## 2. Garantias Preservadas
- `FREE_ONLY_MODE=true`, zero APIs pagas, OpenAI desativada.
- `ExecutionPolicyLayer` R0–R4 e bloqueio de wake word como autorização.
- Piper, Vosk, Faster-Whisper, OpenWakeWord e SQLite preservados sem duplicação.
- Zero novas dependências externas.
