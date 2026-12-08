# JARVIS 4.0 — Auditoria Estratégica do Ecossistema Open Source Alexa (Ciclo 4)

Data da auditoria: `2026-12-01`
Fontes oficiais inspecionadas:
- `https://alexa.github.io/`
- `https://github.com/alexa`
- `https://github.com/alexa-samples`
- `https://github.com/alexa-labs`

---

## 1. Objetivo e Princípio de Independência

O ecossistema open source da Amazon Alexa reúne mais de uma década de engenharia em sistemas de voz, diálogo contextual, gerenciamento de foco de áudio, apresentação multimodal (APL) e Smart Home.

Neste Ciclo 4, o JARVIS 4.0 trata esse ecossistema como **referência arquitetural prioritária**, obedecendo estritamente às diretrizes de soberania local:
- **Zero dependência de nuvem Amazon/AVS/AWS** ou conta Alexa.
- **Zero incorporação de repositórios arquivados/abandonados** como dependência de runtime.
- **Preservação integral de licenças** (majoritariamente Apache-2.0 e MIT-0 para exemplos).
- **Execução 100% local e gratuita** (`FREE_ONLY_MODE=true`, OpenAI desativada), compatível com Windows, Node.js e Python.

---

## 2. Cobertura das 14 Áreas Analisadas

| # | Área | Projetos Referência Analisados | Decisão para o JARVIS 4.0 |
|---:|---|---|---|
| 1 | Reconhecimento de voz e áudio | `alexa/avs-device-sdk` (arquivado), `alexa/alexa-auto-sdk` (arquivado) | **ADAPTAR padrões** (barge-in, gate de ruído adaptativo, estado de escuta contínua) sobre Vosk/Faster-Whisper/Piper já existentes. |
| 2 | Detecção de Wake Word | `alexa/avs-device-sdk` (KeywordDetector abstraction) | **ADAPTAR abstração** no `desktop/wake_detectors.py` (OpenWakeWord + filtro PT-BR, sem nuvem Amazon). |
| 3 | Conversação contínua e diálogos | `alexa/alexa-skills-kit-sdk-for-nodejs`, `alexa-samples/skill-sample-nodejs-zero-to-hero`, `alexa-samples/skill-sample-nodejs-petmatch` | **ADAPTAR padrões** (`Dialog.Delegate`, janela de follow-up contínuo, resolução de anáforas/referências, desambiguação e anti-repetição). |
| 4 | NLP e intenções | `alexa/alexa-skills-kit-sdk-for-nodejs`, `alexa/alexa-skills-kit-sdk-for-python` | **ADAPTAR padrões** de roteamento por intenção, slots e resolução contextual em `ConversationalIntelligence`. |
| 5 | Skills e ferramentas modulares | `alexa/alexa-skills-kit-sdk-for-nodejs`, `alexa/alexa-skills-kit-sdk-for-python`, `alexa/alexa-apis-for-nodejs` | **ADAPTAR padrões** de RequestHandler, interceptores, skills compostas, contratos I/O e registro dinâmico sem editar o núcleo. |
| 6 | Automação residencial / Smart Home | `alexa-samples/alexa-smarthome`, `skill-sample-nodejs-smarthome-switch`, `skill-sample-python-smarthome-switch`, `skill-sample-python-smarthome-sandbox` | **ADAPTAR padrões** (descoberta de capacidades por domínio, resolução de ambientes/entidades, monitoramento de estado e reconexão WebSocket) sobre o `HomeAssistantAdapter` existente. |
| 7 | Integração com dispositivos IoT | `alexa-samples/alexa-smarthome`, `alexa-samples/skill-sample-python-smarthome-sandbox` | **ADAPTAR interface modular** para Matter, MQTT, Zigbee, Z-Wave e ESPHome (declarados honestamente como não configurados até conexão real). |
| 8 | Reprodução e streaming de áudio | `alexa-samples/skill-sample-nodejs-audio-player`, `alexa/avs-device-sdk` (`AudioFocusManager`) | **ADAPTAR padrões** de foco de áudio (`DIALOG` > `COMMUNICATIONS` > `ALERT` > `CONTENT`) e barge-in para interromper TTS/mídia. |
| 9 | Síntese de voz e respostas faladas | `alexa/alexa-skills-kit-sdk-for-nodejs` (ResponseBuilder / SSML) | **ADAPTAR estrutura** de resposta falada + visual combinada sobre Piper TTS local (sem Polly/cloud). |
| 10 | Interface multimodal e visual | `alexa/apl-core-library`, `alexa/apl-viewhost-web`, `alexa-labs/ask-sdk-jsx-for-apl`, `alexa/alexa-smart-screen-sdk` (arquivado) | **ADAPTAR padrões APL** criando `MultimodalPresentationEngine` com cards estruturados e sanitizados no servidor + renderização no HUD React. |
| 11 | Memória contextual e sessões | `alexa/alexa-skills-kit-sdk-for-nodejs` (`AttributesManager` / `PersistenceAdapter`) | **ADAPTAR** persistência de sessão + histórico de entidades/última ação para resolver `"ligue isso"`, `"faça novamente"` e `"continue"`. |
| 12 | Inteligência distribuída e comunicação | `alexa/avs-device-sdk` (`MessageRouter` / `DirectiveSequencer`), `alexa/alexa-auto-sdk` | **ESTUDAR / ADAPTAR** separação limpa de eventos entre Bridge Node.js, Worker Python e HUD Electron/React. |
| 13 | SDKs, ferramentas de dev e testes | `alexa/ask-cli`, `alexa/ask-sdk-local-debug`, `alexa/alexa-skills-kit-sdk-for-java` | **ESTUDAR / DESCARTAR** dependência direta (Java/CLI exigem conta Amazon); replicar padrão de teste local determinístico via `node --test` e `pytest`. |
| 14 | Execução de tarefas e automações | `alexa-labs/skill-sample-alexa-for-apps`, `alexa-samples/alexa-smarthome` | **ADAPTAR padrões** de habilidades compostas com cancelamento (`AbortSignal`), timeout e recuperação de falhas sob `ExecutionPolicyLayer` R0–R4. |

