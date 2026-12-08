# JARVIS 4.0 — Arquitetura do Memory Engine (Ciclo 5)

Módulo principal: `bridge/agent/learning/adaptive_learning.mjs` (complementando a memória SQLite canônica do core Python).

## Camadas de Memória
1. **Curto Prazo (`shortTermSessions`):** mantém os últimos 12 turnos por sessão em memória e resume automaticamente turnos excedentes em `conversationSummaries` persistido.
2. **Semântica / Longo Prazo (`semantic`):** deduplicação automática, rastreamento de contradições (`contradictionDetected`, `previousValues`, `version`), confiança e expiração configurável (`ttlSeconds` -> `expiresAt` + `purgeExpired`).
3. **Episódica (`episodic`):** registro de metas executadas, estratégias, erros recorrentes e pontuação de qualidade.
4. **Procedimental (`procedural`):** promoção estrita — apenas procedimentos com `verified: true` e sucesso real são promovidos.
5. **Indexação de Documentos Locais (`documents`):** `indexLocalDocument` + `searchContextualMemory` unificando busca semântica, documentos e episódios sem serviços pagos.

## Privacidade e Integridade
- Bloqueio automático (`SENSITIVE_DATA_BLOCKED`) de chaves de API, JWTs, Bearer tokens, senhas (`senha=`/`password=`) e chaves privadas.
- Exclusão (`deleteSemanticKnowledge`) e correção (`correctSemanticKnowledge`) exigem `userAuthorized: true`.
- Fila sequencial `_persistQueue` com escrita atômica (`wx` + `sync` + `rename`) garantindo estabilidade sob concorrência no Windows.
