# JARVIS 3.0 — Arquitetura de Evolução Cognitiva, Inteligência Adaptativa e Otimização de Hardware

Este documento consolida a arquitetura completa do **JARVIS 3.0**, estabelecendo as 12 capacidades cognitivas, o motor de memória SQLite v7 de longa duração, a proteção estrita de recursos locais da GTX 1650 (4GB VRAM) e o catálogo expandido de ferramentas e agentes especializados.

---

## 1. Visão Geral da Arquitetura 3.0

O JARVIS 3.0 opera sob um princípio estrito de **soberania local, custo zero (\$0.00)** e **prevenção contra saturação de hardware**.

```mermaid
flowchart TD
    User([Usuário / Voz / UI]) --> ContextAwareness[Context Awareness & Intent Understanding]
    ContextAwareness --> CacheCheck{ResponseCache LRU?}
    CacheCheck -- Sim (Hit: 0ms) --> ImmediateResponse[Retorno Imediato Verificado]
    CacheCheck -- Não (Miss) --> StrategySelector[Adaptive Reasoning / DAG Planner]
    
    StrategySelector --> MultiSpecialist[JarvisAgentCoordinator / MultiAgentCollaborator]
    MultiSpecialist --> TaskQueue[TaskQueue: Concorrência 1 na GPU]
    TaskQueue --> ProviderRouter[ProviderRouter: Ollama / Gemini / OpenRouter Free]
    
    ProviderRouter --> ToolRegistry[ToolRegistry: Deterministic Math + Practical Tools]
    ToolRegistry --> ClaimGuard[ClaimGuard: Validação de Fatos & Execução]
    
    ClaimGuard --> FactVerifier[FactVerifier & Contradiction Protection]
    FactVerifier --> SelfReflection[Self-Reflection & Confidence Scoring]
    SelfReflection --> ProactiveAssistant[Proactive Assistant Suggestions]
    ProactiveAssistant --> MemoryV7[(SQLite v7: FTS5 + Summaries + Workspaces)]
    MemoryV7 --> FinalResponse([Resposta Confiável ao Usuário])
```

---

## 2. As 12 Capacidades Cognitivas Implementadas

1. **Context Awareness:** Compreensão semântica da conversa, identificação de entidades técnicas (caminhos de arquivos, números, datas, termos de hardware) e cálculo de urgência.
2. **Intent Understanding:** Classificação multi-rótulo da intenção primária e secundária (math, code, system, home_automation, memory, planning, query, conversation).
3. **Adaptive Reasoning:** Seleção dinâmica da estratégia de raciocínio (Direct, ReAct, Sequential ReAct ou DAG Multi-Agent) com base na complexidade e pressão de hardware.
4. **Task Decomposition (DAG):** Decomposição de tarefas complexas em grafos acíclicos direcionados de subtarefas atribuídas aos especialistas do domínio.
5. **Self-Reflection:** Avaliação autônoma pós-geração para detectar blocos de código abertos, respostas truncadas, resultados numéricos ausentes ou disclaimers defensivos indevidos.
6. **Confidence Scoring:** Cálculo quantitativo (0.0 a 1.0) e categórico (CERTAIN, HIGH, MEDIUM, LOW) combinando verificação determinística, acertos do ClaimGuard e pontuação de reflexão.
7. **Fact Verification:** Classificação de afirmações no modelo tri-state (`CONFIRMED_FACT`, `HYPOTHESIS`, `UNKNOWN`) e bloqueio de contradições contra fatos imutáveis do sistema.
8. **Conversation Summarization:** Resumo progressivo e hierárquico com janela deslizante para manter o contexto enxuto e evitar estouro de tokens (janelas de 2K a 4K).
9. **Personalization Engine:** Adaptação ao perfil do usuário no SQLite, preferências isoladas por workspace e histórico ponderado.
10. **Proactive Assistant:** Recomendações contextuais de próximos passos (testes de regressão, alívio de hardware, lembretes de tarefas) sem execução arbitrária não autorizada.
11. **Multi-Agent Collaboration:** Cooperação sequencial orquestrada entre os agentes especializados (`Jarvis General`, `Jarvis Developer`, `Jarvis Analyst`, `Jarvis Memory`, `Jarvis System`, `Jarvis Home`, `Jarvis Planner` e `Jarvis Gemma`, acionado explicitamente).
12. **Error Recovery:** Identificação de causas-raiz em falhas de ferramentas e geração de sugestões automáticas de diagnóstico e remediação.

