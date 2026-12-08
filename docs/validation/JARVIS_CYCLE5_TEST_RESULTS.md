# JARVIS 4.0 — Resultados de Testes do Ciclo 5

Data: `2026-12-01`

## 1. Resumo Consolidado

| Verificação | Escopo | Resultado Real | Duração |
|---|---|---|---:|
| **`npm test` (Node.js)** | Regressão completa (unitário, integração, concorrência, segurança, simulações, `voice_worker.py` real) | **1.021 aprovados / 0 falhas / 3 ignorados (WSL)** (1.024 total) | 75,05s |
| **`npm run test:python`** | Regressão completa Python Core (`pytest`) | **273 aprovados / 0 falhas** | 51,90s |
| **`test/cycle5-operations.test.mjs`** | Memory Engine (TTL, contradições, privacidade, concorrência, persistência), Planner Engine + verificação pós-execução HA, Agentes (não-escalada) e `/api/operations/overview` | **3/3 suítes aprovadas (0 falhas)** | 1,19s |
| **`test/capability-simulations-1000.test.mjs`** | Simulações comportamentais nos 40 módulos (60 × 40) | **2.400/2.400 cenários aprovados** | 3,53s |
| **Home Assistant (somente leitura real)** | `HomeAssistantAdapter.getDiagnostics()` + `discoverEntities()` contra `http://192.168.1.9:8123` | **HTTP 200 (`CONNECTED`) · 33 entidades reais** (0 ações físicas) | <1s |
| **`npm run lint` (Oxlint)** | Análise estática JS/TS (178 arquivos) | **0 avisos / 0 erros** | 33ms |
| **`npm run lint:python` (Ruff)** | Análise estática Python Core | **All checks passed!** | — |
| **`npm run build`** | TypeScript (`tsc -b`) + Vite build de produção | **Limpo (0 erros)** | 1,66s |

## 2. Testes Ignorados (Transparência)
- Os **3 testes ignorados** em `npm test` são testes específicos de ambiente WSL/Linux que permanecem condicionalmente pulados em execução nativa Windows (comportamento idêntico ao baseline anterior).

## 3. Separação Simulado vs Real
- **Real (somente leitura / processo real):** Conexão HTTP 200 ao Home Assistant local (`http://192.168.1.9:8123`, 33 entidades) via Windows Credential Manager (`JARVIS/HOME_ASSISTANT/LONG_LIVED_ACCESS_TOKEN`) e subprocesso real `desktop/voice_worker.py`.
- **Simulado (mockado):** Execução de rotinas residenciais no `PlannerEngine` (`"prepare minha casa para dormir"`), simulação de falha pós-execução (`UNVERIFIED`), reconexão WebSocket e testes de concorrência/persistência de memória em diretório temporário.
