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
11. **Multi-Agent Collaboration:** Cooperação sequencial orquestrada entre os 7 agentes especializados (`Jarvis General`, `Jarvis Developer`, `Jarvis Analyst`, `Jarvis Memory`, `Jarvis System`, `Jarvis Home`, `Jarvis Planner`).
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
