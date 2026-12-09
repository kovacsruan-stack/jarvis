# Documentação do JARVIS

Índice central da documentação de arquitetura, agentes, capacidades, integrações, memória, hardware, ferramentas, pesquisa e validação do JARVIS. Este índice não altera a estrutura do runtime.

## Comece por aqui

| Objetivo | Documento |
|---|---|
| Entender a visão e evolução arquitetural | [Arquitetura-alvo 5.0](architecture/JARVIS_TARGET_ARCHITECTURE_5.0.md) |
| Consultar os agentes disponíveis | [Catálogo de agentes](agents/AGENT_CATALOG.md) |
| Consultar ferramentas disponíveis | [Catálogo de ferramentas](tools/TOOL_CATALOG.md) |
| Entender capacidades e cobertura | [Status de capacidades](capabilities/CAPABILITY_STATUS.md) |
| Revisar integrações | [Catálogo de integrações](integrations/INTEGRATION_CATALOG.md) |
| Entender memória | [Estratégia de memória](memory/MEMORY_STRATEGY.md) |
| Revisar política de hardware | [Política de hardware](hardware/HARDWARE_POLICY.md) |
| Consultar validações | [Auditorias de capacidade](validation/JARVIS_4.0_CAPABILITY_AUDIT.md) |

## Índice por assunto

### 1. Arquitetura e evolução
- [Arquitetura 2.0](architecture/ARCHITECTURE_2.0.md)
- [Arquitetura 3.0](architecture/ARCHITECTURE_3.0.md)
- [Arquitetura 4.0](architecture/ARCHITECTURE_4.0.md)
- [Arquitetura 4.0 — ciclo 2 e Alexa](architecture/ARCHITECTURE_4.0_CYCLE2_ALEXA.md)
- [Arquitetura-alvo 5.0](architecture/JARVIS_TARGET_ARCHITECTURE_5.0.md)
- [Arquitetura do ciclo 5](architecture/JARVIS_CYCLE5_ARCHITECTURE.md)
- [Engine de planejamento](architecture/JARVIS_PLANNER_ENGINE.md)
- [Engine de memória](architecture/JARVIS_MEMORY_ENGINE.md)
- [Integração com OpenJARVIS](architecture/JARVIS_OPENJARVIS_INTEGRATION.md)
- [Integração com Alexa](architecture/JARVIS_ALEXA_INTEGRATION.md)
- [Voz local e casa inteligente](architecture/JARVIS_LOCAL_VOICE_AND_SMARTHOME.md)

### 2. Agentes, ferramentas e capacidades
- [Catálogo de agentes](agents/AGENT_CATALOG.md)
- [Catálogo de ferramentas](tools/TOOL_CATALOG.md)
- [Catálogo de capacidades 1.000 — Markdown](capabilities/CAPABILITY_CATALOG_1000.md)
- [Catálogo de capacidades 1.000 — CSV](capabilities/CAPABILITY_CATALOG_1000.csv)
- [Catálogo de capacidades 1.000 — JSON](capabilities/CAPABILITY_CATALOG_1000.json)
- [Catálogo de capacidades 400](capabilities/CAPABILITY_CATALOG_400.md)
- [Dependências de capacidades](capabilities/CAPABILITY_DEPENDENCIES.md)
- [Status de capacidades](capabilities/CAPABILITY_STATUS.md)
- [Rastreabilidade de capacidades](capabilities/CAPABILITY_TRACEABILITY.md)

### 3. Integrações e ecossistema
- [Catálogo de integrações](integrations/INTEGRATION_CATALOG.md)
- [Avaliação do Letta](integrations/LETTA_EVALUATION.md)
- [Auditoria do ecossistema Alexa](research/ALEXA_ECOSYSTEM_AUDIT.md)
- [Compatibilidade de projetos Alexa](research/ALEXA_PROJECT_COMPATIBILITY.csv)
- [Pesquisa da comunidade](research/COMMUNITY_RESEARCH.md)

### 4. Memória, hardware e benchmarks
- [Estratégia de memória](memory/MEMORY_STRATEGY.md)
- [Política de hardware](hardware/HARDWARE_POLICY.md)
- [Benchmarks](benchmarks/BENCHMARKS.md)

### 5. Validação, relatórios e evidências
- [Auditoria de capacidades JARVIS 4.0](validation/JARVIS_4.0_CAPABILITY_AUDIT.md)
- [Relatório do catálogo 1.000](validation/JARVIS_4.0_CATALOG_1000_REPORT.md)
- [Relatório do ciclo 3](validation/JARVIS_4.0_CYCLE3_REPORT.md)
- [Resultados de testes do ciclo 3](validation/JARVIS_4.0_CYCLE3_TEST_RESULTS.json)
- [Matriz de capacidades do ciclo 3](validation/JARVIS_4.0_CYCLE3_CAPABILITIES.csv)
- [Relatório do ciclo 4](validation/JARVIS_4.0_CYCLE4_REPORT.md)
- [Relatório do ciclo 5](validation/JARVIS_4.0_CYCLE5_REPORT.md)
- [Resultados de testes do ciclo 5](validation/JARVIS_CYCLE5_TEST_RESULTS.md)
- [Registro de ferramentas](validation/JARVIS_4.0_REGISTERED_TOOLS.csv)
- [Relatório de voz local e casa inteligente](validation/JARVIS_LOCAL_VOICE_SMARTHOME_REPORT.md)
- [Validação de integração Home Assistant — 30/11/2026](validation/brain-home-assistant-2026-11-30.md)

## Documentos de entrada e políticas

- [README principal](../README.md)
- [Política de segurança](../SECURITY.md)

## Como interpretar a documentação

- Arquiteturas-alvo e planos descrevem direção; não comprovam implementação.
- Catálogos representam inventários documentados; disponibilidade real depende do código, configuração, permissões e serviços instalados.
- Relatórios e resultados de testes são evidências datadas e devem ser lidos com seu contexto.
- Uma integração documentada não significa que credenciais, ambiente externo ou fluxo completo tenham sido validados.
- Não exponha a bridge em redes públicas sem autenticação, autorização, validação de origem e revisão de ameaças.

## Convenções de manutenção

1. Atualize este índice quando documentos forem adicionados ou renomeados.
2. Preserve caminhos usados por scripts, testes, links e automações.
3. Diferencie recursos implementados, experimentais, planejados e dependentes de serviços externos.
4. Mantenha credenciais fora do repositório e revise permissões de ferramentas antes de habilitar escrita.
5. Vibecoding deve ser transparente: IA auxilia implementação, mas revisão, decisões, testes e responsabilidade permanecem humanos.

## Instruções para agentes e colaboradores

Antes de alterar código, documentação ou infraestrutura, leia as [instruções do repositório](../AGENTS.md). Elas definem comandos de referência, limites de segurança, regras para arquivos gerados, critérios de validação e cuidados para mudanças estruturais.

## Estrutura do repositório

- [Mapa de diretórios](REPOSITORY_MAP.md) — responsabilidade das pastas, pontos de entrada e cuidados para reorganização.


## Configuração da raiz

- [Catálogo dos arquivos da raiz](ROOT_FILE_CATALOG.md) — finalidade dos manifests, configuração de build, desktop e avaliação.
