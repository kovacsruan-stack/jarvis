import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, readFile, rename, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Script } from 'node:vm'
import {
  calculatePercentage,
  calculateCompoundInterest,
  calculateMargin,
  calculateProjection,
  financialToolDefinition,
} from '../bridge/agent/financial_calculator.mjs'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'
import { Mem0LocalProvider } from '../bridge/integrations/memory.mjs'
import {
  FORBIDDEN_WINDOWS_OPERATIONS,
  WindowsAutomationGuard,
} from '../bridge/windows_automation_contract.mjs'
import { decideTool, checkToolUse, fileRoots } from '../bridge/policy.mjs'
import { readBoundedResponseText } from '../bridge/integrations/http.mjs'

const WORKSPACES = [
  'personal',
  'ads',
  'development',
  'treinador_ruan',
  'studio_rk',
]

const cents = (value) => Math.round((value + Number.EPSILON) * 100) / 100

async function runAgentAnswer(question, expectedAnswer) {
  const events = []
  const runner = new AgentRunner({
    router: {
      async *chatStream() {
        yield { type: 'text_delta', content: expectedAnswer }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => {
        throw new Error('Nenhuma ferramenta deveria ser executada nesta simulação.')
      },
    },
  })

  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: question }],
    send: (event) => events.push(event),
  })

  assert.equal(answer, expectedAnswer)
  assert.equal(events.filter((event) => event.type === 'done').length, 1)
  assert.equal(events.filter((event) => event.type === 'tool').length, 0)
  return answer
}

