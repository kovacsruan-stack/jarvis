# JARVIS 4.0 — Voz local e Home Assistant WebSocket

## Escopo desta entrega

Esta camada complementa o ciclo Alexa já existente. Não substitui o Skills Engine,
o Audio Focus Manager, a Execution Policy Layer nem o catálogo central de capacidades.

### Síntese de voz Piper (PT-BR)

- Serviço Python persistente, iniciado e supervisionado pelo Electron.
- Bind exclusivo em 127.0.0.1:8791.
- Modelos permitidos: pt_BR-faber-medium e pt_BR-dii-medium.
- Carregamento lazy e cache de apenas um modelo por vez para limitar RAM.
- Endpoint da Bridge POST /tts/local; o renderer nunca acessa diretamente o worker.
- Limite de texto de 1.200 caracteres e resposta WAV limitada a 20 MiB.
- Nenhuma chamada externa ou credencial é necessária.
- Se o serviço estiver indisponível, a fala retorna ao mecanismo nativo já existente.

Para ativar Piper no renderer, configure no arquivo .env.local da raiz:

    VITE_TTS_ENGINE=piper
    VITE_PIPER_VOICE=faber

O padrão continua system para preservar o comportamento atual. Para voltar ao mecanismo
anterior, use VITE_TTS_ENGINE=system ou remova a variável. As vozes disponíveis são faber
e dii; selecione uma com VITE_PIPER_VOICE.

### Wake word OpenWakeWord

O detector agora usa buffer PCM limitado, cooldown, telemetria e threshold configurável.
Configuração:

    {
      "engine": {
        "wake_detector": "openwakeword",
        "wake_word": "alexa",
        "openwakeword_threshold": 0.5,
        "openwakeword_model_path": null,
        "wake_word_cooldown_ms": 1200
      }
    }

O modelo público padrão do OpenWakeWord não é tratado como detector JARVIS. Quando a
palavra solicitada é both ou jarvis sem um modelo personalizado, o factory mantém
Vosk, que já suporta o fluxo Alexa/JARVIS do projeto. Não se faz download automático
de modelos nem se altera a configuração padrão.

### Home Assistant WebSocket

HomeAssistantWebSocketClient implementa:

- handshake e autenticação oficiais do WebSocket;
- descoberta de estados e serviços;
- sanitização de entidades e atributos;
- filtragem de domínios permitidos;
- assinatura de eventos state_changed com payload reduzido.

A Bridge expõe a ferramenta somente leitura discover_home_assistant_websocket.
Não há execução de serviços por WebSocket nesta entrega. Controles continuam sujeitos
ao cliente REST e à aprovação R2/R3 já existentes.

O token continua sendo obtido do Windows Credential Manager. Nenhum token é retornado
ao renderer ou incluído nos logs.

## Dependências e pré-requisitos

- Piper já presente no runtime Python e modelos PT-BR existentes em models/tts/piper.
- websockets>=14,<16 incluído em core/python/requirements-core.txt.
- OpenWakeWord e ONNX Runtime já instalados no runtime de voz.
- Nenhum pacote npm adicional, SDK Alexa, conta Amazon ou serviço pago adicionado.

## Limitações ainda abertas

1. Validar a reprodução audível do Piper em uma sessão real do JARVIS após reiniciar o app.
2. Comparar Faber e Dii em microfone/alto-falante reais e escolher a voz padrão.
3. Validar a detecção acústica OpenWakeWord em ambiente com ruído; testes atuais são de contrato.
4. O Home Assistant WebSocket foi testado contra servidor simulado; o ambiente atual ainda
   não possui autenticação HA válida (HTTP 401 na auditoria anterior).
5. A assinatura contínua de eventos está disponível como API assíncrona, mas ainda não está
   conectada a um scheduler persistente nem ao LocalDeviceRegistry.
6. Não foi incorporado o Wyoming Protocol nesta etapa. A arquitetura atual continua usando
   o worker de voz local e a Bridge existente.

## Segurança

- Piper escuta somente em loopback.
- A Bridge limita origem, host, tamanho da requisição, texto, timeout e tamanho do áudio.
- O serviço Piper aceita apenas IDs de voz predefinidos; não aceita caminhos de modelo fornecidos pelo cliente.
- O cliente WebSocket do Home Assistant é somente leitura.
- Nenhuma ação residencial foi executada.
- Nenhum deploy, commit, push ou reinicialização foi realizado.
