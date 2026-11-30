// test/advanced_agent_features.test.mjs
// Testes unitários para roteador de tarefas, calculadora financeira determinística,
// ferramenta open_application e resiliência do CircuitBreaker

import test from 'node:test';
import assert from 'node:assert/strict';
import { detectTaskType, selectModelForTask, TASK_TYPES } from '../bridge/agent/task_router.mjs';
import {
  calculateCompoundInterest,
  calculatePercentage,
  calculateMargin,
  calculateProjection,
  financialToolDefinition,
} from '../bridge/agent/financial_calculator.mjs';
import {
  isAppLaunchAllowed,
  launchApplication,
} from '../bridge/agent/app_launcher.mjs';
import { CircuitBreaker, ERROR_CATEGORIES } from '../bridge/agent/circuit_breaker.mjs';

test('1. TaskRouter — Roteamento Inteligente por Intenção', async (t) => {
  await t.test('Detecta intenção de programação', () => {
    assert.equal(detectTaskType('Crie uma função TypeScript para fatorial'), TASK_TYPES.CODING);
    assert.equal(detectTaskType('Como resolver esse bug no Express?'), TASK_TYPES.CODING);
    assert.equal(detectTaskType('Explique a complexidade Big O dessa busca'), TASK_TYPES.CODING);
    assert.equal(detectTaskType('Refatore este código seguindo SOLID'), TASK_TYPES.CODING);
  });

  await t.test('Distingue explicação conceitual de implementação de banco de dados', () => {
    assert.equal(detectTaskType('Defina banco de dados em uma frase.'), TASK_TYPES.GENERAL);
    assert.equal(detectTaskType('Explique como funciona um banco de dados relacional.'), TASK_TYPES.REASONING);
    assert.equal(detectTaskType('Implemente uma migração do banco de dados PostgreSQL.'), TASK_TYPES.CODING);
  });

  await t.test('Preserva contexto de programação em perguntas de acompanhamento', () => {
    const history = [
      { role: 'user', content: 'Crie uma função TypeScript' },
      { role: 'assistant', content: 'function test() {}' },
    ];
    assert.equal(detectTaskType('Adicione validação para entradas nulas', history), TASK_TYPES.CODING);
    assert.equal(detectTaskType('Agora crie testes unitários para essa solução', history), TASK_TYPES.CODING);
    assert.equal(detectTaskType('Otimize esse código', history), TASK_TYPES.CODING);
  });

  await t.test('Detecta intenção financeira e cálculos', () => {
    assert.equal(detectTaskType('Calcule os juros compostos de R$ 500 ao mês'), TASK_TYPES.FINANCIAL);
    assert.equal(detectTaskType('Qual a margem de lucro de um produto que custa 900 e vende por 1500?'), TASK_TYPES.FINANCIAL);
    assert.equal(detectTaskType('Quanto é 18% de 2450?'), TASK_TYPES.FINANCIAL);
  });

  await t.test('Detecta conversa casual', () => {
    assert.equal(detectTaskType('Olá, bom dia!'), TASK_TYPES.CASUAL);
    assert.equal(detectTaskType('Tudo bem com você?'), TASK_TYPES.CASUAL);
    assert.equal(detectTaskType('Quem é você?'), TASK_TYPES.CASUAL);
  });

  await t.test('Seleciona modelo correto para cada tarefa', () => {
    const codingModel = selectModelForTask(TASK_TYPES.CODING);
    assert.equal(codingModel.preferredModel, 'qwen2.5-coder:3b');

    const casualModel = selectModelForTask(TASK_TYPES.CASUAL);
    assert.equal(casualModel.preferredModel, 'qwen3:1.7b');

    const financialModel = selectModelForTask(TASK_TYPES.FINANCIAL);
    assert.equal(financialModel.preferredModel, 'qwen3:1.7b');
  });
});

test('2. FinancialCalculator — Cálculos Financeiros Determinísticos', async (t) => {
  await t.test('Cenário 1: Juros compostos com aporte mensal (R$ 500, 12 meses, 1% a.m.)', () => {
    const res = calculateCompoundInterest({
      monthlyDeposit: 500,
      months: 12,
      monthlyRatePercent: 1.0,
      initialDeposit: 0,
    });

    assert.equal(res.totalDeposited, 6000.00);
    assert.ok(Math.abs(res.futureValue - 6341.25) < 0.10, `Valor futuro esperado ~6341.25, obtido: ${res.futureValue}`);
    assert.ok(Math.abs(res.interestEarned - 341.25) < 0.10, `Juros esperados ~341.25, obtido: ${res.interestEarned}`);
    assert.ok(res.disclaimer.includes('hipotética'));
  });

  await t.test('Cenário 2: Percentual (18% de R$ 2.450)', () => {
    const res = calculatePercentage({ percent: 18, total: 2450 });
    assert.equal(res.result, 441.00);
  });

  await t.test('Cenário 3: Margem sobre receita (venda 1500, custo 900)', () => {
    const res = calculateMargin({ revenue: 1500, cost: 900 });
    assert.equal(res.profit, 600.00);
    assert.equal(res.marginPercent, 40.00);
  });

  await t.test('Cenário 4: Projeção de crescimento (R$ 5.000, 8% a.m., 6 meses)', () => {
    const res = calculateProjection({ initialValue: 5000, growthRatePercent: 8, months: 6 });
    assert.equal(res.months, 6);
    assert.equal(res.table.length, 6);
    assert.equal(res.table[0].value, 5000.00);
    assert.equal(res.table[1].value, 5400.00);
    assert.equal(res.table[2].value, 5832.00);
    assert.ok(Math.abs(res.table[3].value - 6298.56) < 0.05);
    assert.ok(Math.abs(res.table[4].value - 6802.44) < 0.05);
    assert.ok(Math.abs(res.table[5].value - 7346.64) < 0.05);
    assert.ok(Math.abs(res.totalAccumulated - 36679.64) < 0.20);
  });

  await t.test('Handler da ferramenta financial_calculator executa operações', async () => {
    const res = await financialToolDefinition.handler({
      operation: 'percentage',
      percent: 10,
      total: 500,
    });
    assert.equal(res.result, 50.00);
  });
});

