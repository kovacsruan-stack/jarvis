# J.A.R.V.I.S.

Assistente de voz com interface web holográfica, detecção de palavra de ativação e uma ponte local Node.js para ferramentas e serviços MCP.

## Componentes documentados

- Interface React, Vite, Three.js e shaders GLSL.
- Captura de voz e detecção local de atividade de voz.
- Palavra de ativação configurável.
- Ponte local Node.js com comunicação WebSocket.
- Integração com Claude Agent SDK conforme o README atual.
- Gate de permissões para execução de ferramentas.
- Fallback de voz/transcrição conforme as capacidades disponíveis no ambiente.

## Requisitos e execução

O README principal documenta Node.js 20+, Chrome ou Edge e autenticação prévia do Claude Code para o fluxo atual.

```bash
npm install
npm run setup
npm start
```

Consulte `package.json` e a documentação do projeto para opções de execução separada da interface e da bridge.

## Segurança

A bridge local pode acessar ferramentas e serviços configurados na máquina. Revise cuidadosamente permissões, servidores MCP permitidos, comandos locais e origens de rede. Credenciais devem permanecer em armazenamento seguro do sistema ou variáveis de ambiente; nunca as envie ao frontend, registre em logs ou versione arquivos locais de configuração.

## Status

Projeto em desenvolvimento. Recursos dependem dos serviços externos, permissões e ferramentas instaladas no ambiente. Não exponha a bridge à rede pública sem autenticação, autorização, proteção de origem e revisão de ameaças.

## Desenvolvimento assistido por IA (Vibecoding)

Este projeto é desenvolvido com Vibecoding, uma abordagem de desenvolvimento assistido por inteligência artificial. Ferramentas de IA apoiam exploração de soluções, implementação, refatoração, documentação e testes. Requisitos, decisões de arquitetura, revisão do código, validação técnica e responsabilidade pelo resultado permanecem sob condução humana. O uso de IA não substitui testes, revisão de segurança ou validação funcional.

## Idiomas

- [English](README.en.md)
- [Português (Brasil)](README.pt-BR.md)

## Documentação

Consulte o [índice em português](docs/README.md) ou o [índice em inglês](docs/README.en.md) para navegar por arquitetura, agentes, capacidades, integrações, ferramentas, memória, hardware, pesquisa e evidências de validação.
