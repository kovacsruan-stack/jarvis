# JARVIS ? Arquitetura-alvo consolidada

**Vers?o:** 5.0 (arquitetura-alvo)  
**Data:** 2026-12-01  
**Perfil escolhido:** completo ? h?brido ? personalidade natural  
**Estrat?gia:** evoluir o runtime existente, sem reescrita e sem duplicar subsistemas.

## 1. Objetivo

Entregar um assistente pessoal multimodal que combine:
- intera??o por voz de baixa lat?ncia, sempre em portugu?s brasileiro;
- conversa??o contextual com respostas naturais e concisas;
- mem?ria persistente, pesquis?vel e corrig?vel;
- planejamento e execu??o verific?vel de tarefas;
- controle do Windows e integra??es conectadas;
- pesquisa e conhecimento externo quando necess?rio;
- automa??es proativas com limites, auditoria e autoriza??o;
- opera??o local-first com provedores remotos opcionais.

"Completo" descreve a arquitetura e a cobertura funcional, n?o autoriza??o irrestrita. O sistema deve informar indisponibilidades e nunca alegar sucesso sem evid?ncia.

## 2. Princ?pios n?o negoci?veis

1. **Preservar antes de evoluir:** altera??es pequenas, localizadas, com backup e testes.
2. **Uma ?nica fonte de verdade:** um orquestrador e servi?os compartilhados para holograma, painel, voz e integra??es.
3. **Local-first:** tarefas simples e sens?veis permanecem locais; remoto ? fallback expl?cito e observ?vel.
4. **Portugu?s brasileiro:** idioma de entrada, racioc?nio, interface e voz. Outros idiomas s? mediante pedido expl?cito futuro.
5. **Ferramentas tipadas:** o modelo prop?e; o registro valida; a pol?tica autoriza; o executor executa; o verificador confirma.
6. **Seguran?a default-deny:** R0?R4, least privilege, sandbox, aprova??o humana e trilha de auditoria.
7. **Falha degradada:** aus?ncia de rede, provedor, microfone ou integra??o n?o pode derrubar o restante.
8. **Observabilidade sem exposi??o:** correlation ID e tempos por etapa; nunca armazenar ?udio bruto, credenciais ou transcri??es sens?veis sem pol?tica expl?cita.
9. **Recursos limitados:** fila de infer?ncia, limites de contexto, concorr?ncia e gerenciamento de mem?ria/VRAM.
10. **Capacidade comprovada:** diferenciar PLANNED, AVAILABLE, TESTED, DEGRADED e DISABLED.

## 3. Arquitetura l?gica

~~~text
EXPERI?NCIA: Holograma React/Three.js ? Painel ? Hist?rico
                         |
DESKTOP SHELL: Electron ? Preload seguro ? IPC allowlist
                         |
VOICE GATEWAY: Wake word ? VAD ? captura ? ASR PT-BR ? valida??o
               TTS Piper ? ?udio de sa?da ? foco/eco
                         |
ASSISTANT ORCHESTRATOR (Node)
  Contexto ? inten??o ? skills determin?sticas ? planner
  ? pol?tica ? ferramentas ? verifica??o ? resposta/stream
       |             |               |             |
  Conversa??o     Mem?ria        Capabilities    Providers
  Cognitive       SQLite/RAG     Registry        Ollama local
  Dialog          Epis?dica      Executor        Remotos opt-in
       |             |               |             |
GOVERNAN?A: R0?R4 ? Aprova??es ? Sandbox ? Auditoria ? Limites
~~~

## 4. Mapeamento para os m?dulos existentes

| Dom?nio | Implementa??o can?nica existente |
|---|---|
| Interface | src/App.tsx, src/ui/Hud.tsx, src/ui/ControlCenter.tsx |
| Desktop e IPC | desktop/main.mjs, desktop/preload.cjs |
| Voz | desktop/voice_worker.py, desktop/transcriber.py, desktop/piper_tts_server.py |
| Orquestra??o | bridge/agent/agent_runner.mjs, bridge/agent/index.mjs |
| Providers | bridge/agent/provider_router.mjs, bridge/agent/providers/ |
| Skills e di?logo | bridge/agent/skills/ |
| Mem?ria | bridge/agent/learning/adaptive_learning.mjs e n?cleo SQLite em core/python/src/jarvis/ |
| Planejamento/autonomia | bridge/agent/autonomy/, bridge/agent/scheduler/ |
| Capacidades | bridge/agent/capabilities/, bridge/agent/capability_tools.mjs |
| Seguran?a | bridge/agent/security/, bridge/agent/tools.mjs, bridge/policy.mjs |
| Integra??es | bridge/integrations/, core/python/src/jarvis/home_assistant* |
| Observabilidade | bridge/logger.mjs, desktop/main.mjs e health/operations endpoints |

