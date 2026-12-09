# Mapa de diretórios — JARVIS

## Papel do repositório
Assistente multimodal local-first com interface desktop/web, bridge Node.js, runtime Python, ferramentas e documentação de arquitetura/evolução.

## Estrutura observada na branch main

| Caminho | Responsabilidade |
|---|---|
| `src/` | Interface e lógica frontend |
| `public/` | Assets servidos pelo frontend |
| `desktop/` | Processo principal Electron e integração desktop |
| `bridge/` | Bridge Node/WebSocket e integração com ferramentas |
| `core/` | Núcleo do sistema, incluindo runtime Python |
| `config/` | Configurações e políticas locais |
| `scripts/` | Setup, diagnóstico e automações |
| `test/` | Testes Node e simulações |
| `promptfoo/` | Avaliações e prompts de teste |
| `docs/architecture/` | Evolução e arquitetura-alvo |
| `docs/agents/` | Catálogo e definição de agentes |
| `docs/tools/` | Catálogo de ferramentas |
| `docs/capabilities/` | Capacidades, dependências e rastreabilidade |
| `docs/integrations/` | Integrações |
| `docs/memory/` | Estratégia de memória |
| `docs/hardware/` | Políticas de hardware |
| `docs/validation/` | Relatórios e evidências de validação |
| `.github/workflows/` | CI |

## Pontos de entrada

- [README principal](../README.md)
- [Instruções para agentes](../AGENTS.md)
- [Índice documental](README.md)
- [Arquitetura-alvo 5.0](architecture/JARVIS_TARGET_ARCHITECTURE_5.0.md)
- [Catálogo de ferramentas](tools/TOOL_CATALOG.md)
- [Status de capacidades](capabilities/CAPABILITY_STATUS.md)

## Cuidados para reorganização

1. A bridge e o processo Electron são fronteiras de segurança; preserve origem permitida, autenticação, autorização e validação de mensagens.
2. O runtime Python possui configuração e ambiente próprios; não misture dependências Python e Node.
3. `public/mediapipe/` é descrito como cópia de runtime necessária pelo projeto; não apagar por parecer bundle.
4. `core/python/.runtime/` e dados locais devem permanecer fora do Git conforme .gitignore; não versionar modelos, memória ou auditoria de usuário.
5. Catálogos em Markdown/CSV/JSON podem representar formatos de consumo diferentes. Só consolidar quando houver gerador único e consumidores identificados.
6. Os documentos 2.0–5.0 são histórico arquitetural; não confundir todos com estado atual.

## Regra de manutenção
Atualize este mapa quando houver nova fronteira de processo, runtime, integração ou diretório de testes.