test('3. AppLauncher — Ferramenta Segura open_application', async (t) => {
  await t.test('Bloqueia execução quando JARVIS_ALLOW_APP_LAUNCH está desativado', async () => {
    const origEnv = process.env.JARVIS_ALLOW_APP_LAUNCH;
    delete process.env.JARVIS_ALLOW_APP_LAUNCH;

    try {
      assert.equal(isAppLaunchAllowed(), false);
      const res = await launchApplication('calculator');
      assert.equal(res.allowed, false);
      assert.equal(res.isError, true);
      assert.ok(res.message.includes('desativada por política'));
    } finally {
      if (origEnv !== undefined) process.env.JARVIS_ALLOW_APP_LAUNCH = origEnv;
    }
  });

  await t.test('Bloqueia executáveis desconhecidos ou fora da allowlist', async () => {
    const origEnv = process.env.JARVIS_ALLOW_APP_LAUNCH;
    process.env.JARVIS_ALLOW_APP_LAUNCH = '1';

    try {
      const res = await launchApplication('powershell.exe');
      assert.equal(res.allowed, false);
      assert.equal(res.isError, true);
      assert.ok(res.message.includes('não está na lista permitida'));
    } finally {
      if (origEnv !== undefined) process.env.JARVIS_ALLOW_APP_LAUNCH = origEnv;
      else delete process.env.JARVIS_ALLOW_APP_LAUNCH;
    }
  });

  await t.test('Executa spawn seguro com shell=false usando mock quando autorizado', async () => {
    const origEnv = process.env.JARVIS_ALLOW_APP_LAUNCH;
    process.env.JARVIS_ALLOW_APP_LAUNCH = '1';

    let spawnedWith = null;
    const mockSpawn = (exe, args, opts) => {
      spawnedWith = { exe, args, opts };
      return { unref: () => {} };
    };

    try {
      const res = await launchApplication('calculator', { spawnFn: mockSpawn });
      assert.equal(res.success, true);
      assert.equal(res.appId, 'calculator');
      assert.ok(spawnedWith);
      assert.equal(spawnedWith.exe, 'calc.exe');
      assert.equal(spawnedWith.opts.shell, false, 'shell DEVE ser estritamente false');
    } finally {
      if (origEnv !== undefined) process.env.JARVIS_ALLOW_APP_LAUNCH = origEnv;
      else delete process.env.JARVIS_ALLOW_APP_LAUNCH;
    }
  });
});

test('4. CircuitBreaker — Classificação Inteligente de Erros', async (t) => {
  await t.test('Classifica erros por categoria', () => {
    const cb = new CircuitBreaker();
    assert.equal(cb.classifyError(new Error('Rate limit exceeded (429)')), ERROR_CATEGORIES.RATE_LIMIT);
    assert.equal(cb.classifyError(new Error('Provedor ollama não enviou o primeiro token em 12000 ms.')), ERROR_CATEGORIES.TIMEOUT);
    assert.equal(cb.classifyError(new Error('connect ECONNREFUSED 127.0.0.1:11434')), ERROR_CATEGORIES.CONNECTION);
    assert.equal(cb.classifyError(new Error('Function call is missing a thought_signature')), ERROR_CATEGORIES.TOOL_SCHEMA_ERROR);
    assert.equal(cb.classifyError(new Error('Value looks like object, but can\'t find closing \'}\' symbol')), ERROR_CATEGORIES.TOOL_SCHEMA_ERROR);
  });

  await t.test('Erro de schema de ferramenta não abre circuito para conversação geral', () => {
    const cb = new CircuitBreaker({ failureThreshold: 2 });
    assert.equal(cb.canAttempt('gemini'), true);

    cb.recordFailure('gemini', new Error('Function call is missing a thought_signature'));
    assert.equal(cb.canAttempt('gemini'), true, 'Circuito DEVE permanecer aberto após erro de schema de tool');
    assert.equal(cb.getState('gemini').failures, 0, 'Falhas gerais não devem ser incrementadas');
  });

  await t.test('Suporta recuperação em HALF_OPEN', () => {
    const cb = new CircuitBreaker({ failureThreshold: 1, defaultCooldownMs: 50 });
    cb.recordFailure('ollama', new Error('Timeout'));
    assert.equal(cb.canAttempt('ollama'), false);
    assert.equal(cb.getState('ollama').state, 'OPEN');

    // Aguarda expirar cooldown
    return new Promise((resolve) => {
      setTimeout(() => {
        assert.equal(cb.canAttempt('ollama'), true);
        assert.equal(cb.getState('ollama').state, 'HALF_OPEN');

        // Se suceder, volta a CLOSED
        cb.recordSuccess('ollama');
        assert.equal(cb.getState('ollama').state, 'CLOSED');
        resolve();
      }, 70);
    });
  });
});
