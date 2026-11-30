# JARVIS Python Core

Este pacote é o núcleo persistente integrado ao aplicativo JARVIS Desktop. Ele não é um segundo assistente nem uma aplicação inicializável separadamente.

## Responsabilidades migradas

- Memória SQLite com FTS5, esquema versionado, workspaces isolados e filtros de dados sensíveis.
- Histórico de conversas persistente.
- Classificador determinístico de intenções.
- Registro de skills e validação estrita de argumentos.
- Política de risco R0–R4, aprovação temporária de uso único e auditoria sanitizada.
- Planejamento de tarefas em DAG, execução persistente, idempotência, cancelamento e recuperação segura.
- Skills iniciais: status do sistema, abertura de aplicativos permitidos, busca local, leitura e gravação de memórias.
- Política de privacidade por workspace e roteamento local/nuvem como contrato para provedores futuros.

## Processo e protocolo

O processo Electron/Node inicia `worker.py` sob demanda usando o interpretador Python 3.13 (sobrescrevível por `JARVIS_PYTHON_EXECUTABLE`). A comunicação é JSON Lines por stdin/stdout. Logs são enviados para stderr; stdout fica reservado a respostas JSON correlacionadas por ID.

O worker valida cada ação e delega a execução ao núcleo legado migrado. A interface MCP em `bridge/legacy-core.mjs` expõe somente as operações registradas ao AgentRunner principal.

## Dados

O banco ativo está em `core/python/data/jarvis_memory.db`. O arquivo foi migrado do banco legado com a API de backup SQLite e validado com `PRAGMA integrity_check`. O banco original foi mantido intacto no diretório arquivado.

## Segurança

- Workspaces são validados por allowlist.
- Conteúdo sensível é recusado ou redigido antes de persistir.
- R2 exige confirmação explícita e token temporário de uso único.
- R3 exige aprovação vinculada à operação.
- R4 é bloqueado por padrão.
- Planos são limitados a dez tarefas e validados contra skills registradas.
- Tarefas interrompidas não idempotentes não são reproduzidas automaticamente.
- O worker não aceita shell arbitrário nem código enviado pelo modelo.

## Testes

Execute a partir deste diretório, com o código-fonte em `src`:

```powershell
python -m pytest -q tests
```

O runtime Electron não importa os módulos Python diretamente; ele fala com o worker por JSONL.


## Home Assistant

A skill `home_assistant_control` foi migrada e exposta no MCP do JARVIS. Ela
controla luzes ou ativa uma cena nomeada, passando pelo `SkillDispatcher` e pela
política R2. Toda ação de controle exige modo de escrita e aprovação explícita,
com token temporário vinculado ao `action`, `target`, plano, tarefa e workspace.
A skill é não idempotente para que uma execução interrompida não seja repetida
automaticamente.

A configuração sem segredos está em `config/home_assistant.json`. A credencial
é lida em memória pelo adaptador `WindowsCredentialStore`, usando pywin32; nunca
é salva no JSON ou enviada ao modelo. `home_assistant_status` verifica
disponibilidade e quantidade de luzes/cenas sem expor o token.

## Privacidade entre workspaces

`development`, `studio_rk` e `treinador_ruan` são classificados como local-only.
Até que o roteador do AgentRunner garanta o uso exclusivo de Ollama nesses escopos,
consultas de memória, histórico e busca de arquivos nesses workspaces são
bloqueadas para impedir que os resultados sejam enviados aos provedores em nuvem.
Os demais workspaces seguem as regras de `PrivacyPolicy`.