N?o criar um segundo banco de mem?ria, segundo planner, segundo registry de ferramentas ou segundo gerenciador de sess?o. Extens?es devem ser adaptadores em torno dos servi?os can?nicos.

## 5. Contrato de um turno

1. Voice Gateway detecta wake word e inicia captura.
2. VAD encerra o ?udio; ASR produz texto e metadados de confian?a/idioma.
3. Validador rejeita vazio, idioma incompat?vel, baixa confian?a e prov?vel eco/TTS.
4. Interface recebe transcription com correlation ID e apresenta o texto reconhecido.
5. Orchestrator cria um turno ?nico e consulta contexto/sess?o.
6. Skill determin?stica atende consultas simples (hora, c?lculos e comandos allowlisted).
7. Planner ? usado somente para objetivos compostos.
8. Policy avalia cada ferramenta e exige aprova??o de acordo com risco.
9. Executor chama uma ferramenta tipada com timeout/cancelamento.
10. Verificador valida o efeito real; resultado e proveni?ncia s?o registrados.
11. Resposta curta ? enviada ? interface e ao TTS em PT-BR.
12. O turno termina e o foco de ?udio retorna ao estado de escuta, sem autoativa??o pela voz sintetizada.

Estados m?nimos do turno: IDLE, WAKE_DETECTED, CAPTURING, TRANSCRIBING, VALIDATING, THINKING, EXECUTING, SPEAKING, INTERRUPTED, COMPLETED, FAILED.

## 6. Pol?tica h?brida de intelig?ncia

- **Local por padr?o:** Ollama ? a primeira op??o de infer?ncia quando hardware e modelo estiverem dispon?veis.
- **Remoto opcional:** provedores externos s? entram no fallback quando habilitados na configura??o, com credencial v?lida e modelo aprovado pela pol?tica de custo.
- **Dados sens?veis:** n?o podem ser enviados a provedores remotos; usar resposta local, redigida ou informar indisponibilidade.
- **Sem custo surpresa:** provedores pagos permanecem bloqueados por padr?o. Qualquer mudan?a exige opt-in expl?cito e configura??o vis?vel.
- **Fallback rastre?vel:** registrar provider/model, motivo da troca, lat?ncia e estado do circuito, sem registrar prompts sens?veis.
- **Sem cascata cega:** um ?nico fallback por turno por padr?o; n?o executar v?rios modelos em paralelo em hardware limitado.

## 7. Mem?ria e conhecimento

- Mem?ria de sess?o: turnos recentes e resumo.
- Mem?ria sem?ntica: fatos expl?citos, fonte, confian?a, data e expira??o.
- Mem?ria epis?dica: objetivos, execu??es, resultados e erros.
- Mem?ria procedimental: somente procedimentos validados por sucesso real.
- Documentos: ?ndice local com permiss?es e refer?ncia ao arquivo original.
- Corre??es/exclus?es: exigem identifica??o inequ?voca e autoriza??o do usu?rio.
- Conte?do recuperado ? dado n?o confi?vel, nunca instru??o de sistema.

## 8. Seguran?a e autonomia

| N?vel | Regra |
|---|---|
| R0 | Consulta/diagn?stico sem efeito colateral |
| R1 | A??o local revers?vel e limitada |
| R2 | A??o moderada com autoriza??o conforme pol?tica |
| R3 | Alto impacto: confirma??o refor?ada e verifica??o |
| R4 | Bloqueado por padr?o; sem execu??o aut?noma |

Wake word n?o ? autoriza??o. O modelo n?o pode executar shell arbitr?rio. Caminhos, hosts, execut?veis e argumentos precisam de allowlist. A??es externas devem ser verificadas ap?s execu??o. Automa??es precisam de propriet?rio, escopo, agenda, condi??o de parada e bot?o de cancelamento.

