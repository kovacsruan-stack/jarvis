# JARVIS Desktop 2.0 — Catálogo de Agentes Especializados

**Data:** 30 de Novembro de 2026  
**Módulo:** `bridge/agent/specialized_agents.mjs`  
**Coordenador Central:** `JarvisAgentCoordinator`

---

## 1. Visão Geral dos Perfis Especialistas

Para evitar sobrecarregar os modelos locais pequenos (`qwen3:1.7b` e `qwen2.5-coder:3b`) com 33 esquemas de ferramentas simultâneos, o **Coordenador Central** avalia a intenção e direciona a mensagem para um perfil especializado, filtrando somente o subconjunto estritamente relevante de ferramentas.

Todos os agentes compartilham:
- As políticas de segurança R0–R4 e travas do `ClaimGuard`.
- O isolamento estrito por workspaces no SQLite.
- A trilha unificada de auditoria.
- A execução sequencial (sem paralelismo que exceda os 16 GB de RAM ou 4 GB de VRAM da máquina).

---

## 2. Perfis de Agentes

### 1. Jarvis General
- **Papel:** Diálogo geral, raciocínio de senso comum, resumos e interações cotidianas.
- **Modelo:** `qwen3:1.7b`
- **Ferramentas:** `get_current_datetime`, `analyze_text`, `display`, `blade`.

### 2. Jarvis Developer
- **Papel:** Engenharia de software, TypeScript, Python, depuração de erros, refatoração de código, análise de complexidade Big O.
- **Modelo:** `qwen2.5-coder:3b`
- **Ferramentas:** `search_file`, `analyze_text`, `display`.

### 3. Jarvis Analyst
- **Papel:** Operações aritméticas, cálculo financeiro, conversões de medidas, matemática determinística e calendário.
- **Modelo:** `basic_calculator` e `financial_calculator` (CPU) + `qwen3:1.7b` para explicação dos resultados.
- **Ferramentas:** `basic_calculator`, `financial_calculator`, `convert_units`, `calculate_date_difference`, `calculate_date_offset`, `display`.

### 4. Jarvis Memory
- **Papel:** Gestão de memórias persistentes, busca FTS5, fatos de longo prazo, estatísticas e snapshots de backup.
- **Modelo:** `qwen3:1.7b`
- **Ferramentas:** `get_memory_context`, `search_memory`, `list_memory`, `get_memory_stats`, `save_memory`, `delete_memory`, `backup_memory_database`, `list_workspaces`.

### 5. Jarvis System
- **Papel:** Diagnóstico de CPU, memória RAM, VRAM e temperatura da GTX 1650, espaço livre em disco, modelos no Ollama e inicialização de apps permitidos.
- **Modelo:** `qwen3:1.7b`
- **Ferramentas:** `get_system_resources`, `get_local_ai_runtime`, `get_system_status`, `open_app`, `display`.

### 6. Jarvis Home
- **Papel:** Automação residencial, consulta de sensores, lâmpadas, climatização e acionamento autorizado no Home Assistant.
- **Modelo:** `qwen3:1.7b`
- **Ferramentas:** `home_assistant_status`, `list_home_assistant_entities`, `get_home_assistant_entity_state`, `control_home_assistant`, `display`.

### 7. Jarvis Planner
- **Papel:** Decomposição de tarefas complexas em grafo acíclico direcionado (DAG), aprovação de etapas e acompanhamento de planos.
- **Modelo:** `qwen3:1.7b`
- **Ferramentas:** `execute_plan`, `get_plan_status`, `approve_plan`, `cancel_plan`, `get_audit_summary`.

### Escopo atualizado dos especialistas

- Developer: inspeção de arquivos, análise estrutural de projeto, revisão de código, comparação de textos e exportação de relatórios.
- System: diagnóstico de conectividade e relatório operacional junto a CPU/RAM/GPU/disco.
- Planner: gestão de tarefas persistentes e execução de planos, sem contornar aprovações.
- Em tarefas complexas multidisciplinares, até dois especialistas auxiliares podem produzir análises sem ferramentas; o agente principal continua responsável pela resposta final.

### 8. Jarvis Gemma
- **Papel:** Raciocínio geral e análise multimodal local com o modelo Gemma 4 E2B.
- **Modelo:** `gemma4:e2b` via Ollama local.
- **Ativação:** solicitação explícita do usuário mencionando Gemma; o perfil geral permanece no Qwen 3 1.7B.
- **Ferramentas:** `get_current_datetime`, `analyze_text`, `display`, `blade`.
- **Limite de hardware:** o modelo não deve ser carregado se o gerenciador de recursos indicar pressão de RAM/VRAM; a troca para outro provedor permanece sujeita às políticas existentes.

**Proteção de execução do Jarvis Gemma:** se a margem física de RAM/VRAM não permitir carregar o modelo, o turno termina com aviso explícito; não há substituição silenciosa por modelo remoto.
