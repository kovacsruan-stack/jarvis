# JARVIS Desktop 2.0 — Política de Recursos de Hardware e Gerenciamento de Modelos

**Data:** 30 de Novembro de 2026  
**Hardware Alvo:**
- **CPU:** Intel Core i5-9300HF @ 2.40 GHz (4 núcleos físicos / 8 threads lógicos)
- **RAM:** 16 GB DDR4 (16.68 GB visíveis no sistema)
- **GPU:** NVIDIA GeForce GTX 1650 (4096 MiB VRAM dedicada)
- **Armazenamento:** SSD NVMe / SATA (C:\ com 114 GB livres; D:\ com 228 GB livres)
- **Ollama:** 0.40+ (Modelos: `qwen3:1.7b` e `qwen2.5-coder:3b`)

---

## 1. Desafio Crítico: Limite de VRAM (4 GB)

Em ambientes desktop Windows 10/11, o subsistema DWM (Desktop Window Manager), navegadores (Chrome), terminais e aplicações gráficas (incluindo o Electron e Three.js do JARVIS) consomem continuamente entre **1.4 GB e 2.0 GB de VRAM**.

Restam para o backend de IA local aproximadamente **1.8 GB a 2.2 GB de VRAM livre**.

### Comportamento dos Modelos:
- `qwen3:1.7b`: Consome ~1.27 GB de VRAM. Cabe 100% na GPU com folga (~250 ms TTFB).
- `qwen2.5-coder:3b`: Consome ~2.16 GB de VRAM. Cabe na GPU, ocupando praticamente toda a memória restante (~280 ms TTFB).

> **REGRA FUNDAMENTAL:**  
> Carregar simultaneamente `qwen3:1.7b` e `qwen2.5-coder:3b` estoura a VRAM de 4 GB. Quando isso ocorre, o driver NVIDIA aloca memória compartilhada na RAM do sistema, aumentando a latência de inferência em até 10 vezes.

---

## 2. Ações do `HardwareResourceManager` e `ModelLifecycleManager`

1. **Seleção de Modelo Único:** Apenas um modelo neural permanece ativo por vez na GPU.
2. **Descarregamento sob Demanda:** Ao alternar de tarefa (ex.: de conversa geral para programação), se a pressão de VRAM for superior a 75%, o modelo anterior é explicitamente descarregado chamando a API do Ollama com `keep_alive: 0`.
3. **Trava de Inferência (`activeInferenceLock`):** Um modelo nunca é descarregado se estiver no meio da geração de um turno ativo.
4. **Dimensionamento Dinâmico de Contexto (`num_ctx`):**
   - Pressão Normal / Moderada: Contexto de 4096 tokens.
   - Pressão Alta / Crítica (> 80% RAM/VRAM): Contexto reduzido preventivamente para 2048 tokens.
5. **Keep-Alive Adaptativo:**
   - Normal: 10 minutos (evita recarregamentos frequentes).
   - Pressão Alta: 2 minutos.
   - Pressão Crítica: 1 minuto.

---

## 3. Divisão de Trabalho CPU vs GPU

| Função | Unidade de Processamento | Justificativa |
|---|---|---|
| Inferência LLM (`qwen3` / `qwen2.5-coder`) | **GPU (NVIDIA GTX 1650)** | Tensor cores e CUDA aceleram a taxa de geração para 25–35 tokens/s |
| Pipeline de Áudio (VAD adaptativo + Vosk) | **CPU (Intel i5-9300HF)** | Processamento contínuo em background consome < 3% de CPU |
| Cálculos Determinísticos (Calculadoras) | **CPU (Intel i5-9300HF)** | Resposta em < 2 ms sem alocação de GPU |
| SQLite FTS5 (Busca BM25) | **CPU + SSD** | Leituras indexadas em < 3 ms sem impacto em VRAM |
| Holograma 3D Three.js | **GPU (WebRTC/WebGL)** | Renderização compartilhada gerenciada pelo Electron |

---

## 5. Telemetria observada no computador (30/11/2026)

A leitura foi feita sem alterar configurações do Windows.

| Métrica | Valor observado |
|---|---:|
| CPU | Intel Core i5-9300HF — 4 núcleos / 8 threads |
| RAM física | 15,91 GB total; 2,76 GB livres na amostra |
| GPU | GTX 1650 — 4096 MiB |
| VRAM | 1348 MiB usados; 2588 MiB livres |
| Temperatura da GPU | 66 °C |
| Utilização da GPU | 3% |
| Unidade D: | 476,92 GB total; 212,48 GB livres |
| Arquivo de paginação | 43.100 MB alocados |
| Paginação em uso | 2.460 MB na amostra; pico registrado de 25.465 MB |