---

## 3. Memória Inteligente SQLite v7

O banco de dados SQLite persistente evoluiu para o **Schema v7**:

- **Tabela `conversation_summaries`:** Armazena resumos progressivos indexados por `(workspace, session_id)`.
- **Proteção contra Contradições (`detect_contradiction`):** Identifica reversões polares de preferências (ex: "gosto de" vs "não gosto de") ou estados booleanos antes de gravar na base.
- **Deduplicação com Reforço (`remember_with_deduplication`):** Se uma informação idêntica for memorizada novamente, atualiza o timestamp e preserva a maior importância (`1-10`) sem duplicar registros.
- **Prune Automático de Temporários (`prune_expired_memories`):** Varre periodicamente e expurga memórias onde `is_permanent = 0` e `expires_at <= NOW`.
- **Busca Híbrida FTS5 BM25:** Combina ranking FTS5, recência temporal e importância explícita (1 a 10).
- **Isolamento Estrito dos 5 Workspaces:** `personal`, `ads`, `development`, `treinador_ruan`, `studio_rk`.

---

## 4. Otimização de Hardware e Gestão da GTX 1650 (4GB)

| Recurso | Especificação | Política JARVIS 3.0 |
|---|---|---|
| **GPU VRAM** | NVIDIA GeForce GTX 1650 (4096 MiB) | **Modelo único ativo sob pressão (>75% VRAM)**; keep_alive adaptativo (1m sob pressão, até 10m normal); contexto dinâmico de 2048 tokens sob pressão. |
| **CPU** | Intel Core i5-9300HF (4 núcleos / 8 threads) | Cálculo determinístico de matemática (<2ms) antes do LLM; ausência de loops ativos de polling. |
| **RAM / Paging** | 16 GB DDR4 / `D:\pagefile.sys` | Monitoramento contínuo da memória física comprometida e arquivo de paginação do Windows via WMI; descarte preventivo de modelos ociosos para evitar thrashing em disco. |
| **Cache LRU** | `ResponseCache` (128 entradas, TTL 30m) | Respostas determinísticas (matemática, datas, unidades, diagnósticos) retornam em sub-milissegundo com zero carga de CPU/GPU. |
| **Fila Sequencial** | `TaskQueue` (concorrência máxima: 1) | Serialização de inferências locais no Ollama para eliminar picos simultâneos na GPU. |

---

## 5. Ferramentas Práticas Integradas

As 7 novas ferramentas práticas adicionadas ao ToolRegistry:

1. `search_document`: busca textual delimitada em arquivos de texto/código sem violação de path traversal.
2. `analyze_project_code`: contagem de arquivos por extensão, diretórios e maiores arquivos do projeto.
3. `manage_tasks`: gerenciamento completo de afazeres/lembretes (add, list, complete, delete) com workspace.
4. `compare_texts`: cálculo de diff determinístico (linhas adicionadas, removidas e similaridade).
5. `network_diagnostic`: diagnóstico de conectividade, portas e loopback seguro sem shell arbitrário.
6. `get_activity_report`: relatório consolidado de uptime, consumo de memória, turnos processados e cache hits.
7. `export_report`: geração e gravação segura de relatórios Markdown auditados.

---

## 6. Integração operacional e hardening (retomada de 30/11/2026)

- CognitiveLayer agora é instanciada pelo AgentRunner, executa pré-análise de intenção/complexidade e pós-análise de reflexão, confiança, contradições e sugestões. Os resultados cognitivos são anexados ao evento final do turno para telemetria.
- O AgentRunner passa ao modelo somente as ferramentas filtradas pelo especialista e valida novamente o nome da ferramenta antes da execução. Chamadas fora do conjunto exposto são rejeitadas.
- O agente General preserva ferramentas de integrações externas; especialistas recebem apenas ferramentas explicitamente associadas ao seu domínio.
- PracticalTools valida caminhos com path.relative e realpath, bloqueia caminhos irmãos com prefixo semelhante e impede gravação sobre destino simbólico. Leituras de documentos têm limite de 5 MB.
- get_system_resources e HardwareResourceManager consultam as métricas do arquivo de paginação do Windows via PowerShell/WMI com argumentos fixos e timeout; a consulta é somente leitura.
- O monitoramento do arquivo de paginação não altera tamanho, localização nem política do Windows.

