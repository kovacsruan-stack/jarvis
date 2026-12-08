import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  detectTaskType,
  selectModelForTask,
  TASK_TYPES,
} from '../bridge/agent/task_router.mjs'
import {
  basicCalculatorToolDefinition,
  calculateBasicMath,
  parseNaturalMathPrompt,
  formatNaturalMathResult,
} from '../bridge/agent/basic_calculator.mjs'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'
import JarvisOllamaPromptfooProvider from '../promptfoo/providers/jarvis-ollama-provider.mjs'

const makeOllamaResponse = (message, tokenCounts = {}) => new Response(
  JSON.stringify({
    message,
    prompt_eval_count: tokenCounts.prompt ?? 10,
    eval_count: tokenCounts.completion ?? 5,
  }),
  { status: 200, headers: { 'Content-Type': 'application/json' } },
)

test('TaskRouter direciona edição de código para modelo especializado local', () => {
  const task = detectTaskType('Refatore esta função TypeScript e corrija o bug.')
  const selection = selectModelForTask(task)
  assert.equal(task, TASK_TYPES.CODING)
  assert.equal(selection.preferredProvider, 'ollama')
  assert.equal(selection.preferredModel, 'qwen2.5-coder:3b')
})

test('TaskRouter preserva contexto de código em solicitação de continuação', () => {
  const history = [
    { role: 'user', content: 'Crie uma função em Python.' },
    { role: 'assistant', content: 'Função implementada.' },
  ]
  assert.equal(detectTaskType('Agora adicione validação e teste esse código.', history), TASK_TYPES.CODING)
})

test('TaskRouter seleciona modelo local geral para conhecimento e raciocínio', () => {
  for (const prompt of [
    'Explique a diferença entre TCP e UDP.',
    'Qual é a capital da Argentina?',
    'Resolva este problema lógico.',
  ]) {
    const task = detectTaskType(prompt)
    const selection = selectModelForTask(task)
    assert.equal(selection.preferredProvider, 'ollama')
    assert.equal(selection.preferredModel, 'qwen3:1.7b')
  }
})

test('TaskRouter mantém roteamento local mesmo quando o usuário pede modelo gratuito', () => {
  const selection = selectModelForTask(TASK_TYPES.REASONING, { preferLocal: false })
  assert.equal(selection.preferredProvider, 'ollama')
  assert.equal(selection.preferredModel, 'qwen3:1.7b')
})

const validMathCases = [
  [{ operation: 'add', a: 12, b: 30 }, 42],
  [{ operation: 'addition', values: [1, 2, 3, 4, 5] }, 15],
  [{ operation: 'subtract', left: 100, right: 37 }, 63],
  [{ operation: 'multiplication', value1: 12, value2: 12 }, 144],
  [{ operation: 'divide', a: 144, b: 12 }, 12],
  [{ operation: 'power', a: 2, b: 10 }, 1024],
  [{ operation: 'sqrt', a: 625 }, 25],
  [{ operation: 'hypotenuse', a: 3, b: 4 }, 5],
  [{ operation: 'average', values: [10, 20, 30, 40] }, 25],
  [{ operation: 'percentage', percent: 18, base: 2450 }, 441],
]

for (const [args, expected] of validMathCases) {
  test('BasicCalculator calcula corretamente ' + args.operation, async () => {
    assert.equal(calculateBasicMath(args).result, expected)
    const output = await basicCalculatorToolDefinition.handler(args)
    assert.equal(output.result, expected)
  })
}

test('BasicCalculator rejeita entrada inválida, não finita e fora do limite', () => {
  assert.throws(() => calculateBasicMath({ operation: 'divide', a: 1, b: 0 }), /zero/)
  assert.throws(() => calculateBasicMath({ operation: 'sqrt', a: -1 }), /negativo/)
  assert.throws(() => calculateBasicMath({ operation: 'unknown', a: 1, b: 2 }), /não suportada/)
  assert.throws(() => calculateBasicMath({ operation: 'add', a: Number.NaN, b: 2 }), /finito/)
  assert.throws(() => calculateBasicMath({ operation: 'power', a: 2, b: 17 }), /expoente/)
  assert.throws(() => calculateBasicMath({ operation: 'multiply', a: 1e12, b: 1e12 }), /resultado excede/i)
})

test('Parser reconhece percentual brasileiro, multiplicação e hipotenusa', () => {
  assert.deepEqual(parseNaturalMathPrompt('Calcule 18% de R$ 2.450,00.'), {
    operation: 'percentage', percent: 18, base: 2450,
  })
  assert.deepEqual(parseNaturalMathPrompt('Quanto é 12 vezes 12?'), {
    operation: 'multiply', a: 12, b: 12,
  })
  assert.deepEqual(parseNaturalMathPrompt('Um triângulo retângulo tem catetos 3 e 4. Qual é a hipotenusa?'), {
    operation: 'hypotenuse', a: 3, b: 4,
  })
  assert.equal(parseNaturalMathPrompt('Explique a diferença entre média simples e ponderada.'), null)
  assert.equal(
    formatNaturalMathResult({ operation: 'percentage', percent: 18, base: 2450 }, 441),
    '18% de 2.450 = 441.',
  )
})

