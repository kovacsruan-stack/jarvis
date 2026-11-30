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