- O AgentRunner compartilha uma fila global com concorrência 1 e limite de 8 solicitações pendentes, evitando inferências simultâneas na GTX 1650.
- Antes de cada inferência local, o ModelLifecycleManager consulta RAM, VRAM, CPU, disco, pagefile e API local do Ollama; o contexto e keep_alive são enviados por requisição, sem alterar variáveis globais.
- A troca de modelo estima a pressão de VRAM usando o modelo-alvo instalado. O JARVIS só tenta descarregar o modelo anterior que ele próprio gerenciava; não encerra automaticamente modelos iniciados por outros aplicativos.
- A classificação de banco de dados diferencia perguntas conceituais de solicitações de implementação, evitando encaminhar definições simples ao modelo coder.

- Quando o histórico excede a janela de mensagens verbatim, o AgentRunner injeta um resumo histórico informativo e preserva as seis mensagens mais recentes; a compressão é reportada no evento cognitivo.
- A classificação do roteador separa consultas conceituais sobre bancos de dados de operações de implementação, e o perfil Developer declara explicitamente a ferramenta code_review.
- Se a projeção de VRAM ou uma troca segura de modelo falhar, o AgentRunner tenta um provedor gratuito alternativo e exclui Ollama daquele turno, em vez de insistir em uma inferência local que pode causar OOM.
- A reflexão cognitiva atual é uma avaliação heurística de telemetria; não é uma probabilidade calibrada nem executa uma segunda inferência corretiva automaticamente.

### Retomada de implementação — colaboração e persistência local

- A colaboração multiagente deixou de ser apenas uma classe isolada: o AgentRunner ativa até dois especialistas auxiliares em sequência para solicitações complexas e multidisciplinares.
- As rodadas auxiliares usam o mesmo provedor/modelo selecionado pelo ciclo principal, não recebem ferramentas e têm saída limitada a 1.500 caracteres por especialista. Isso evita troca desnecessária de modelo, execução de ações externas e pressão paralela de VRAM.
- As contribuições são marcadas como conteúdo auxiliar não confiável, inseridas antes da mensagem atual e reavaliadas pelo agente principal. A conclusão expõe especialistas planejados e utilizados.
- A camada de confiança não penaliza respostas que admitem honestamente falta de acesso/ferramenta. Pontuações não finitas são normalizadas e limitadas.
- O resumo de histórico agora remove padrões comuns de credenciais, limita o tamanho, mantém o conteúdo mais recente e descarta papéis de mensagem não suportados.
- A gestão de tarefas passou a persistir em `%USERPROFILE%\.jarvis\tasks.json`, com workspaces separados, gravação temporária + rename atômico, serialização de operações dentro do processo, validação de esquema e proteção contra sobrescrita de JSON corrompido.

- A política de ferramentas locais foi endurecida: `manage_tasks` em modo `list` permanece somente leitura; `add/update/complete/delete`, `export_report` e `open_app` exigem que o modo de escrita da máquina esteja habilitado. Isso fecha a exceção ampla do namespace local.

### Otimização do frontend desktop

- A cena 3D é carregada por React.lazy/Suspense somente após o navegador entrar em idle (com timeout de 1,2 s; fallback de 250 ms), separando o custo do Three.js do primeiro render da HUD.
- O módulo de rastreamento das mãos é carregado sob demanda apenas quando o usuário habilita gestos; as lâminas carregam a API de gestos dinamicamente e cancelam os ciclos de animação ao desmontar ou desativar o recurso.
- O fallback visual da cena não captura ponteiros e mantém a HUD utilizável durante o carregamento.


## Atualização 30/11/2026 — execução adaptativa e carregamento sob demanda

### Orquestração sensível à pressão de hardware

- O ModelLifecycleManager propaga o nível medido de pressão (NORMAL, MODERATE, HIGH, CRITICAL) em todas as rotas de preparação local, inclusive fallback CPU-only.
- O AgentRunner recalcula a estratégia cognitiva após receber o snapshot de hardware. Tarefas complexas passam para sequential_react sob pressão alta/crítica; a colaboração multiagente fica restrita à estratégia dag_multi_agent.
- O status de pressão real passa a constar no evento cognitivo final, evitando que o painel indique uma estratégia sem relação com o estado medido do equipamento.
- A confiança da resposta agora é reduzida conforme a severidade de contradições detectadas; até resultados determinísticos deixam de receber nível CERTAIN quando conflitam com evidências conhecidas.