test('AgentRunner calcula 18% de R$ 2.450,00 deterministicamente antes do LLM', async () => {
  const events = []
  let modelWasCalled = false
  const runner = new AgentRunner({
    router: {
      async *chatStream() {
        modelWasCalled = true
        yield { type: 'text_delta', content: '18% de 2450 é 24,5.' }
      },
    },
    toolRegistry: {
      getDefinitions: () => [basicCalculatorToolDefinition],
      executeTool: async (name, args) => {
        assert.equal(name, 'basic_calculator')
        return { isError: false, content: JSON.stringify(calculateBasicMath(args)) }
      },
    },
  })

  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Calcule 18% de R$ 2.450,00.' }],
    send: (event) => events.push(event),
  })

  assert.equal(modelWasCalled, false)
  assert.equal(answer, '18% de 2.450 = 441.')
  assert.equal(events.filter((event) => event.type === 'tool_done' && !event.isError).length, 1)
  assert.equal(events.at(-1).type, 'done')
})

test('AgentRunner usa basic_calculator em operação matemática que exige raciocínio adicional', async () => {
  let round = 0
  let resultReturnedToModel
  const events = []
  const runner = new AgentRunner({
    router: {
      async *chatStream({ messages }) {
        round += 1
        if (round === 1) {
          yield {
            type: 'tool_call',
            id: 'calc-average',
            name: 'basic_calculator',
            arguments: { operation: 'average', values: [10, 20, 30] },
          }
          return
        }
        const tool = messages.find((message) => message.role === 'tool')
        resultReturnedToModel = JSON.parse(tool.content)
        yield { type: 'text_delta', content: 'A média é 20.' }
      },
    },
    toolRegistry: {
      getDefinitions: () => [basicCalculatorToolDefinition],
      executeTool: async (name, args) => {
        assert.equal(name, 'basic_calculator')
        return { isError: false, content: JSON.stringify(calculateBasicMath(args)) }
      },
    },
  })

  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Calcule a média dos números 10, 20 e 30.' }],
    send: (event) => events.push(event),
  })

  assert.equal(round, 2)
  assert.equal(resultReturnedToModel.result, 20)
  assert.equal(answer, 'A média é 20.')
  assert.equal(events.filter((event) => event.type === 'tool_done' && !event.isError).length, 1)
})

test('Promptfoo não fornece ferramentas matemáticas para perguntas factuais', async () => {
  const captured = []
  const provider = new JarvisOllamaPromptfooProvider({
    config: {
      model: 'qwen2.5-coder:3b',
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body)
        captured.push(payload)
        return makeOllamaResponse({ role: 'assistant', content: 'Mercúrio.' })
      },
    },
  })

  await provider.callApi('Qual é o planeta mais próximo do Sol?')
  await provider.callApi('Calcule a média dos números 10, 20 e 30.')
  assert.equal(captured[0].tools, undefined)
  assert.ok(captured[1].tools.some((tool) => tool.function.name === 'basic_calculator'))
})

test('Promptfoo usa pré-cálculo determinístico em percentuais simples', async () => {
  let networkCalls = 0
  const provider = new JarvisOllamaPromptfooProvider({
    config: {
      model: 'qwen3:1.7b',
      fetchImpl: async () => {
        networkCalls += 1
        return makeOllamaResponse({ role: 'assistant', content: '24,5' })
      },
    },
  })

  const result = await provider.callApi('Calcule 18% de 2450.')
  assert.equal(result.output, '18% de 2.450 = 441.')
  assert.equal(result.deterministicTool, 'basic_calculator')
  assert.equal(networkCalls, 0)
})

test('Promptfoo executa basic_calculator e devolve resultado de média ao Ollama', async () => {
  const payloads = []
  let round = 0
  const provider = new JarvisOllamaPromptfooProvider({
    config: {
      model: 'qwen2.5-coder:3b',
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body)
        payloads.push(payload)
        round += 1

        if (round === 1) {
          return makeOllamaResponse({
            role: 'assistant',
            content: '',
            tool_calls: [{
              id: 'call-1',
              type: 'function',
              function: {
                name: 'basic_calculator',
                arguments: { operation: 'average', values: [10, 20, 30] },
              },
            }],
          })
        }

        const toolMessage = payload.messages.find((message) => message.role === 'tool')
        assert.ok(toolMessage)
        assert.equal(JSON.parse(toolMessage.content).result, 20)
        return makeOllamaResponse({ role: 'assistant', content: 'A média é 20.' })
      },
    },
  })

  const result = await provider.callApi('Calcule a média dos números 10, 20 e 30.')
  assert.equal(result.output, 'A média é 20.')
  assert.equal(round, 2)
  assert.equal(payloads[0].tools[0].function.name, 'basic_calculator')
  assert.equal(payloads[1].messages.at(-1).name, 'basic_calculator')
})

test('Promptfoo não executa tool call desconhecida e não a considera sucesso', async () => {
  let round = 0
  const provider = new JarvisOllamaPromptfooProvider({
    config: {
      model: 'qwen2.5-coder:3b',
      fetchImpl: async (_url, options) => {
        const payload = JSON.parse(options.body)
        round += 1
        if (round === 1) {
          return makeOllamaResponse({
            role: 'assistant',
            content: '',
            tool_calls: [{
              id: 'unknown-1',
              type: 'function',
              function: { name: 'delete_everything', arguments: {} },
            }],
          })
        }
        assert.match(payload.messages.at(-1).content, /não cadastrada|não autorizada/i)
        return makeOllamaResponse({ role: 'assistant', content: 'A ferramenta não está disponível.' })
      },
    },
  })

  const result = await provider.callApi('Calcule a média dos números 10, 20 e 30.')
  assert.equal(result.output, 'A ferramenta não está disponível.')
  assert.equal(round, 2)
})