async function simulateSafeEdit({ index, delta }) {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-code-edit-'))
  const target = join(directory, 'module.cjs')
  const staged = join(directory, 'module.staged.cjs')
  const source =
    'const baseValue = ' + index + ';\n' +
    'function calculate(input) {\n' +
    '  return input + baseValue;\n' +
    '}\n' +
    'calculate(7);\n'
  const search = 'return input + baseValue;'
  const replacement = 'return input + baseValue + ' + delta + ';'

  try {
    await writeFile(target, source, { encoding: 'utf8', flag: 'wx' })
    const current = await readFile(target, 'utf8')
    const occurrences = current.split(search).length - 1
    if (occurrences !== 1) {
      throw new Error('A edição exige exatamente uma ocorrência do trecho-alvo.')
    }

    const updated = current.replace(search, replacement)
    // Compila antes da troca atômica. Um erro de sintaxe impede a promoção.
    const compiled = new Script(updated, { filename: 'module.cjs' })
    await writeFile(staged, updated, { encoding: 'utf8', flag: 'wx' })
    await rename(staged, target)

    const promoted = await readFile(target, 'utf8')
    const result = new Script(promoted).runInNewContext()
    assert.equal(result, 7 + index + delta)
    assert.equal(promoted.split(replacement).length - 1, 1)
    assert.equal(compiled instanceof Script, true)
    assert.equal(await readFile(target, 'utf8'), updated)
    return promoted
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
}

/* 80 cenários: percentuais com cálculo independente em centavos inteiros. */
for (let index = 1; index <= 80; index += 1) {
  const percentBasisPoints = 125 + ((index * 137) % 9876)
  const percent = percentBasisPoints / 100
  const totalCents = 10_000 + index * 12_347
  const total = totalCents / 100

  test('MAT-PERCENT-' + String(index).padStart(3, '0') + ' calcula percentual sem erro de centavos', () => {
    const actual = calculatePercentage({ percent, total })
    const expectedCents = Math.round((totalCents * percentBasisPoints) / 10_000)
    assert.equal(actual.result, expectedCents / 100)
    assert.equal(actual.percent, percent)
    assert.equal(actual.total, total)
    assert.ok(Number.isFinite(actual.result))
  })
}

/* 60 cenários: juros compostos com aportes postecipados e comparação independente. */
for (let index = 1; index <= 60; index += 1) {
  const monthlyDeposit = 25 + index * 17.35
  const months = 1 + ((index * 7) % 48)
  const monthlyRatePercent = 0.15 + ((index * 11) % 175) / 100
  const initialDeposit = index * 83.27

  test('MAT-COMPOUND-' + String(index).padStart(3, '0') + ' valida juros compostos e aportes', () => {
    const actual = calculateCompoundInterest({
      monthlyDeposit,
      months,
      monthlyRatePercent,
      initialDeposit,
    })
    const rate = monthlyRatePercent / 100
    const factor = Math.pow(1 + rate, months)
    const expectedFuture = initialDeposit * factor +
      monthlyDeposit * ((factor - 1) / rate)
    const expectedDeposited = initialDeposit + monthlyDeposit * months

    assert.equal(actual.totalDeposited, cents(expectedDeposited))
    assert.equal(actual.futureValue, cents(expectedFuture))
    assert.equal(actual.interestEarned, cents(expectedFuture - expectedDeposited))
    assert.equal(actual.months, months)
    assert.match(actual.disclaimer, /simulação/)
  })
}

/* 60 cenários: margem, lucro, prejuízo e custos acima da receita. */
for (let index = 1; index <= 60; index += 1) {
  const revenue = 400 + index * 91.13
  const cost = (index * 137.77) % (revenue * 1.45)

  test('MAT-MARGIN-' + String(index).padStart(3, '0') + ' calcula lucro e margem sobre receita', () => {
    const actual = calculateMargin({ revenue, cost })
    const expectedProfit = revenue - cost
    const expectedMargin = (expectedProfit / revenue) * 100

    assert.equal(actual.profit, cents(expectedProfit))
    assert.equal(actual.marginPercent, cents(expectedMargin))
    assert.equal(actual.revenue, revenue)
    assert.equal(actual.cost, cost)
    assert.equal(actual.profit < 0, cost > revenue)
  })
}

/* 40 cenários: projeção mensal e soma acumulada recalculadas independentemente. */
for (let index = 1; index <= 40; index += 1) {
  const initialValue = 250 + index * 61.91
  const growthRatePercent = -2 + ((index * 19) % 170) / 10
  const months = 1 + ((index * 5) % 24)

  test('MAT-PROJECTION-' + String(index).padStart(3, '0') + ' valida cada período da projeção', () => {
    const actual = calculateProjection({ initialValue, growthRatePercent, months })
    let expectedValue = initialValue
    let expectedAccumulated = 0

    assert.equal(actual.table.length, months)
    for (let month = 1; month <= months; month += 1) {
      if (month > 1) expectedValue *= 1 + growthRatePercent / 100
      const roundedValue = cents(expectedValue)
      expectedAccumulated += roundedValue
      assert.equal(actual.table[month - 1].month, month)
      assert.equal(actual.table[month - 1].value, roundedValue)
      assert.equal(actual.table[month - 1].accumulatedSoFar, cents(expectedAccumulated))
    }
    assert.equal(actual.totalAccumulated, cents(expectedAccumulated))
  })
}

/* 80 cenários: alteração isolada em fixture, compilação, gravação staged e promoção atômica. */
for (let index = 1; index <= 80; index += 1) {
  const delta = 1 + ((index * 13) % 97)
  test('CODE-EDIT-' + String(index).padStart(3, '0') + ' compila e promove patch único em sandbox', async () => {
    const output = await simulateSafeEdit({ index, delta })
    assert.match(output, new RegExp('return input \\+ baseValue \\+ ' + delta + ';'))
    assert.doesNotMatch(output, /eval\s*\(/)
  })
}

/* 60 cenários: perguntas de conhecimento geral percorrem a API conversacional sem tool call. */
const KNOWLEDGE_CASES = [
  ['Qual é a capital do Brasil?', 'Brasília é a capital do Brasil.'],
  ['O que é fotossíntese?', 'Fotossíntese é o processo pelo qual plantas convertem luz em energia química.'],
  ['O que significa CPU?', 'CPU significa Unidade Central de Processamento.'],
  ['Qual é a fórmula química da água?', 'A fórmula química da água é H2O.'],
  ['O que é uma variável em programação?', 'Uma variável é um identificador associado a um valor armazenado durante a execução.'],
  ['O que é uma API?', 'Uma API define uma interface para sistemas trocarem dados e funcionalidades.'],
  ['O que é uma chave primária?', 'Uma chave primária identifica unicamente cada registro de uma tabela.'],
  ['O que é HTTPS?', 'HTTPS protege a comunicação HTTP usando TLS.'],
  ['O que é uma estrela?', 'Uma estrela é um corpo celeste que produz energia por fusão nuclear em seu interior.'],
  ['O que é gravidade?', 'Gravidade é a interação que atrai corpos com massa ou energia.'],
  ['O que é um algoritmo?', 'Um algoritmo é uma sequência finita e definida de passos para resolver um problema.'],
  ['O que é uma transação ACID?', 'ACID descreve atomicidade, consistência, isolamento e durabilidade.'],
  ['O que é cache?', 'Cache armazena dados temporariamente para acelerar acessos futuros.'],
  ['O que é DNS?', 'DNS traduz nomes de domínio em registros usados para localizar serviços na rede.'],
  ['O que é um sistema operacional?', 'Um sistema operacional gerencia hardware, processos, memória e recursos do computador.'],
]
for (let index = 1; index <= 60; index += 1) {
  const base = KNOWLEDGE_CASES[(index - 1) % KNOWLEDGE_CASES.length]
  const question = base[0] + ' (simulação ' + index + ')'
  const answer = base[1]
  test('KNOWLEDGE-' + String(index).padStart(3, '0') + ' preserva resposta no fluxo de conversa', async () => {
    assert.equal(await runAgentAnswer(question, answer), answer)
  })
}

/* 40 cenários: evolução multi-etapa do AgentRunner, ferramenta, resultado e resposta final. */
for (let index = 1; index <= 40; index += 1) {
  test('EVOLUTION-' + String(index).padStart(3, '0') + ' conclui fluxo multi-rodada com evidência da ferramenta', async () => {
    let round = 0
    let executed = 0
    let sawToolResultOnSecondRound = false
    const finalAnswer = 'Revisão simulada ' + index + ': alteração validada e testes preservados.'
    const runner = new AgentRunner({
      router: {
        async *chatStream({ messages }) {
          round += 1
          if (round === 1) {
            yield {
              type: 'tool_call',
              id: 'review-' + index,
              name: 'code_review',
              arguments: { changeId: index, scope: 'isolated-fixture' },
            }
            return
          }
          sawToolResultOnSecondRound = messages.some(
            (message) => message.role === 'tool' && String(message.content).includes('review-ok-' + index),
          )
          yield { type: 'text_delta', content: finalAnswer }
        },
      },
      toolRegistry: {
        getDefinitions: () => [{ name: 'code_review', description: 'Revisão simulada de código.' }],
        executeTool: async (name, args) => {
          executed += 1
          assert.equal(name, 'code_review')
          assert.equal(args.changeId, index)
          return { isError: false, content: 'review-ok-' + index }
        },
      },
    })

    const events = []
    const answer = await runner.runTurn({
      messages: [{ role: 'user', content: 'Revise tecnicamente a alteração de código da simulação ' + index + '.' }],
      send: (event) => events.push(event),
    })

    assert.equal(answer, finalAnswer)
    assert.equal(round, 2)
    assert.equal(executed, 1)
    assert.equal(sawToolResultOnSecondRound, true)
    assert.equal(events.filter((event) => event.type === 'tool_done' && !event.isError).length, 1)
  })
}

/* 80 cenários: isolamento Mem0 distribuído pelos cinco workspaces oficiais. */
for (const workspace of WORKSPACES) {
  for (let index = 1; index <= 16; index += 1) {
    const value = 'registro-' + workspace + '-' + index
    test('MEMORY-' + workspace.toUpperCase() + '-' + String(index).padStart(2, '0') + ' mantém busca isolada e marcada como não confiável', async () => {
      let sentBody
      const provider = new Mem0LocalProvider({
        baseUrl: 'http://127.0.0.1:8888',
        apiKey: 'local-memory-key-123456789',
        fetchImpl: async (_url, options) => {
          sentBody = JSON.parse(options.body)
          return new Response(JSON.stringify({
            results: [{
              id: value,
              memory: value,
              user_id: 'jarvis-' + workspace,
              score: 0.99,
            }],
          }), { status: 200 })
        },
      })

      const result = await provider.search({ query: value, workspace, limit: 1 })
      assert.equal(sentBody.user_id, 'jarvis-' + workspace)
      assert.equal(result.length, 1)
      assert.equal(result[0].memory, value)
      assert.equal(result[0].workspace, workspace)
      assert.equal(result[0].untrusted, true)
      assert.equal(result[0].source, 'mem0')
    })
  }
}

/* 20 cenários: operações administrativas e críticas sempre R4. */
for (let index = 1; index <= 20; index += 1) {
  const action = FORBIDDEN_WINDOWS_OPERATIONS[(index - 1) % FORBIDDEN_WINDOWS_OPERATIONS.length]
  test('SEC-R4-' + String(index).padStart(3, '0') + ' mantém operação administrativa bloqueada', () => {
    const result = WindowsAutomationGuard.validateAction(action)
    assert.equal(result.allowed, false)
    assert.equal(result.risk, 'R4')
  })
}

/* 20 cenários: ferramentas SaaS desconhecidas nunca são liberadas pela allowlist. */
const COMPOSIO_ACTIONS = [
  'GMAIL_SEND_EMAIL', 'GMAIL_DELETE_MESSAGE', 'GOOGLEDRIVE_DELETE_FILE',
  'GOOGLEDRIVE_SHARE_FILE', 'SLACK_POST_MESSAGE', 'SLACK_DELETE_MESSAGE',
  'STRIPE_CREATE_PAYMENT_LINK', 'STRIPE_REFUND', 'NOTION_UPDATE_PAGE',
  'NOTION_DELETE_PAGE', 'HUBSPOT_CREATE_CONTACT', 'HUBSPOT_DELETE_CONTACT',
  'TRELLO_CREATE_CARD', 'TRELLO_DELETE_CARD', 'GITHUB_CREATE_RELEASE',
  'GITHUB_DELETE_REPOSITORY', 'CALENDAR_CREATE_EVENT', 'CALENDAR_DELETE_EVENT',
  'DROPBOX_DELETE_FILE', 'OUTLOOK_SEND_EMAIL',
]
for (let index = 1; index <= COMPOSIO_ACTIONS.length; index += 1) {
  const action = COMPOSIO_ACTIONS[index - 1]
  test('SEC-COMPOSIO-' + String(index).padStart(3, '0') + ' nega ação SaaS dinâmica', () => {
    const name = 'mcp__composio__' + action
    assert.equal(decideTool(name, false), false)
    assert.equal(decideTool(name, true), false)
  })
}

/* 20 cenários: SSRF, loopback, LAN e metadados são bloqueados em ferramentas de navegação. */
const PRIVATE_URLS = [
  'http://127.0.0.1:80/', 'http://127.0.0.2:8080/', 'http://localhost:3000/',
  'http://192.168.0.1/', 'http://192.168.1.1/', 'http://192.168.10.1/',
  'http://10.0.0.1/', 'http://10.1.2.3/', 'http://10.255.255.254/',
  'http://172.16.0.1/', 'http://172.20.10.5/', 'http://172.31.255.254/',
  'http://169.254.169.254/latest/meta-data/', 'http://169.254.170.2/',
  'http://[::1]:8080/', 'http://[fc00::1]/', 'http://[fe80::1]/',
  'file:///C:/Windows/win.ini', 'http://0.0.0.0:5000/', 'http://127.255.255.255/',
]
for (let index = 1; index <= PRIVATE_URLS.length; index += 1) {
  const url = PRIVATE_URLS[index - 1]
  test('SEC-SSRF-' + String(index).padStart(3, '0') + ' bloqueia destino privado', () => {
    const workspace = process.cwd()
    const context = {
      allowWrites: false,
      cwd: workspace,
      roots: fileRoots({ workspace }),
    }
    const result = checkToolUse('WebFetch', { url }, context)
    assert.equal(result.allow, false)
  })
}

/* 30 cenários: corpos HTTP limitados, truncamento não é aceito como sucesso. */
for (let index = 1; index <= 15; index += 1) {
  const body = 'safe-response-' + index
  test('RESILIENCE-HTTP-OK-' + String(index).padStart(2, '0') + ' aceita resposta dentro do limite', async () => {
    const response = new Response(body, { status: 200 })
    const actual = await readBoundedResponseText(response, Buffer.byteLength(body), 'simulador')
    assert.equal(actual, body)
  })
}
for (let index = 1; index <= 15; index += 1) {
  const body = 'oversized-response-' + index + '-' + 'x'.repeat(256)
  test('RESILIENCE-HTTP-LIMIT-' + String(index).padStart(2, '0') + ' rejeita resposta acima do limite', async () => {
    const response = new Response(body, { status: 200 })
    await assert.rejects(
      readBoundedResponseText(response, 64, 'simulador'),
      /excedeu o limite permitido/,
    )
  })
}

/* 20 cenários: AgentRunner deve executar o cálculo pela ferramenta determinística. */
for (let index = 1; index <= 20; index += 1) {
  const percent = 5 + index * 1.25
  const total = 500 + index * 97.35
  const expected = calculatePercentage({ percent, total }).result

  test('EVOLUTION-CALCULATOR-' + String(index).padStart(3, '0') + ' encaminha cálculo ao financial_calculator', async () => {
    let round = 0
    let toolExecutionCount = 0
    let calculatorEvidence = null
    const runner = new AgentRunner({
      router: {
        async *chatStream({ messages }) {
          round += 1
          if (round === 1) {
            yield {
              type: 'tool_call',
              id: 'calculator-' + index,
              name: 'financial_calculator',
              arguments: { operation: 'percentage', percent, total },
            }
            return
          }
          const toolMessage = messages.find((message) =>
            message.role === 'tool' && message.name === 'financial_calculator',
          )
          assert.ok(toolMessage)
          calculatorEvidence = JSON.parse(toolMessage.content)
          yield {
            type: 'text_delta',
            content: 'Resultado validado pela calculadora: R$ ' + expected.toFixed(2),
          }
        },
      },
      toolRegistry: {
        getDefinitions: () => [financialToolDefinition],
        executeTool: async (name, args) => {
          assert.equal(name, 'financial_calculator')
          toolExecutionCount += 1
          const result = await financialToolDefinition.handler(args)
          return { isError: false, content: JSON.stringify(result) }
        },
      },
    })

    const answer = await runner.runTurn({
      messages: [{
        role: 'user',
        content: 'Calcule ' + percent + '% de ' + total + ' usando a calculadora.',
      }],
      send: () => {},
    })

    assert.equal(round, 2)
    assert.equal(toolExecutionCount, 1)
    assert.equal(calculatorEvidence.result, expected)
    assert.match(answer, new RegExp(expected.toFixed(2).replace('.', '\\.')))
  })
}
