# Desktop runtime

## Português (Brasil)
Integração desktop e voz: processo Electron, preload/bridge, supervisão de processos, dispositivos de áudio, wake word, transcrição, TTS, calibração e holograma. A comunicação entre renderer e processo privilegiado deve usar APIs mínimas e validadas.

Segurança: habilite context isolation; não exponha Node diretamente ao renderer; valide IPC; solicite permissões de microfone/câmera somente quando necessário; proteja configurações e encerre workers corretamente.

## English
Desktop and voice integration: Electron process, preload/bridge, process supervision, audio devices, wake word, transcription, TTS, calibration, and hologram. Communication between renderer and privileged processes must use minimal validated APIs.

Security: enable context isolation; never expose Node directly to the renderer; validate IPC; request microphone/camera permissions only when needed; protect configuration and shut down workers safely.
