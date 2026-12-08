# JARVIS 4.0 — Auditoria de capacidades e integração

Data: 01/12/2026  
Host: RUAN-NOTE  
Projeto: D:\GitHub\jarvis-main\jarvis-main  
Modo: somente leitura; writeModeEnabled=false.

## Resultado executivo

- 88 ferramentas no inventário combinado dos módulos locais, núcleo persistente, HUD e servidor de status de integrações.
- 10 habilidades modulares registradas.
- 8 perfis de agentes definidos: General, Developer, Analyst, Memory, System, Home, Planner e Gemma.
- 10/10 cenários de roteamento por linguagem natural aprovados em sandbox temporária.
- Node.js: 1.001 aprovados, 0 falhas, 3 ignorados (1.004 testes).
- Python: 258 aprovados, 0 falhas.
- 1.200 simulações offline anteriores aprovadas.
- Integrações opcionais: 0/10 prontas.

## Ferramentas por namespace

| Namespace | Ferramentas |
|---|---:|
| jarvis | 21 |
| jarvis_automation | 4 |
| jarvis_autonomy | 5 |
| jarvis_core | 24 |
| jarvis_devices | 1 |
| jarvis_diagnostics | 2 |
| jarvis_evolution | 4 |
| jarvis_integrations | 1 |
| jarvis_learning | 4 |
| jarvis_plugins | 2 |
| jarvis_scheduler | 2 |
| jarvis_security | 1 |
| jarvis_self_coding | 10 |
| jarvis_skills | 2 |
| jarvis_windows | 5 |
| TOTAL | 88 |

## Evidências de execução segura

- Registro dinâmico: 88 ferramentas retornadas pelo ToolRegistry ao combinar os módulos locais com o núcleo persistente e os servidores internos de HUD/integrações.
- Escrita: desativada durante a auditoria.
- Windows: consulta real de CPU, RAM e disco respondeu corretamente.
- Memória SQLite: consulta real respondeu; FTS5 disponível.
- Workspaces: cinco workspaces retornados.
- Classificador: reconheceu “abra o bloco de notas” como open_app.
- Skills Engine: 10/10 frases de ativação encaminhadas à habilidade esperada.
- Home Assistant: endpoint alcançável, HTTP 401 por credencial ausente.
- Listagem de entidades HA: falha segura HOME_ASSISTANT_NOT_CONFIGURED.

## Integrações opcionais

Configuração válida. Proteções observadas: default-deny, shell arbitrário desativado, ferramentas administrativas desativadas, merge automático desativado, escrita financeira desativada e drivers desktop concorrentes desativados.

| Integração | Estado | Bloqueio principal |
|---|---|---|
| Windows MCP Server | Não pronta | Desativada e não registrada |
| FlaUI-MCP | Não pronta | Desativada e não registrada |
| pywinauto | Instalada, não integrada | Worker não conectado ao dispatcher |
| Actual Budget | Não pronta | Desativada; SDK, URL e credencial ausentes |
| Firefly III | Não pronta | Desativada; URL/token ausentes |
| Letta Code | Não pronta | Desativada; CLI/backend local ausentes |
| Promptfoo | Instalado, não integrado | Pipeline de promoção não conectado |
| Mem0 | Instalado, não configurado | Endpoint local ausente; SQLite segue como fonte da verdade |
| Browser Use | Não pronta | Fallback não instalado/configurado |
| Composio | Não pronta | Desativada; SDK, OAuth e allowlist ausentes |

Home Assistant: a configuração está habilitada e o endpoint responde, mas a API retorna HTTP 401 por ausência de credencial no Windows Credential Manager. Nenhuma entidade real foi lida nem dispositivo controlado.

## Achados que exigem correção

1. Catálogo desatualizado: docs/tools/TOOL_CATALOG.md declara 61 ferramentas; o registro combinado observado contém 88. Atualizar o catálogo a partir do registro vivo.
2. Integrações opcionais: 0/10 prontas. pywinauto está instalado, mas não conectado ao dispatcher.
3. Home Assistant: API acessível, mas autenticação não configurada; a integração falha de forma segura.
4. Skills são roteadores de intenção. Os testes comprovam seleção/dispatch e respostas, não a conclusão física de cada tarefa delegada.
5. Automação residencial: cliente Python implementa leitura de entidades, controle de luzes e ativação de cenas; não há evidência de cobertura completa para climate, cover, media_player, locks ou alarmes.
6. Controle Windows parcial: há ferramentas de processos, serviços, armazenamento e aplicativos allowlist; o worker pywinauto não está integrado.
7. OpenAI permanece sujeito a opt-in explícito; FREE_ONLY_MODE está coberto pelos testes e não foi ativado nem utilizado nesta auditoria.

## Limite da matriz das 400 funcionalidades

O repositório não contém o catálogo canônico com os 400 requisitos originais. O catálogo de ferramentas documenta APIs de runtime, não os 400 requisitos conceituais. Para não inventar nomes nem atribuir resultados falsos, este relatório audita as ferramentas efetivamente registradas. A matriz nominal 1–400 exige que a lista original seja versionada no projeto.

## Próximas correções

1. Versionar o catálogo canônico 1–400 com IDs estáveis.
2. Gerar matriz por requisito: código, registro no cérebro, acionamento por linguagem natural, teste de execução, política e dependências.
3. Conectar pywinauto ao dispatcher com execução local e aprovação por ação.
4. Configurar token do Home Assistant no Credential Manager; validar leitura antes de habilitar ações R2.
5. Atualizar o catálogo oficial e separar ferramentas locais de servidores MCP externos.

Nenhum código de produto foi alterado. Não houve deploy, commit, reinicialização ou ativação de integrações.
