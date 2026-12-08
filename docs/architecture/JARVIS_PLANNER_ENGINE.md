# JARVIS 4.0 — Arquitetura do Planner Engine (Ciclo 5)

Módulo principal: `bridge/agent/autonomy/planner_engine.mjs`.

## Fluxo Operacional de Workflows
1. **Validação de Segurança na Entrada:** metas destrutivas/financeiras (R4) são bloqueadas antes mesmo de gerar etapas.
2. **Descoberta R0 (Somente Leitura):** para rotinas residenciais (ex.: `"JARVIS, prepare minha casa para dormir"`), consulta primeiro o estado real das entidades no `HomeAssistantAdapter`.
3. **Classificação de Risco por Etapa:**
   - `R0`: consultas e diagnósticos (paralelizáveis com segurança).
   - `R2`: luzes, tomadas e interruptores — exigem `userAuthorized: true`.
   - `R3`: fechaduras e alarmes — exigem `userAuthorized: true && additionalAuthConfirmed: true`.
   - `R4`: bloqueado incondicionalmente.
   - **Regra absoluta:** `triggeredByWakeWord: true` anula qualquer autorização.
4. **Execução com Verificação Pós-Execução:** toda ação residencial usa `HomeAssistantAdapter.executeAndVerifyDomainAction()`, que consulta novamente o estado da entidade após a chamada REST. Uma resposta HTTP 200 cujo estado final não bate com `expectedState` é marcada explicitamente como `UNVERIFIED`.
5. **Interrupção, Retomada e Evidências:** suporta `AbortSignal` (`INTERRUPTED`), retomada segura (`resumePlan`) sem repetir etapas já concluídas e emissão automática de card multimodal no `MultimodalPresentationEngine`.
