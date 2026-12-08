# JARVIS 4.0 — Arquitetura de Integração Inspirada no Ecossistema Alexa (Ciclo 4)

Este documento descreve como os padrões arquiteturais auditados em `alexa.github.io`, `github.com/alexa`, `github.com/alexa-samples` e `github.com/alexa-labs` foram adaptados nativamente para o **JARVIS 4.0**, mantendo **100% de independência da nuvem Amazon/AVS/AWS** e execução local gratuita (`FREE_ONLY_MODE=true`).

---

## 1. Mapa de Adaptação Arquitetural (5 Pilares)

### Pilar A — Motor de Voz (`desktop/voice_worker.py`, `desktop/wake_detectors.py`)
- **Referências:** `alexa/avs-device-sdk` (`KeywordDetector`, `AudioFocusManager`, `BargeIn`, Follow-Up Mode).
- **Implementação no JARVIS:**
  - **Barge-In (interrupção de fala):** Novo modo `speaking` que monitora wake word e energia vocal sustentada (acima de `max(barge_in_min_rms, noise_floor * 3.2)` por 2 frames consecutivos) além do comando explícito `{"action": "barge_in"}`, interrompendo imediatamente o TTS e entrando em `listening`.
  - **Conversação Contínua (Follow-Up Window):** Comando `{"action": "enter_follow_up", "window_sec": 6.0}` abre janela de escuta sem repetir a wake word; ao expirar sem fala, emite `follow_up_expired` e retorna a `waking`.
  - **Telemetria de latência:** `get_diagnostics` reporta `barge_in_enabled`, `barge_in_count`, `follow_up_enabled`, `follow_up_window_sec` e `last_wake_latency_ms`.
  - **Preservação:** Piper TTS, Vosk, Faster-Whisper e OpenWakeWord permanecem intactos sem duplicação.

### Pilar B — Motor de Skills (`bridge/agent/skills/skills_engine.mjs`)
- **Referências:** `alexa/alexa-skills-kit-sdk-for-nodejs`, `alexa/alexa-apis-for-nodejs`.
- **Implementação no JARVIS:**
  - **Registro Dinâmico Externo (`registerExternalSkill`):** Permite registrar habilidades sem modificar o núcleo, com validação estrita de contrato e bloqueio de registro R4.
  - **Skills Compostas (`registerCompositeSkill`):** Encadeia múltiplas habilidades existentes herdando automaticamente `Math.max(riskTier)` de todas as etapas (impede rebaixamento de risco), suportando cancelamento via `AbortSignal` e recuperação configurável (`continueOnError`).
  - **Isolamento de Timeout & Cancelamento:** Todo `dispatch` aplica timeout configurável e respeita `AbortSignal`.
  - **Guarda Anti-Escalada:** Wake word (`alexa`/`jarvis`) **nunca** autoriza skills R2/R3/R4, mesmo que flags de autorização sejam injetadas no contexto.

### Pilar C — Inteligência Conversacional (`bridge/agent/skills/conversational_intelligence.mjs`)
- **Referências:** `alexa-samples/skill-sample-nodejs-zero-to-hero`, `alexa-samples/skill-sample-nodejs-petmatch`, padrões de `Dialog.Delegate` e `AttributesManager`.
- **Implementação no JARVIS:**
  - **Resolução de Anáforas e Referências:** Interpreta `"ligue isso"`, `"desligue ele"`, `"faça novamente"` e `"continue"` com base no histórico de sessão (`lastEntity`, `lastUtterance`, `pendingSteps`).
  - **Detecção de Ambiguidade:** Quando não há entidade em contexto (ex.: `"ligue isso"` na primeira interação), retorna pergunta objetiva de desambiguação sem adivinhar ou executar ações inseguras.
  - **Anti-Repetição:** `selectNonRepetitiveResponse` evita repetir frases idênticas em turnos consecutivos.

### Pilar D — Smart Home & IoT Modular (`bridge/integrations/home_assistant_adapter.mjs`)
- **Referências:** `alexa-samples/alexa-smarthome`, `skill-sample-nodejs-smarthome-switch`, `skill-sample-python-smarthome-switch`.
- **Implementação no JARVIS:**
  - **Reconexão Automática WebSocket:** `HomeAssistantWebSocketClient` implementa backoff exponencial (`reconnectDelayMs * 2^attempt`, limitado a `maxReconnectDelayMs` e `maxReconnectAttempts`), interrompendo automaticamente em `auth_invalid` ou `disconnect()`.
  - **Observabilidade de Estado:** `onStateChange(listener)` notifica ouvintes em tempo real sobre transições `state_changed`.
  - **Resolução Natural de Ambientes e Entidades:** `resolveEntityByNaturalQuery("luz da sala")` faz matching por domínio, sinônimos em português e `area_name`, sinalizando `ambiguous: true` em empates.
  - **Protocolos IoT Futuros:** Matter, MQTT, Zigbee, Z-Wave, ESPHome, Shelly, Tuya, câmeras IP, sensores de presença e medidores de energia permanecem registrados de forma extensível com `configured: false` até conexão real.

### Pilar E — Interface Multimodal (`bridge/agent/multimodal/presentation_engine.mjs`, `bridge/http_routes.mjs`, `src/ui/ControlCenter.tsx`)
- **Referências:** `alexa/apl-core-library`, `alexa/apl-viewhost-web`, `alexa-labs/ask-sdk-jsx-for-apl`.
- **Implementação no JARVIS:**
  - **Cards Declarativos Sanitizados:** `MultimodalPresentationEngine` valida via Zod e sanitiza no servidor (remoção de HTML/scripts e redação de tokens) 6 tipos de cards (`status_card`, `device_grid`, `diagnostic_panel`, `confirmation_prompt`, `error_recovery`, `list_card`).
  - **Bridge -> HUD:** Exposto em `GET /api/multimodal/cards` e renderizado na nova aba **`CARDS`** do `ControlCenter.tsx`.

---

## 2. Invariantes de Segurança Preservados

- `ExecutionPolicyLayer` R0–R4 intacta e endurecida.
- `CapabilityRegistry` (400 capacidades) e `CapabilityExecutor` preservados sem inflação artificial de status.
- Nenhum token armazenado no frontend ou em arquivos públicos.
- Nenhuma ação residencial real executada em testes automatizados.
