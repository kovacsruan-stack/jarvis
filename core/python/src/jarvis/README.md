# Pacote Python do JARVIS

## Português (Brasil)

Implementação Python organizada por camadas para capacidades de inteligência, automação, planejamento, memória, provedores, segurança, skills e execução de ferramentas.

| Pasta/arquivo | Responsabilidade |
|---|---|
| `application/` | Casos de uso e serviços de aplicação. |
| `automation/` | Orquestração e execução de automações. |
| `intelligence/` | Intenção, raciocínio e capacidades cognitivas. |
| `memory/` | Memória e persistência contextual. |
| `planning/` | Planejamento e decomposição de tarefas. |
| `providers/` | Integração com provedores/modelos. |
| `security/` | Políticas, validação e limites de execução. |
| `skills/` | Skills e implementações de ferramentas. |
| `tools_engine/` | Registro e execução controlada de ferramentas. |
| `home_assistant*.py` | Integrações com Home Assistant. |
| `personality.py` | Configurações de personalidade e estilo de resposta. |

Mantenha as regras de domínio independentes de interfaces específicas. Chamadas externas, escrita em memória e ações no sistema devem passar por autorização, validação e registro de auditoria. Use testes isolados e não armazene credenciais em código ou fixtures.

## English

Python implementation organized in layers for intelligence, automation, planning, memory, providers, security, skills, and tool execution.

| Folder/file | Responsibility |
|---|---|
| `application/` | Application use cases and services. |
| `automation/` | Automation orchestration and execution. |
| `intelligence/` | Intent, reasoning, and cognitive capabilities. |
| `memory/` | Contextual memory and persistence. |
| `planning/` | Task planning and decomposition. |
| `providers/` | Model/provider integrations. |
| `security/` | Policies, validation, and execution boundaries. |
| `skills/` | Skills and tool implementations. |
| `tools_engine/` | Tool registration and controlled execution. |
| `home_assistant*.py` | Home Assistant integrations. |
| `personality.py` | Personality and response-style configuration. |

Keep domain rules independent from specific interfaces. External calls, memory writes, and system actions must pass authorization, validation, and audit logging. Use isolated tests and never store credentials in code or fixtures.