### Cancelamento cooperativo da fila

- TaskQueue.enqueue aceita AbortSignal, rejeita sinais já cancelados e remove imediatamente tarefas pendentes canceladas.
- O contador totalCancelled distingue cancelamentos de rejeições por saturação e de tarefas concluídas.
- AgentRunner.runTurn encaminha o sinal do turno à fila; a inferência ativa continua usando o mesmo sinal para interromper o provedor, sem abrir concorrência adicional na GPU.

### Carregamento sob demanda da interface

- Cena Three.js, rastreamento MediaPipe, painel de blades, HUD, boot e diagnósticos foram separados em chunks.
- MediaPipe só é solicitado quando o usuário ativa gestos ou quando uma interação gestual exige seus dados; o painel de blades só é carregado quando há conteúdo para exibir.
- Na compilação local desta revisão, o chunk inicial index caiu de 1.722,64 kB (492,17 kB gzip) para 406,46 kB (124,67 kB gzip): redução aproximada de 76% no tamanho bruto e 75% no tamanho gzip.
- Os maiores chunks adiados continuam grandes: Scene 970,49 kB, Kokoro 2.187,55 kB e WASM de inferência 21,60 MB (5,17 MB gzip). Eles não bloqueiam o bundle inicial, mas seguem como alvos de otimização específicos.
- Cena 3D, Kokoro TTS e MediaPipe permanecem em chunks próprios; o carregamento do modelo de voz continua separado do bundle inicial. Os chunks grandes ainda precisam de otimização própria, sem remover recursos.

### Validação desta revisão

- Testes direcionados de fila, hardware e integração cognitiva: 27/27 aprovados.
- TypeScript/Vite build: aprovado.
- Oxlint: 0 avisos e 0 erros.
- O build ainda reporta avisos de módulos node:fs/node:path externalizados por dependências do SDK Anthropic e de chunks assíncronos grandes. Não foram ocultados nem tratados como erros resolvidos.


### Isolamento de plugins e autoevolução

- Plugins dinâmicos exigem aprovação explícita, nomes de ferramentas com namespace próprio e schemas Zod executáveis; o registro rejeita colisões e valida os argumentos antes do handler.
- Ferramentas de escrita de plugins respeitam o modo de escrita global do ToolRegistry; em modo somente leitura, o handler não é executado.
- A autoevolução cria snapshots isolados, exclui credenciais, bancos locais, dependências, diretórios de build e links simbólicos, e bloqueia alterações fora da sandbox.
- Engenharia de código limita leitura/gravação por tamanho, rejeita path traversal e exige sandbox ativa para aplicar patches ou gerar projetos.
- A verificação de qualidade permanece bloqueada enquanto não existir isolamento de processos no nível do sistema operacional. Uma sandbox de arquivos não é tratada como container seguro; não se executam scripts gerados, e nenhuma proposta pode ser mesclada sem revisão humana e aprovação R2.


### Validação consolidada da retomada (30/11/2026)

- Suíte Node: 643 testes aprovados, 0 falhas.
- Suíte Python: 159 testes aprovados.
- Suíte de escala, TypeScript/Vite build, Oxlint, Ruff e git diff --check: concluídos com exit code 0.
- Testes direcionados de fila, hardware e cognição: 38/38 aprovados.
- A bateria progressiva com inferência real atingiu 15/34; os outros 19 cenários ficaram bloqueados por ausência de provedor gratuito disponível no momento. A avaliação Promptfoo também não concluiu os cenários dependentes do provedor. Isso não foi contabilizado como aprovação de qualidade do modelo.
- O build mantém avisos de externalização de node:fs/node:path vindos do SDK Anthropic e chunks assíncronos grandes; o bundle inicial foi reduzido, mas Scene/Kokoro/WASM continuam como alvos específicos.
- A execução de código gerado continua desabilitada até configurar isolamento de processos no nível do sistema operacional. Essa restrição é intencional e fail-closed.