Processos de maior consumo na amostra: vmmemWSL (~1,63 GB), llama-server (~678 MB), instâncias do Chrome, Memory Compression, MsMpEng, Node e Antigravity.

A API local do Ollama respondeu e listou qwen3:1.7b (Q4_K_M, ~1,36 GB em disco) e qwen2.5-coder:3b (Q4_K_M, ~1,93 GB em disco). O executável ollama não estava no PATH da sessão PowerShell, mas o processo e a API local estavam disponíveis.

**Interpretação:** a amostra tinha pouca RAM física livre, apesar de a VRAM estar relativamente folgada. O maior ganho imediato é investigar o limite de memória do WSL e o processo llama-server antes de aumentar contexto ou executar inferências concorrentes. Os valores são instantâneos, não uma média de uso.

**Segurança operacional:** nenhuma alteração automática foi feita em D:/pagefile.sys, WSL, serviços, drivers ou configurações globais do Windows.

### 5.1. Controle de inferência e troca de modelos

- Uma fila global permite uma inferência ativa por vez e até oito solicitações aguardando.
- O contexto é reduzido por requisição quando a pressão de RAM ou VRAM é alta (2.048 tokens nesta condição).
- O keep_alive acompanha a pressão: 2 minutos sob pressão alta, 1 minuto em condição crítica.
- A projeção de VRAM considera o uso atual mais o tamanho instalado do modelo-alvo, como estimativa conservadora.
- O JARVIS só descarrega um modelo anterior que ele próprio marcou como gerenciado; não descarrega modelos desconhecidos iniciados por outras aplicações.
- Os limites são enviados à API do Ollama por inferência; não alteram variáveis globais nem configurações permanentes.

- Se a troca de modelo não puder liberar VRAM com segurança, ou a projeção indicar uso igual/superior a 95%, o AgentRunner exclui Ollama daquela inferência e tenta OpenRouter Free/Gemini conforme disponibilidade. Nenhum modelo de outro aplicativo é encerrado para liberar espaço.
- O modelo só passa a ser considerado gerenciado pelo JARVIS depois que a primeira resposta real chega do Ollama; uma simples tentativa de preparação não registra posse do modelo.

**Limite de isolamento:** o serviço Ollama é compartilhado no computador. O JARVIS evita descarregar modelos que nunca gerenciou, mas não consegue provar se outro cliente está usando simultaneamente o mesmo modelo que ele carregou. Em ambientes com vários clientes Ollama concorrentes, a opção mais isolada é executar uma instância dedicada do Ollama para o JARVIS em uma porta própria.

### 5.2. Teste real de fallback sob pressão de VRAM

Em uma segunda amostra, a API /api/ps reportou qwen2.5-coder:3b com 2.163.568.803 bytes residentes em VRAM e apenas 448 MiB livres na GTX 1650. Ao preparar qwen3:1.7b, o ModelLifecycleManager recusou uma nova carga local por pressão projetada de VRAM. O AgentRunner selecionou openrouter/free e excluiu Ollama daquele turno. A validação usou um roteador simulado, portanto confirmou a decisão e o encaminhamento sem fazer uma chamada externa nem descarregar o modelo em uso.

### Perfil de hardware confirmado

- O verificador cognitivo não presume mais que a máquina sempre tenha uma GTX 1650. O perfil de GPU é atualizado apenas a partir de uma medição confirmada do HardwareResourceManager.
- Se Ollama estiver online, mas a consulta de GPU/VRAM falhar, o gerenciador tenta CPU-only sob limites estritos de RAM/CPU; sem margem suficiente, bloqueia a inferência local e tenta um provedor gratuito alternativo.
- Quando a GPU é detectada, o perfil (modelo e VRAM total) é enviado ao FactVerifier para reduzir contradições com especificações antigas.

### Fallback CPU-only condicionado à memória física

Quando a VRAM não pode ser usada com segurança, o gerenciador tenta uma alternativa local CPU-only antes do provedor externo. A decisão exige RAM física livre estimada em pelo menos 1,75× o tamanho do modelo + 1,5 GiB de reserva e CPU abaixo de 85%; se a leitura de CPU estiver indisponível, exige mais 1 GiB de margem. Se os limites não forem atendidos, a inferência local é bloqueada.

No modo CPU-only, Ollama recebe num_gpu: 0, até quatro threads, contexto de 2.048 tokens e keep_alive de 1 minuto. A opção é por requisição e não altera o serviço Ollama global. Esse modo pode ser significativamente mais lento; o JARVIS não sacrifica a RAM do Windows para forçar a execução.

### 5.3. Alertas consultivos de recursos

