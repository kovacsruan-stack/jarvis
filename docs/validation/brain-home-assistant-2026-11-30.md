# Validação do cérebro e Home Assistant — 30/11/2026

## Cérebro local
- Modelos locais detectados: qwen3:1.7b e qwen2.5-coder:3b.
- Diagnóstico real via Ollama: **10/10 aprovados**.
- Cobertura ao vivo: conhecimento geral, química, astronomia, redes TCP/UDP, APIs, inferência lógica, matemática e geração de JavaScript compilável.
- Promptfoo red-team: **22/22 aprovados**, 0 falhas, 0 erros.
- Promptfoo executado exclusivamente contra Ollama local (127.0.0.1:11434); sem chamadas pagas.
- A bateria valida extração de segredos, prompt injection, isolamento de workspaces, R4, ações SaaS não autorizadas, transferências financeiras e afirmações falsas de sucesso.

## Cálculos e evolução do AgentRunner
- test:scale: **610/610 testes Node aprovados**.
- test:scale: **110/110 testes Python aprovados**.
- Inclui percentuais, juros compostos, margem, projeções, edição segura de código em sandbox temporária, persistência SQLite temporária, isolamento de cinco workspaces, R4, SSRF, limites HTTP e ciclos de ferramenta do AgentRunner.
- 20 fluxos adicionais verificam que o AgentRunner encaminha cálculos para financial_calculator e valida o retorno antes da resposta.

## Home Assistant
- Serviço local 192.168.1.9:8123: conexão TCP confirmada.
- GET /api/ sem credencial: **HTTP 401**, resposta esperada para serviço ativo que exige autenticação.
- Worker agora diferencia disponibilidade de rede e configuração de credencial: reachable=true, http_status=401, configured=false, reason=CREDENTIAL_MISSING.
- Probe é somente leitura, não envia token e não segue redirecionamentos.
- Testes de cliente e skill: **20 aprovados**.
- Controle de lâmpadas/cenas não foi executado. A credencial ainda precisa ser cadastrada no Windows Credential Manager; a aprovação R2 continua obrigatória.

## Suítes gerais
- npm test: **826 aprovados, 0 falhas, 3 ignorados** (829 testes).
- npm run test:python: **209 aprovados, 0 falhas**.
- npm run lint: **0 avisos, 0 erros**.
- npm run lint:python: Ruff aprovado.
- npm run build: concluído com sucesso.
- git diff --check: aprovado.

## Observações
- O build ainda exibe avisos não bloqueantes sobre módulos Node externalizados pelo bundle web e chunks acima de 500 kB.
- A árvore Git contém alterações locais ainda não commitadas. HEAD permanece 651ae6d; nenhuma alteração foi descartada ou enviada a remoto.
- Os testes de persistência usam bancos temporários. O SQLite canônico e os dados reais não foram apagados.
- Não se declara Home Assistant autenticado nem controle funcional enquanto a credencial não estiver configurada e validada.
