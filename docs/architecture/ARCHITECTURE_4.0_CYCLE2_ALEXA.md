# JARVIS 4.0 — Segundo Ciclo de Evolução & Arquitetura Inspirada em Alexa

## 1. Referências Open Source Estudadas (Sem Dependência da Amazon)
- **`alexa/alexa-skills-kit-sdk-for-nodejs` (Apache-2.0):** adaptados nativamente os padrões de `RequestHandler`, `RequestInterceptor`, `ResponseInterceptor`, `PersistenceAdapter` e elicitação de slots em diálogo multi-turno (`bridge/agent/skills/skills_engine.mjs`).
- **`alexa/avs-device-sdk` (Apache-2.0):** adaptados nativamente `AudioFocusManager` (canais `DIALOG > ALERTS > COMMUNICATIONS > MEDIA` e interrupção *barge-in*) e `DialogUXStateAggregator` (`IDLE / LISTENING / THINKING / SPEAKING / EXPECTING_SLOT`) em `bridge/agent/skills/audio_focus_and_devices.mjs`, sem usar o SDK C++ arquivado.
- **`alexa-samples/alexa-smarthome` (Apache-2.0 / MIT):** adaptado o padrão *Capability Interface* (`Jarvis.Discovery`, `Jarvis.PowerController`, `Jarvis.BrightnessController`, `Jarvis.ThermostatController`) com autorização R2 local (`LocalDeviceRegistry`).

## 2. Wake Word Local (`Alexa`, `Jarvis`, `Both` ou Personalizada)
- Implementado em `desktop/wake_detectors.py` (`WakeWordMatcher` + `VoskWakeDetector`) e `desktop/voice_worker.py` (`set_wake_word`, `get_diagnostics`).
- 100% local (zero nuvem Amazon), suporte PT-BR, filtro de falsos positivos, sensibilidade configurável (`0.1..1.0`), cooldown anti-duplicação e histórico técnico sem gravação de áudio bruto.
- A palavra `"Alexa"` apenas desperta o JARVIS e nunca concede permissões adicionais.

## 3. Novos Subsistemas do Cérebro (Ciclo 2)
- **Motor Central de Autonomia (`bridge/agent/autonomy/autonomy_engine.mjs`):** decomposição DAG, paralelismo seguro para leituras R0, retry/replan, persistência em disco e retomada sem repetir subtarefas concluídas.
- **Aprendizagem Adaptativa (`bridge/agent/learning/adaptive_learning.mjs`):** memórias episódica, semântica, operacional e procedimental com controle de versão, proveniência, deduplicação, detecção de obsolescência e bloqueio de promoção automática de dados não verificados.
- **Automação Persistente (`bridge/agent/scheduler/automation_engine.mjs`):** agendamentos recorrentes, únicos, condicionais e orientados a eventos (`emitEvent`), integrados ao `ProactiveScheduler` com persistência e notificações.
- **Controle Seguro do Windows (`bridge/agent/windows_control.mjs`):** descoberta de processos, serviços, saúde de armazenamento, organização em `dry-run` e encerramento apenas de aplicativos da allowlist.
- **Política Central de Execução, Auditoria e Rollback (`bridge/agent/security/execution_policy.mjs`):** 5 níveis de risco (`R0` a `R4`), trilha JSONL sem segredos e snapshot de rollback local.
- **10 Habilidades Modulares (`bridge/agent/skills/builtin_skills.mjs`):** `windows`, `programming`, `research`, `memory`, `automation`, `communication`, `hardware`, `files`, `voice`, `smart_home`.