O `HardwareResourceManager` agora anexa `resourceWarnings` ao snapshot e os devolve no evento cognitivo do AgentRunner:
- CPU >= 85%: aviso; >= 95%: crítico.
- RAM >= 85%: aviso; >= 92%: crítico.
- VRAM >= 80%: aviso; >= 92%: crítico, somente quando a GPU foi detectada.
- GPU >= 85 °C: crítico.
- RAM >= 85% junto com pagefile >= 85%: pressão combinada de memória.
- Menos de 10 GiB livres no volume do projeto: aviso de armazenamento.

Os alertas são informativos: não alteram pagefile, serviços, drivers, processos ou variáveis globais do Ollama.
Quando o probe de GPU falha, o snapshot informa `available=false` e VRAM/modelo como `null`; o JARVIS não apresenta mais a GTX 1650 ou 4 GB como se tivessem sido medidos naquele turno.

### 5.4. Política de memória virtual e armazenamento

- O pagefile é monitorado como métrica de diagnóstico, não como RAM adicional nem como acelerador de inferência.
- Não fixar um pagefile de 64 GB com base em relatos isolados de máquinas diferentes. Manter o gerenciamento automático do Windows até existir benchmark repetível que justifique uma alteração.
- Não usar `mlock` por padrão em uma máquina com 16 GB de RAM; evitar manter pesos residentes à força enquanto Electron, WSL e outros processos competem por memória.
- Não desativar `mmap` automaticamente. O benefício depende da pressão real de memória e do tamanho do modelo.
- Não reduzir espaço livre do SSD com downloads de modelos redundantes. Antes de baixar novos pesos, verificar o tamanho instalado e a margem de armazenamento.

### 5.5. Ajustes globais do Ollama

`OLLAMA_NUM_PARALLEL=1` e `OLLAMA_MAX_LOADED_MODELS=1` são opções a considerar para uma instância dedicada, mas não são gravadas automaticamente pelo JARVIS. A fila local do AgentRunner já limita a uma inferência ativa e oito solicitações aguardando. Qualquer mudança global exige benchmark e reinicialização controlada do serviço.
## 6. Gemma 4 E2B — política de compatibilidade e segurança

- Modelo local autorizado: `gemma4:e2b`; tamanhos publicados pelo catálogo Ollama variam aproximadamente de 4,6 GB a 7,5 GB, conforme os componentes e a quantização distribuídos.
- O modelo foi incluído na allowlist local e no perfil de hardware, mas **não substitui o Qwen como modelo geral padrão**.
- O perfil `Jarvis Gemma` é acionado quando o usuário solicita explicitamente Gemma. A proteção de recursos continua obrigatória antes da inferência.
- Na medição de 30/11/2026, o host apresentou 15,91 GB de RAM, cerca de 3,2 GB livres, 2.540 MiB de VRAM livres e 43.100 MB de pagefile alocado. A paginação não deve ser tratada como substituta de RAM física.
- Com essa margem de memória, não se deve forçar o carregamento nem aumentar o pagefile automaticamente. O modelo deve permanecer descarregado quando o gerenciador não confirmar margem suficiente.
- A instalação dos pesos em disco é independente do carregamento em RAM/VRAM. Inferência real deve ser testada com contexto de 2.048 tokens, uma única inferência ativa e monitoramento de RAM, VRAM, CPU e latência.

### 6.1. Plano de offload misto do Gemma 4 E2B

- Quando não houver outro modelo Ollama iniciado por terceiros, o gerenciador calcula uma divisão CPU/GPU para o Gemma E2B (35 camadas; no máximo 16 camadas GPU).
- Reserva no mínimo 512 MiB de VRAM para o Windows, driver e composição da área de trabalho.
- Exige CPU abaixo de 85% e RAM física livre suficiente para o peso estimado das camadas em CPU, margem de 20% e reserva adicional de 1,25 GiB.
- Usa contexto de 2.048 tokens, até quatro threads de CPU e `keep_alive: 1m`.
- Se qualquer requisito falhar, o modelo permanece descarregado. O JARVIS não encerra modelos carregados por outros aplicativos.
- Quando o usuário solicitar explicitamente Gemma e o hardware bloquear a carga, o JARVIS informa o bloqueio em vez de substituir silenciosamente o modelo por um provedor remoto.

### 6.2. Estado observado após a integração

Na verificação final, o Ollama reportou `qwen2.5-coder:3b` ativo, ocupando aproximadamente 2,01 GB de VRAM e deixando 1.476 MiB livres na GTX 1650. O Gemma permaneceu instalado em disco e descarregado. Como o Qwen foi iniciado fora do ciclo gerenciado do JARVIS, o sistema não o encerra automaticamente; a seleção do Gemma permanece bloqueada até existir margem de hardware suficiente.
