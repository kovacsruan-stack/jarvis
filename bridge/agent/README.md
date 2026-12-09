# Agentes e execução

## Português (Brasil)
Componentes da bridge relacionados à coordenação e execução de agentes. Operações com efeitos colaterais devem respeitar escopos permitidos, limites de execução, confirmação humana e registro de auditoria. Não conceda acesso irrestrito ao sistema operacional.

## English
Bridge components related to agent coordination and execution. Side-effecting operations must respect allowlisted scopes, execution limits, human confirmation, and audit logging. Do not grant unrestricted operating-system access.

## Submódulos funcionais / Functional submodules

| Pasta | Responsabilidade |
|---|---|
| `autonomy/` | Planejamento e execução autônoma com limites. |
| `capabilities/` | Registro e exposição de capacidades. |
| `cognitive/` | Fluxos cognitivos e coordenação. |
| `knowledge/` | Recuperação e uso de conhecimento. |
| `learning/` | Aprendizagem e adaptação governadas. |
| `multimodal/` | Processamento multimodal. |
| `plugins/` | Extensões e plugins. |
| `providers/` | Adaptadores de provedores de IA. |
| `scheduler/` | Agendamento e execução de tarefas. |
| `security/` | Guardas e políticas de segurança. |
| `self_coding/` | Execução de tarefas de desenvolvimento assistido em ambiente limitado. |
| `skills/` | Skills e ferramentas especializadas. |
| `telemetry/` | Métricas e rastreamento operacional. |
| `visual_verification/` | Verificação visual de resultados. |

## Limites de segurança / Security boundaries

Operações com efeitos externos ou persistentes devem passar pela política de execução, validação de escopo, allowlists e confirmação adequada. Segredos devem ser fornecidos por configuração protegida. A presença de um módulo não significa que sua capacidade esteja habilitada em produção.

Operations with external or persistent effects must pass execution policy, scope validation, allowlists, and appropriate confirmation. Secrets must come from protected configuration. The presence of a module does not mean its capability is enabled in production.