---

## 3. Resumo das Decisões (18 Projetos Avaliados)

A matriz detalhada com os 18 projetos e todos os critérios obrigatórios está registrada em [ALEXA_PROJECT_COMPATIBILITY.csv](file:///D:/GitHub/jarvis-main/jarvis-main/docs/research/ALEXA_PROJECT_COMPATIBILITY.csv).

- **ADOTAR (dependência direta npm/pip):** **0** — nenhum pacote oficial Alexa funciona plenamente offline sem acoplamento ao protocolo de nuvem ASK/AVS ou AWS.
- **ADAPTAR (padrões, arquiteturas e contratos implementados nativamente no JARVIS):** **12** projetos (`alexa-skills-kit-sdk-for-nodejs`, `alexa-skills-kit-sdk-for-python`, `alexa-apis-for-nodejs`, `avs-device-sdk` [somente padrões arquiteturais, nunca dependência], `apl-core-library`, `apl-viewhost-web`, `alexa-smarthome`, `skill-sample-nodejs-smarthome-switch`, `skill-sample-python-smarthome-switch`, `skill-sample-nodejs-audio-player`, `skill-sample-nodejs-zero-to-hero`, `ask-sdk-jsx-for-apl`).
- **ESTUDAR:** **3** projetos (`skill-sample-python-smarthome-sandbox`, `skill-sample-nodejs-petmatch`, `skill-sample-alexa-for-apps`).
- **DESCARTAR:** **3** projetos (`alexa-auto-sdk` [arquivado em abril/2026], `alexa-smart-screen-sdk` [arquivado], `alexa-skills-kit-sdk-for-java` + `ask-cli` [exigem JVM/conta Amazon]).

---

## 4. Análise de Segurança da Adaptação

1. **Isolamento de Nuvem:** Nenhum endpoint `*.amazon.com` ou `*.amazonalexa.com` é chamado em runtime.
2. **Wake Word ≠ Autorização:** Seguindo a arquitetura de segurança do JARVIS (e reforçando contra ataques de áudio/replay), a detecção de `"Alexa"` ou `"JARVIS"` **nunca** autoriza ações físicas ou administrativas (R2/R3/R4).
3. **Anti-Escalada de Skills:** Skills registradas dinamicamente ou compostas não podem elevar o próprio nível de permissão acima do declarado e avaliado pela `ExecutionPolicyLayer`.
4. **Sanitização Multimodal (APL-inspired):** Todos os cards multimodais são validados e sanitizados no servidor antes de chegar ao HUD, sem executar scripts ou confiar em parâmetros do frontend.
