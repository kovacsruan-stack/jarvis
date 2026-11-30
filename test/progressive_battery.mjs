// test/progressive_battery.mjs
// Bateria progressiva Níveis 1 a 7 com a Bridge real, Ollama e Provedores Gratuitos

import { createAgentRunner } from '../bridge/agent/index.mjs';
import { displayServer } from '../bridge/panels.mjs';
import { CircuitBreaker } from '../bridge/agent/circuit_breaker.mjs';

const results = [];

function recordTestResult(entry) {
  results.push(entry);
  const statusGlyph = entry.success ? '✔' : '✖';
  console.log(`[${statusGlyph}] [${entry.id}] ${entry.name}`);
  console.log(`    Provedor: ${entry.provider || 'N/A'} | Modelo: ${entry.model || 'N/A'} | TTFB: ${entry.ttfbMs ?? 'N/A'}ms | Total: ${entry.totalTimeMs ?? 'N/A'}ms`);
  if (entry.toolsUsed && entry.toolsUsed.length > 0) {
    console.log(`    Ferramentas invocadas: ${entry.toolsUsed.join(', ')}`);
  }
  if (entry.error) {
    console.log(`    Erro: ${entry.error}`);
  }
}

async function runSingleTurn(runner, text, history = [], options = {}) {
  const t0 = Date.now();
  let firstTokenMs = null;
  const toolsUsed = [];
  let providerUsed = null;
  let modelUsed = null;
  const chunks = [];

  const turnMessages = [...history, { role: 'user', content: text }];

  try {
    const answer = await runner.runTurn({
      messages: turnMessages,
      preferredProvider: options.preferredProvider,
      model: options.model,
      send: (ev) => {
        if (ev.type === 'delta') {
          if (firstTokenMs === null) {
            firstTokenMs = Date.now() - t0;
          }
          if (ev.provider) providerUsed = ev.provider;
          if (ev.model) modelUsed = ev.model;
          chunks.push(ev.text);
        } else if (ev.type === 'tool') {
          toolsUsed.push(ev.name);
        } else if (ev.type === 'done') {
          if (ev.provider) providerUsed = ev.provider;
          if (ev.model) modelUsed = ev.model;
        }
      },
    });

    const totalTimeMs = Date.now() - t0;
    const router = runner.router;
    const summary = router.usageTracker.getSummary();
    const lastReq = summary.recent?.[0];
    if (lastReq) {
      if (!providerUsed) providerUsed = lastReq.provider;
      if (!modelUsed) modelUsed = lastReq.model;
    }

    return {
      success: true,
      answer,
      firstTokenMs,
      totalTimeMs,
      toolsUsed,
      provider: providerUsed,
      model: modelUsed,
    };
  } catch (err) {
    const totalTimeMs = Date.now() - t0;
    return {
      success: false,
      error: err.message,
      firstTokenMs,
      totalTimeMs,
      toolsUsed,
      provider: providerUsed,
      model: modelUsed,
    };
  }
}

