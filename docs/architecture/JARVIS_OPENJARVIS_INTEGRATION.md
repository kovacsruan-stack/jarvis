# JARVIS 4.0 — Integração OpenJarvis (Apache-2.0) e Correções Desktop/Voz

## 1. Origem e Licenciamento
Componentes adaptados de **[open-jarvis/OpenJarvis](https://github.com/open-jarvis/OpenJarvis)** (*Stanford Hazy Research & Scaling Intelligence Lab*), sob licença **Apache-2.0**, mantendo avisos de atribuição e operação 100% local/gratuita (`FREE_ONLY_MODE=true`, custo efetivo `US$ 0,00`).

---

## 2. Correções Críticas de Desktop, Voz e Preload
1. **Preload Sandbox-Safe ([preload.cjs](file:///D:/GitHub/jarvis-main/jarvis-main/desktop/preload.cjs)):** Substituído o preload ESM incompatível com `sandbox: true` no Electron 45 por CommonJS estrito, garantindo que `window.jarvisDesktop` esteja sempre disponível no renderer oculto e no painel aberto.
2. **Supervisão Resiliente da Bridge e Fila de Voz ([main.mjs](file:///D:/GitHub/jarvis-main/jarvis-main/desktop/main.mjs), [config.ts](file:///D:/GitHub/jarvis-main/jarvis-main/src/config.ts)):**
   - Reutilização limpa de instância JARVIS saudável em `127.0.0.1:8787` ou alocação automática em porta livre (`8788..8799`) sem crash `EADDRINUSE`.
   - Buffer de comandos `set_mode` até o evento `ready` do `voice_worker.py`, eliminando condições de corrida durante o carregamento do Vosk/OpenWakeWord/Faster-Whisper.
   - Conexão padrão em `ws://127.0.0.1:8787` evitando atraso de fallback IPv6 (`[::1]`) no Windows.
3. **Captura Compartilhada Windows WASAPI ([audio_devices.py](file:///D:/GitHub/jarvis-main/jarvis-main/desktop/audio_devices.py), [voice_worker.py](file:///D:/GitHub/jarvis-main/jarvis-main/desktop/voice_worker.py)):** Seleção preferencial do endpoint **Windows WASAPI** (`48000Hz`, latência de `3ms`, modo compartilhado sem bloqueio exclusivo MME) com fallback automático entre Host APIs.

---

## 3. Os 8 Módulos Integrados do OpenJarvis

| Módulo | Arquivo no JARVIS 4.0 | Inspiração OpenJarvis | Função |
|---|---|---|---|
| **1. LoopGuard** | `bridge/agent/loop_guard.mjs` | `agents/loop_guard.py` | Hash `SHA-256(tool, args)`, detecção ping-pong `A-B-A-B`, orçamento de polling e *warn-before-block*. |
| **2. InformationFlowGuard** | `bridge/agent/security/information_flow_guard.mjs` | `security/{taint,injection_scanner,credential_stripper}.py` | `TaintTracker` com `SINK_POLICY` anti-exfiltração, `PromptInjectionScanner` e `CredentialStripper`. |
| **3. Complexidade & Agentes Híbridos** | `bridge/agent/learning/complexity_and_hybrid_router.mjs` | `learning/routing/complexity.py` & `agents/hybrid/` | Score `0.0–1.0`, orçamento de tokens para *thinking models* e paradigmas gratuitos `Advisors` / `Archon` / `SkillOrchestra`. |
| **4. Compressão de Sessão (4 estágios)** | `bridge/agent/session_compressor.mjs` | `sessions/compression.py` | Pré-compressão determinística sem LLM, remoção de segredos, consolidação de histórico antigo e teto de janela. |
| **5. Busca Híbrida + Grafo + Deep Research** | `bridge/agent/knowledge/hybrid_knowledge_store.mjs` | `tools/storage/{bm25,hybrid,knowledge_graph}.py` | `Okapi BM25` + vetores densos locais + Grafo de Conhecimento com fusão RRF e pesquisa *multi-hop* citada. |
| **6. Parser `SKILL.md` & Trace Overlays** | `bridge/agent/skills/skill_markdown_and_traces.mjs` | `skills/{parser,overlay}.py` & `traces/` | Compatibilidade `agentskills.io` com teto de segurança `<= R2`, catálogo XML e *overlays* *few-shot* gerados de *traces*. |
| **7. Telemetria Intelligence Per Watt** | `bridge/agent/telemetry/ipw_telemetry.mjs` | `telemetry/{efficiency,energy_nvidia}.py` & `server/savings.py` | Monitoramento de Watts/VRAM (`nvidia-smi` / TDP), `Intelligence Per Joule` e economia acumulada vs APIs pagas. |
| **8. Morning Digest & `jarvis doctor`** | `bridge/agent/autonomy/morning_digest.mjs`, `scripts/jarvis-doctor.mjs` | `agents/morning_digest.py` & `cli/doctor_cmd.py` | Briefing matinal falado com card multimodal e diagnóstico completo de saúde via `npm run doctor`. |
