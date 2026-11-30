# JARVIS — catálogo de integrações externas

**Estado:** arquitetura proposta e inventário de adoção. A presença de um projeto neste catálogo não significa que esteja instalado ou conectado.

## Objetivo

Adicionar as capacidades dos projetos analisados sem substituir o Electron, React, o pipeline de voz, o holograma, o roteador de provedores ou a sessão autenticada do Chrome atuais.

Repositório principal: `D:\GitHub\jarvis-main\jarvis-main`.  
Repositório legado de referência: `C:\ProgramData\SentinelX\workspace\jarvis`.  
Os dois repositórios devem ser preservados; a migração será incremental e coberta por testes.

## 1. Projetos e decisões de integração

| Projeto | Responsabilidade no JARVIS | Estratégia | Estado inicial |
|---|---|---|---|
| [Windows MCP Server](https://github.com/deploymenttheory/windows-mcp-server) | Automação geral do Windows por UI Automation | Backend primário a avaliar para tela, interação e aplicativos | Desativado até instalar, revisar e testar |
| [FlaUI-MCP](https://github.com/shanselman/FlaUI-MCP) | Automação semântica de controles Windows/.NET | Backend alternativo para compatibilidade e diagnóstico | Fallback; nunca concorrer pela mesma janela |
| [pywinauto](https://github.com/pywinauto/pywinauto) | Automação especializada de aplicativos Windows em Python | Worker isolado com contratos JSON tipados e tarefas específicas | Sob demanda; sem shell arbitrário |
| [Actual Budget](https://github.com/actualbudget/actual) | Gestão financeira pessoal | Provedor financeiro principal recomendado via API local; leitura primeiro e importação OFX/CSV | Desativado até instalação/configuração |
| [Firefly III](https://github.com/firefly-iii/firefly-iii) | Gestão financeira alternativa | Segundo adaptador da mesma interface FinanceProvider | Alternativa ao Actual; sem sincronização dupla |
| [Letta Code](https://github.com/letta-ai/letta-code) | Pesquisa de memória, reflexão e aprendizagem de skills | Laboratório isolado; não substitui o AgentRunner de produção | Experimental |
| [Promptfoo](https://github.com/promptfoo/promptfoo) | Avaliação de prompts/agentes, regressões e red-team | Portão de qualidade antes de promover alterações | A integrar à pipeline de testes |
| [Mem0](https://github.com/mem0ai/mem0) | Busca semântica de memórias | Camada opcional de recuperação sobre a memória SQLite | Desativado até validar privacidade e retenção |
| [Browser Use](https://github.com/browser-use/browser-use) | Automação alternativa de navegador | Fallback para fluxos não cobertos pelo Chrome MCP atual | Desativado; contexto isolado |
| [Composio](https://github.com/ComposioHQ/composio) | Conectores para serviços SaaS | Gateway opcional OAuth com catálogo de ações permitido | Desativado até configurar escopos e aprovações |

### Decisões para evitar duplicidade

- **Windows:** Windows MCP Server será o primeiro backend avaliado. FlaUI-MCP e pywinauto são alternativas especializadas; não executar controladores concorrentes de mouse/teclado.
- **Finanças:** Actual Budget e Firefly III compartilham o contrato FinanceProvider. Somente um fica ativo por perfil.
- **Navegador:** manter Chrome MCP como padrão. Browser Use será fallback, em perfil isolado.
- **Memória:** SQLite do JARVIS legado é a fonte de verdade para histórico, fatos, preferências e workspaces. Mem0 só acrescenta busca semântica.
- **Evolução:** Letta Code fica em laboratório. Promptfoo testa mudanças. O AgentRunner de produção só recebe alterações aprovadas.

## 2. Arquitetura-alvo

```text
Electron + React + Voz + Holograma
                |
           JARVIS Bridge
                |
       AgentRunner / Providers
                |
     Orquestrador / Planner / DAG
                |
        Registry de Skills
                |
 +--------------+---------------+----------------+
 |              |               |                |
 Windows      Browser         Finance            SaaS
 |              |               |                |
 Windows MCP  Chrome MCP      Actual Budget     Composio
 FlaUI        Browser Use     Firefly III       OAuth
 pywinauto
                |
       SQLite legado + Mem0
                |
       Segurança R0–R4
                |
      Aprovação + Auditoria
                |
       Melhoria controlada
                |
     Promptfoo + testes + revisão
                |
      Branch isolada + rollback
```

## 3. Reaproveitamento do JARVIS legado

O repositório antigo contém módulos ligados ao orquestrador e deve ser a fonte de migração para:

1. Memória SQLite, histórico, fatos, preferências, workspaces e filtros de privacidade.
2. Política de risco R0–R4, aprovação de uso único vinculada à ferramenta e aos argumentos e auditoria sanitizada.
3. Registry de skills, dispatcher e validação de schemas.
4. Planner/DAG/validador e ExecutionManager persistente, com retomada segura e sem repetir ações não idempotentes.
5. Skills de status do sistema, abertura de aplicativos, busca local e consulta/gravação de memória.
6. Home Assistant opcional, somente quando configurado com credenciais presentes no gerenciador seguro.

Não copiar o projeto antigo inteiro sobre o novo. Migrar contratos e módulos individualmente, adaptando interfaces e executando testes de regressão a cada etapa.

## 4. Contratos internos dos adaptadores

- `WindowsAutomationProvider`: listar janelas, capturar tela, ler árvore de acessibilidade, focar janela, clicar em controle semântico, preencher campo e enviar teclas permitidas.
- `BrowserProvider`: abrir URL, ler página, localizar elemento e executar interação explicitamente permitida.
- `FinanceProvider`: listar contas, consultar saldos/transações, importar extratos e categorizar; escrita financeira bloqueada por padrão.
- `MemoryProvider`: gravar, consultar, atualizar e excluir memórias sob política de privacidade e retenção.
- `SaaSProvider`: expor somente ações OAuth autorizadas por serviço, com escopo e confirmação.
- `EvaluationProvider`: rodar avaliações, regressões e testes adversariais antes da promoção de modelos, prompts ou skills.

Toda chamada precisa de schema validado, timeout, limite de tamanho, correlation ID, log redigido e classificação de risco.

## 5. Segurança obrigatória

### Níveis de risco

- **R0:** consulta.
- **R1:** ação local reversível, como abrir aplicativo, focar janela ou navegar.
- **R2:** alteração local recuperável, com backup e confirmação conforme impacto.
- **R3:** ação externa ou sensível; confirmação por ação, mostrando destino e dados.
- **R4:** ação crítica/destrutiva; bloqueada no modo normal. Nunca liberar por uma permissão global de escrita.

### Controles

- Negar por padrão PowerShell arbitrário, Registro, serviços, filesystem irrestrito, instalação de pacotes e tarefas administrativas.
- Começar Windows com toolsets de tela, interação e aplicativos. Não liberar shell, Registro, serviços ou elevação.
- Não armazenar senhas, PINs, OTPs ou tokens em memória conversacional ou logs.
- Finanças começa somente leitura. Importações precisam de prévia, deduplicação e confirmação. Transferências e pagamentos não serão automatizados.
- Não executar código gerado dentro do processo principal do JARVIS.
- Melhorias de código ocorrem em branch/worktree isolada, com backup, testes, Promptfoo, revisão humana e rollback.
- Agente nenhum pode alterar sozinho políticas, permissões, segredos ou aprovação.
- Manter kill switch para integrações e processos externos.

## 6. Sequência de implementação

### Fase 0 — preservar e preparar
- Criar backup verificável e branch de integração.
- Registrar versões, dependências, licenças, comandos de build e testes.
- Definir contratos de adaptadores, feature flags e health checks.
- Preservar ambos os históricos Git.

### Fase 1 — cérebro legado
- Migrar SQLite e privacidade.
- Integrar R0–R4, aprovação por ferramenta/argumentos e auditoria.
- Migrar registry/dispatcher de skills.
- Integrar Planner/DAG/ExecutionManager com persistência e recuperação segura.
- Cobrir reinício, interrupção, duplicidade e recuperação com testes.

### Fase 2 — Windows
- Avaliar Windows MCP Server sem privilégios administrativos.
- Validar árvore de acessibilidade, foco, clique, digitação, captura, timeout e cancelamento.
- Testar FlaUI-MCP como fallback.
- Adicionar pywinauto somente para casos específicos não cobertos.
- Impedir concorrência sobre o mesmo desktop.

### Fase 3 — navegador e SaaS
- Preservar Chrome MCP como padrão.
- Testar Browser Use em perfil/contexto isolado.
- Integrar Composio somente com OAuth, allowlist por serviço e aprovação R3/R4.
- Testar expiração de sessão, prompt injection e exfiltração.

### Fase 4 — finanças
- Implementar interface FinanceProvider.
- Começar com Actual Budget e importação OFX/CSV.
- Manter Firefly III como backend alternativo.
- Implementar deduplicação, reconciliação e auditoria.
- Não presumir integração Open Finance brasileira automática em nenhum deles.

### Fase 5 — memória semântica e evolução
- Medir SQLite antes de adicionar Mem0.
- Usar Mem0 somente para busca semântica, com exclusão e retenção sincronizadas.
- Isolar Letta Code como experimento de reflexão/aprendizagem.
- Usar Promptfoo para avaliar qualidade, ferramentas, recusas e segurança.
- Promover mudanças somente após comparação, testes e aprovação humana.

## 7. Critérios de conclusão

Uma integração só será marcada como concluída quando o adaptador estiver implementado e registrado; configuração e defaults forem validados; testes positivos, negativos, timeout e indisponibilidade passarem; logs não expuserem segredos; documentação de instalação/rollback existir; e não houver regressão na voz, holograma, Chrome ou Electron.

## 8. Fontes oficiais

- https://github.com/deploymenttheory/windows-mcp-server
- https://github.com/shanselman/FlaUI-MCP
- https://github.com/pywinauto/pywinauto
- https://github.com/actualbudget/actual
- https://github.com/firefly-iii/firefly-iii
- https://github.com/letta-ai/letta-code
- https://github.com/promptfoo/promptfoo
- https://github.com/mem0ai/mem0
- https://github.com/browser-use/browser-use
- https://github.com/ComposioHQ/composio

## Estado honesto

Este catálogo formaliza arquitetura, responsabilidades e sequência de adoção. Ele não afirma que os projetos estão instalados ou conectados. Cada serviço será ativado somente após implementação do adaptador, revisão de segurança e testes no computador do JARVIS.