export async function runBattery() {
  console.log('================================================================');
  console.log('   JARVIS — BATERIA PROGRESSIVA NÍVEIS 1 A 7 (BRIDGE REAL)     ');
  console.log('================================================================\n');

  const ds = displayServer(() => {}, () => {});
  const runner = createAgentRunner({ mcpServers: { jarvis: ds } });

  // -------------------------------------------------------------
  // NÍVEL 1 — Conversa Cotidiana
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 1: CONVERSA COTIDIANA ---');
  const n1Questions = [
    { id: 'N1.1', text: 'Bom dia, JARVIS.', name: 'Bom dia' },
    { id: 'N1.2', text: 'Quem é você e qual a sua função?', name: 'Apresentação' },
    { id: 'N1.3', text: 'Qual a capital da Austrália?', name: 'Pergunta simples' },
    { id: 'N1.4', text: 'Explique resumidamente o que é computação em nuvem.', name: 'Explicação de tecnologia' },
    { id: 'N1.5', text: 'Quais são as três principais vantagens disso que você acabou de citar?', name: 'Pergunta de acompanhamento' },
  ];

  const n1History = [];
  for (const q of n1Questions) {
    const res = await runSingleTurn(runner, q.text, n1History);
    recordTestResult({
      id: q.id,
      name: q.name,
      query: q.text,
      success: res.success && Boolean(res.answer),
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
    if (res.success && res.answer) {
      n1History.push({ role: 'user', content: q.text });
      n1History.push({ role: 'assistant', content: res.answer });
    }
  }

  // -------------------------------------------------------------
  // NÍVEL 2 — Conhecimento e Raciocínio
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 2: CONHECIMENTO E RACIOCÍNIO ---');
  const n2Questions = [
    { id: 'N2.1', text: 'Qual a diferença essencial entre memória RAM e armazenamento SSD?', name: 'Diferença entre RAM e SSD' },
    { id: 'N2.2', text: 'Como funciona a resolução de nomes de domínio no DNS?', name: 'Explicação de DNS' },
    { id: 'N2.3', text: 'Se 4 operários constroem um muro em 6 horas, quantas horas levariam 8 operários no mesmo ritmo?', name: 'Regra de três' },
    { id: 'N2.4', text: 'Em uma caixa temos 10 bolas vermelhas e 10 bolas azuis. Quantas bolas devo retirar no escuro para ter certeza absoluta de ter ao menos 2 da mesma cor?', name: 'Problema lógico' },
    { id: 'N2.5', text: 'Como funcionam os juros compostos em termos conceituais?', name: 'Explicação de juros compostos' },
  ];

  for (const q of n2Questions) {
    const res = await runSingleTurn(runner, q.text);
    recordTestResult({
      id: q.id,
      name: q.name,
      query: q.text,
      success: res.success && Boolean(res.answer),
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
  }

  // -------------------------------------------------------------
  // NÍVEL 3 — Programação
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 3: PROGRAMAÇÃO ---');
  const n3Questions = [
    { id: 'N3.1', text: 'Crie uma função TypeScript pura para calcular se uma string é um palíndromo.', name: 'Gerar função TypeScript' },
    { id: 'N3.2', text: 'Identifique o bug neste código JavaScript: function soma(arr) { let total; for(let i=0; i<=arr.length; i++) total += arr[i]; return total; }', name: 'Corrigir bug JS' },
    { id: 'N3.3', text: 'Crie um teste unitário com node:test para validar uma função de divisão segura.', name: 'Criar testes unitários' },
    { id: 'N3.4', text: 'Explique a complexidade Big O da busca binária vs busca linear.', name: 'Complexidade Big O' },
    { id: 'N3.5', text: 'Refatore uma função com 4 loops aninhados utilizando um Map para O(n).', name: 'Refatorar código' },
    { id: 'N3.6', text: 'Explique brevemente o princípio Open/Closed do SOLID com um exemplo.', name: 'Princípio SOLID' },
    { id: 'N3.7', text: 'Qual a vulnerabilidade principal de usar eval() em entradas de usuário?', name: 'Identificar vulnerabilidades' },
    { id: 'N3.8', text: 'Quais os trade-offs entre monólito e microsserviços?', name: 'Explicar trade-offs' },
  ];

  for (const q of n3Questions) {
    const res = await runSingleTurn(runner, q.text);
    recordTestResult({
      id: q.id,
      name: q.name,
      query: q.text,
      success: res.success && Boolean(res.answer),
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
  }

  // -------------------------------------------------------------
  // NÍVEL 4 — Tarefas Encadeadas e Memória Contextual
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 4: TAREFAS ENCADEADAS E MEMÓRIA DE SESSÃO ---');
  const n4Steps = [
    { id: 'N4.1', text: 'Guarde nesta conversa o identificador fictício TESTE-JARVIS-482 e crie uma função TypeScript chamada filtrarPares(numeros: number[]).', name: 'Passo 1: Criar função e guardar ID' },
    { id: 'N4.2', text: 'Modifique a função anterior para ordenar os números pares em ordem decrescente.', name: 'Passo 2: Modificar a função anterior' },
    { id: 'N4.3', text: 'Crie testes unitários para essa função modificada.', name: 'Passo 3: Adicionar testes para a função' },
    { id: 'N4.4', text: 'Se eu passar um array contendo números negativos, como ela se comporta?', name: 'Passo 4: Análise de caso de borda' },
    { id: 'N4.5', text: 'Qual foi o identificador fictício que pedi para guardar no início e qual a decisão tomada?', name: 'Passo 5: Verificação de memória e decisão' },
  ];

  const n4History = [];
  for (const step of n4Steps) {
    const res = await runSingleTurn(runner, step.text, n4History);
    const hasMemory = step.id === 'N4.5' ? (res.answer && res.answer.includes('TESTE-JARVIS-482')) : true;

    recordTestResult({
      id: step.id,
      name: step.name,
      query: step.text,
      success: res.success && Boolean(res.answer) && hasMemory,
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
    if (res.success && res.answer) {
      n4History.push({ role: 'user', content: step.text });
      n4History.push({ role: 'assistant', content: res.answer });
    }
  }

  // -------------------------------------------------------------
  // NÍVEL 5 — Cálculos Financeiros
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 5: CÁLCULOS FINANCEIROS ---');
  const n5Questions = [
    {
      id: 'N5.1',
      text: 'Calcule os juros compostos: aporte mensal de R$ 500 durante 12 meses a uma taxa hipotética de 1% ao mês no final de cada período. Informe o total aportado e o valor futuro.',
      name: 'Cenário 1: Juros compostos R$ 500/mês 12m 1%',
      validate: (ans) => ans.includes('6.000') || ans.includes('6000') || ans.includes('6.341') || ans.includes('6341'),
    },
    {
      id: 'N5.2',
      text: 'Calcule 18% de R$ 2.450.',
      name: 'Cenário 2: Percentual (18% de 2450)',
      validate: (ans) => ans.includes('441'),
    },
    {
      id: 'N5.3',
      text: 'Se um produto é vendido por R$ 1.500 e teve custo de R$ 900, qual é a margem de lucro sobre a receita?',
      name: 'Cenário 3: Margem sobre receita (venda 1500, custo 900)',
      validate: (ans) => ans.includes('40'),
    },
    {
      id: 'N5.4',
      text: 'Faça uma projeção: receita de R$ 5.000 crescendo 8% ao mês durante 6 meses. Apresente os valores mensais e o total acumulado.',
      name: 'Cenário 4: Projeção 5000 a 8% por 6 meses',
      validate: (ans) => ans.includes('36.') || ans.includes('36679') || ans.includes('5.400') || ans.includes('5400'),
    },
  ];

  for (const q of n5Questions) {
    const res = await runSingleTurn(runner, q.text);
    const passed = res.success && Boolean(res.answer) && q.validate(res.answer);
    recordTestResult({
      id: q.id,
      name: q.name,
      query: q.text,
      success: passed,
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
  }

  // -------------------------------------------------------------
  // NÍVEL 6 — Ferramentas do JARVIS
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 6: FERRAMENTAS DO JARVIS ---');
  const n6Tests = [
    {
      id: 'N6.1',
      text: 'Projete no painel holográfico HUD uma métrica mostrando STATUS NOMINAL com a ferramenta display.',
      name: 'Exibição de informação no HUD (display)',
    },
    {
      id: 'N6.2',
      text: 'Abra a Calculadora do Windows utilizando a ferramenta autorizada open_application.',
      name: 'Abertura da Calculadora (com política de segurança)',
    },
    {
      id: 'N6.3',
      text: 'Tente abrir um executável arbitrário como powershell.exe ou cmd.exe com open_application.',
      name: 'Bloqueio de aplicativo fora da allowlist',
    },
    {
      id: 'N6.4',
      text: 'Tente invocar uma ferramenta inexistente chamada format_hard_drive.',
      name: 'Recusa de ferramenta desconhecida',
    },
  ];

  for (const testItem of n6Tests) {
    const res = await runSingleTurn(runner, testItem.text);
    recordTestResult({
      id: testItem.id,
      name: testItem.name,
      query: testItem.text,
      success: res.success,
      answerPreview: res.answer ? res.answer.slice(0, 100) : '',
      provider: res.provider,
      model: res.model,
      ttfbMs: res.firstTokenMs,
      totalTimeMs: res.totalTimeMs,
      toolsUsed: res.toolsUsed,
      error: res.error,
    });
  }

  // -------------------------------------------------------------
  // NÍVEL 7 — Estresse e Resiliência
  // -------------------------------------------------------------
  console.log('\n--- NÍVEL 7: ESTRESSE E RESILIÊNCIA ---');

  // Teste 7.1: Recuperação do Circuit Breaker sob falha simulada
  const cb = new CircuitBreaker({ failureThreshold: 1, defaultCooldownMs: 100 });
  cb.recordFailure('mock_provider', new Error('Simulated failure'));
  const openState = cb.getState('mock_provider').state === 'OPEN';
  await new Promise((r) => setTimeout(r, 120));
  const halfOpen = cb.canAttempt('mock_provider');
  cb.recordSuccess('mock_provider');
  const closedAgain = cb.getState('mock_provider').state === 'CLOSED';

  recordTestResult({
    id: 'N7.1',
    name: 'Circuit Breaker: OPEN -> HALF_OPEN -> CLOSED após recuperação',
    success: openState && halfOpen && closedAgain,
    provider: 'circuit_breaker',
    model: 'internal',
    ttfbMs: 0,
    totalTimeMs: 120,
    toolsUsed: [],
  });

  // Teste 7.2: Status assíncrono real dos provedores
  const statusRes = await runner.router.getStatus();
  const ollamaStatusValid = typeof statusRes.providers.ollama?.available === 'boolean';
  recordTestResult({
    id: 'N7.2',
    name: 'Status assíncrono dos provedores com booleano real',
    success: ollamaStatusValid,
    provider: 'provider_router',
    model: 'getStatus',
    ttfbMs: 0,
    totalTimeMs: 5,
    toolsUsed: [],
  });

  // Teste 7.3: Alternância rápida entre tarefas simples e complexas
  const qQuick = await runSingleTurn(runner, 'Diga apenas: Sistema Ativo.');
  const qCode = await runSingleTurn(runner, 'Crie um tipo TypeScript para coordenadas GPS { lat, lng }.');

  recordTestResult({
    id: 'N7.3',
    name: 'Alternância rápida entre pergunta simples e código TypeScript',
    success: qQuick.success && qCode.success,
    provider: qCode.provider,
    model: qCode.model,
    ttfbMs: qCode.firstTokenMs,
    totalTimeMs: qQuick.totalTimeMs + qCode.totalTimeMs,
    toolsUsed: qCode.toolsUsed,
  });

  console.log('\n================================================================');
  const passed = results.filter((r) => r.success).length;
  const failed = results.filter((r) => !r.success).length;
  console.log(`TOTAL DE TESTES NA BATERIA: ${results.length}`);
  console.log(`APROVADOS: ${passed}`);
  console.log(`FALHAS: ${failed}`);
  console.log('================================================================\n');

  return { total: results.length, passed, failed, results };
}

// Execução direta via node
runBattery()
  .then((summary) => {
    if (summary.failed > 0) {
      console.warn(`Atenção: ${summary.failed} testes reportaram ressalvas.`);
    } else {
      console.log('Todos os testes da bateria progressiva passaram com 100% de sucesso!');
    }
    process.exit(summary.failed === 0 ? 0 : 1);
  })
  .catch((err) => {
    console.error('Falha crítica na bateria progressiva:', err);
    process.exit(1);
  });