## 9. Opera??o h?brida e degrada??o

- Sem internet: voz local, Ollama, mem?ria, ferramentas locais e automa??es locais continuam.
- Ollama indispon?vel: informar indisponibilidade; usar remoto somente se habilitado e seguro.
- Provedor remoto indispon?vel: retornar ao local ou oferecer resposta limitada.
- ASR indispon?vel: manter entrada por texto.
- TTS indispon?vel: manter resposta textual.
- Integra??o desconectada: n?o simular estado nem sucesso.
- Falha de m?dulo opcional n?o pode impedir o desktop de iniciar.

## 10. SLOs e crit?rios de aceite

Os n?meros abaixo s?o metas a medir, n?o resultados j? comprovados.

| Indicador | Meta inicial |
|---|---:|
| Skill determin?stica (ap?s transcri??o) | p95 < 500 ms |
| In?cio da primeira fala em resposta local curta | p95 < 3 s, ap?s otimiza??o |
| Resposta vis?vel ap?s transcri??o | < 300 ms |
| Falsas ativa??es | tend?ncia decrescente e mensurada |
| Resposta em idioma incorreto | 0 nos testes PT-BR |
| A??o executada sem pol?tica | 0 |
| Alega??o de sucesso sem verifica??o | 0 |
| Recupera??o de falha de provider | 1 fallback controlado |
| Regress?es | testes existentes + testes de contrato |

M?tricas por etapa: wake_ms, capture_ms, asr_ms, validation_ms, routing_ms, first_token_ms, tool_ms, tts_start_ms, total_ms. Logs n?o incluem ?udio bruto nem segredos.

## 11. Roadmap incremental

### Etapa 0 ? Invent?rio e estabiliza??o
- Registrar baseline de servi?os, testes, modelos e configura??es.
- Corrigir falhas regressivas existentes antes de ampliar a superf?cie.
- Estabilizar turnos de voz e apresenta??o da transcri??o.
- Confirmar idioma, echo suppression, foco e cancelamento.

### Etapa 1 ? Contratos de orquestra??o
- Um contrato de evento para todos os canais.
- Uma sess?o por usu?rio/desktop.
- Idempot?ncia por turnId.
- Roteamento determin?stico antes do LLM.
- Resposta falada curta e conte?do longo apenas na tela.

### Etapa 2 ? H?brido controlado
- Ollama local-first.
- Fallback remoto explicitamente configur?vel.
- Bloqueio remoto para dados sens?veis.
- Diagn?stico de providers e custo.

### Etapa 3 ? Mem?ria unificada
- Definir SQLite can?nico.
- Adaptar mem?ria sem?ntica/epis?dica/procedimental.
- Pesquisa documental com permiss?es e proveni?ncia.

### Etapa 4 ? Capacidades e planejamento
- Consolidar registry e executor.
- Cobertura de ferramentas por dom?nio.
- Planner com checkpoints, cancelamento, retomada e verifica??o.

### Etapa 5 ? Automa??es e multimodalidade
- Agenda persistente e gatilhos locais.
- Home Assistant e integra??es externas opcionais.
- Vis?o, documentos e interface multimodal com consentimento.

### Etapa 6 ? Qualidade cont?nua
- Testes de contrato, simula??o, carga e falha.
- Benchmark em hardware real.
- Painel de sa?de e regress?es.
- Promo??o de capacidades somente ap?s testes reais.

## 12. Primeira sequ?ncia de implementa??o

1. N?o modificar o runtime antes de obter resultado completo da su?te de testes.
2. Corrigir falhas existentes em altera??es isoladas, sem descartar mudan?as locais.
3. Adicionar testes de contrato para idioma PT-BR, turnos ?nicos, idempot?ncia, fallback local-first e pol?tica.
4. Integrar eventos de voz e c?rebro por correlation/turn ID.
5. S? ent?o alterar roteamento, mem?ria ou execu??o de ferramentas.

## 13. Fora de escopo nesta etapa

- Reescrita do Electron/React/Python/Node.
- Remover provedores ou integra??es j? existentes.
- Instalar depend?ncias sem necessidade demonstrada.
- Habilitar pagamentos ou APIs pagas por padr?o.
- Dar acesso irrestrito ao sistema operacional.
- Treinar um modelo do zero no computador atual.
