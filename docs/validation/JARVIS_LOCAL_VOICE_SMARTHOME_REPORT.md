# JARVIS 4.0 — Implementação complementar de voz local e Smart Home

Data: 01/12/2026
Projeto: JARVIS 4.0
Escopo: complementos ao Ciclo 2 Alexa, sem duplicar o Capability Registry/Ciclo 3.

## Implementado

### 1. Piper TTS local em português brasileiro

- Criado serviço persistente desktop/piper_tts_server.py.
- Serviço escuta exclusivamente em 127.0.0.1:8791.
- Modelos existentes validados: pt_BR-faber-medium e pt_BR-dii-medium.
- Carregamento lazy com cache de um único modelo por vez.
- Electron supervisiona o processo sem exigir serviço externo.
- Bridge expõe POST /tts/local e valida a identidade do worker em /health antes de encaminhar texto.
- Renderer suporta VITE_TTS_ENGINE=piper e VITE_PIPER_VOICE=faber|dii.
- Fallback para a voz nativa do sistema quando Piper não estiver disponível.
- Limites de tamanho, timeout, allowlist de vozes, resposta WAV e cache-control no-store.

### 2. Wake Word OpenWakeWord

- Threshold configurável e persistido.
- Buffer PCM limitado a 16.000 amostras de entrada e processamento em blocos de 1.280 amostras.
- Cooldown anti-duplicação.
- Estatísticas locais de detecção.
- OpenWakeWord é usado diretamente para Alexa.
- Para JARVIS/Both sem modelo personalizado, o factory preserva Vosk.
- Ao trocar dinamicamente de Alexa para JARVIS/Both, o worker tenta migrar para Vosk e só confirma a mudança se o modelo Vosk estiver disponível.
- Sem downloads automáticos ou alteração do detector padrão.

### 3. Home Assistant WebSocket

- Criado HomeAssistantWebSocketClient com autenticação oficial.
- Descoberta read-only de estados e nomes de serviços.
- Assinatura assíncrona de eventos state_changed.
- Sanitização de atributos e filtragem de domínios.
- Ferramenta MCP discover_home_assistant_websocket registrada no jarvis_core.
- Status do Home Assistant informa se o WebSocket está configurado.
- Domínios de leitura ampliados para lock, alarm_control_panel, camera, fan, vacuum, climate, media_player, sensores e outros.
- Nenhuma chamada de serviço ou alteração residencial é executada por WebSocket.

### 4. Robustez do worker de voz

- Persistência correta do threshold OpenWakeWord.
- Fallback controlado para Vosk quando o usuário seleciona JARVIS/Both.
- Validação do formato de comandos JSON recebidos.
- Tratamento de exceções mais específico.
- Remoção de import não utilizado.
- Correção do import de save_voice_config usado pelo comando dinâmico.

## Arquivos principais

Criados:
- desktop/piper_tts_server.py
- core/python/src/jarvis/home_assistant_websocket.py
- core/python/tests/test_piper_tts_server.py
- core/python/tests/test_home_assistant_websocket.py
- core/python/tests/test_voice_worker_wake_word.py
- docs/architecture/JARVIS_LOCAL_VOICE_AND_SMARTHOME.md

Modificados:
- desktop/main.mjs
- desktop/voice_worker.py
- desktop/wake_detectors.py
- desktop/voice_config.py
- desktop/voice_config.json
- bridge/server.mjs
- bridge/legacy-core.mjs
- src/config.ts
- src/lib/tts.ts
- core/python/worker.py
- core/python/src/jarvis/home_assistant.py
- core/python/requirements-core.txt
- core/python/tests/test_alexa_wake_word.py
- test/legacy-core-integration.test.mjs

## Evidências de validação

- Regressão Node.js: 1.011 aprovados, 0 falhas, 3 ignorados (1.014 testes).
- Regressão Python completa: 273 aprovados, 0 falhas.
- Ruff nos arquivos Python alterados: sem erros.
- Oxlint: 0 warnings e 0 erros.
- TypeScript/Vite production build: concluído.
- node --check: main.mjs, server.mjs e legacy-core.mjs aprovados.
- git diff --check: sem erros de whitespace.

### Síntese Piper real

Faber:
- HTTP 200 no servidor local de teste.
- WAV válido, 22.050 Hz, mono.
- 118.316 bytes, aproximadamente 2,68 segundos.

Dii:
- WAV válido, 22.050 Hz, mono.
- 193.068 bytes, aproximadamente 4,38 segundos.

### Home Assistant

- Testes de autenticação, descoberta, serviços, eventos e sanitização executados contra servidor WebSocket simulado.
- Smoke test do worker sem credencial retorna HOME_ASSISTANT_NOT_CONFIGURED, sem tentar executar comandos.
- A conexão com a residência real ainda não foi validada: a auditoria anterior encontrou credencial ausente/HTTP 401.

## Configuração opcional

No arquivo .env.local da raiz:

    VITE_TTS_ENGINE=piper
    VITE_PIPER_VOICE=faber

Use VITE_PIPER_VOICE=dii para a segunda voz.
O padrão do projeto continua system, portanto esta implementação não altera a voz atual até a configuração ser escolhida.

Para OpenWakeWord, configurar desktop/voice_config.json com wake_detector=openwakeword e wake_word=alexa. Para Alexa/JARVIS simultaneamente, manter Vosk ou instalar um modelo personalizado compatível.

## Pendências reais

1. Teste acústico presencial com microfone e ruído ambiente.
2. Ouvir e comparar as duas vozes no alto-falante real do computador.
3. Reiniciar o JARVIS em uma janela autorizada para validar a inicialização supervisionada do serviço Piper no fluxo Electron.
4. Configurar credencial Home Assistant válida e testar descoberta WebSocket na residência.
5. Conectar subscribe_state_changes a um serviço persistente e ao LocalDeviceRegistry.
6. Integrar Wyoming Protocol em um ciclo futuro, caso haja satélites/serviços Wyoming instalados.

## Restrições respeitadas

- Nenhum commit, push, deploy ou publicação.
- Nenhuma reinicialização do JARVIS, Bridge ou computador.
- Nenhum provedor OpenAI ativado.
- Nenhum serviço pago utilizado.
- Nenhuma ação residencial real executada.
- Nenhuma credencial alterada.
- Nenhum arquivo preexistente removido.
