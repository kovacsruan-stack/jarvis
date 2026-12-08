# JARVIS 4.0 — Expansão do catálogo para 1000 capacidades

- 001–400: catálogo legado preservado.
- 401–1000: 600 novas entradas em 20 módulos (30 por módulo).
- Total: 40 módulos e 1000 entradas únicas.
- Prioridade P0: 120 entradas Alexa (AVS Device SDK, ASK SDK/CLI, Smart Home e Auto SDK).
- As 600 adições estão marcadas PLANNED/NOT_TESTED e não possuem ferramentas executáveis.

## Critério de honestidade
A inclusão no catálogo representa backlog planejado, não implementação. Uma entrada só poderá ser marcada como implementada/testada após executor real, dependências disponíveis, autorização adequada e evidência de testes.

## Alexa: dependências e limites
O AVS Device SDK documenta suporte de build para Ubuntu, Raspberry Pi e macOS. O Alexa Auto SDK depende de registro de produto AVS e credenciais de cliente; funcionalidades adicionais podem exigir habilitação pela Amazon. Estas entradas são prioridade de arquitetura, não integração ativada. Wake word não substitui autenticação, autorização ou consentimento.

## Segurança e escopo
Novas entradas não possuem ferramentas vinculadas. Não foram adicionadas credenciais, não foram executadas ações residenciais, e não foram feitos restart, commit, push ou deploy.
