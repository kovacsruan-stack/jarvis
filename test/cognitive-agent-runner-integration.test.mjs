import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'
import { TaskQueue } from '../bridge/agent/hardware_optimizer.mjs'

test('AgentRunner integra a camada cognitiva e impede execução de ferramentas fora do escopo do agente', async () => {
  const allowedDefinition = { name: 'safe_read_tool', description: 'Leitura segura', inputSchema: {} }
  const hiddenDefinition = { name: 'sensitive_write_tool', description: 'Escrita sensível', inputSchema: {} }
  let round = 0
  let observedTools
  let observedContextSize
  let observedKeepAlive
  let preparedModel = null
  let markedActiveModel = null
  let executedTools = 0

  const router = {
    async *chatStream({ tools, contextSize, keepAlive }) {
      observedTools = tools
      observedContextSize = contextSize
      observedKeepAlive = keepAlive
      round += 1
      if (round === 1) {
        yield {
          type: 'tool_call',
          id: 'hidden-tool-call',
          name: 'sensitive_write_tool',
          arguments: {},
        }
        return
      }
      yield { type: 'text_delta', content: 'A análise foi concluída sem executar a ferramenta restrita.', provider: 'ollama', model: 'qwen3:1.7b' }
    },
  }

  const toolRegistry = {
    getDefinitions: () => [allowedDefinition, hiddenDefinition],
    executeTool: async () => {
      executedTools += 1
      return { isError: false, content: 'unexpected execution' }
    },
  }

  const coordinator = {
    coordinateTurn: () => ({
      agentName: 'Jarvis Analyst',
      preferredModel: 'qwen3:1.7b',
      filteredTools: [allowedDefinition],
    }),
  }

  const modelLifecycleManager = {
    activeInferenceLock: false,
    prepareForModel: async (model) => {
      preparedModel = model
      return { ready: true, contextSize: 2048, keepAlive: '2m' }
    },
    markModelActive: (model) => { markedActiveModel = model; },
  }
  const runner = new AgentRunner({ router, toolRegistry, coordinator, modelLifecycleManager })
  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Analise este código e explique a arquitetura.' }],
    send: (event) => events.push(event),
  })

  assert.equal(answer, 'A análise foi concluída sem executar a ferramenta restrita.')
  assert.deepEqual(observedTools, [allowedDefinition])
  assert.equal(executedTools, 0)
  assert.equal(events.some((event) => event.type === 'tool_done' && event.isError), true)
  assert.equal(preparedModel, 'qwen3:1.7b')
  assert.equal(markedActiveModel, 'qwen3:1.7b')
  assert.equal(observedContextSize, 2048)
  assert.equal(observedKeepAlive, '2m')
  assert.equal(modelLifecycleManager.activeInferenceLock, false)

  const completion = events.find((event) => event.type === 'done')
  assert.equal(completion.cognitive.intent.length > 0, true)
  assert.equal(typeof completion.cognitive.confidence.score, 'number')
  assert.equal(completion.cognitive.reflection.passed, true)
})

test('AgentRunner serializa inferências para proteger a VRAM e limita a fila', async () => {
  let activeStreams = 0
  let maxActiveStreams = 0
  const router = {
    async *chatStream() {
      activeStreams += 1
      maxActiveStreams = Math.max(maxActiveStreams, activeStreams)
      await new Promise((resolve) => setTimeout(resolve, 15))
      yield { type: 'text_delta', content: 'Resposta local de teste.' }
      activeStreams -= 1
    },
  }
  const toolRegistry = {
    getDefinitions: () => [],
    executeTool: async () => ({ isError: true, content: 'not expected' }),
  }
  const coordinator = {
    coordinateTurn: () => ({
      agentName: 'Jarvis General',
      preferredModel: 'qwen3:1.7b',
      filteredTools: [],
    }),
  }
  const taskQueue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 2 })
  const runner = new AgentRunner({ router, toolRegistry, coordinator, taskQueue })

  const [first, second] = await Promise.all([
    runner.runTurn({ messages: [{ role: 'user', content: 'Explique o primeiro conceito.' }], send: () => {} }),
    runner.runTurn({ messages: [{ role: 'user', content: 'Explique o segundo conceito.' }], send: () => {} }),
  ])

  assert.equal(first, 'Resposta local de teste.')
  assert.equal(second, 'Resposta local de teste.')
  assert.equal(maxActiveStreams, 1)
  assert.equal(taskQueue.getStats().totalProcessed, 2)
})

test('AgentRunner resume o histórico longo e preserva as mensagens mais recentes', async () => {
  let receivedMessages = []
  const router = {
    async *chatStream({ messages }) {
      receivedMessages = messages
      yield {
        type: 'text_delta',
        content: 'O projeto Atlas utiliza TypeScript e SQLite.',
        provider: 'ollama',
        model: 'qwen3:1.7b',
      }
    },
  }
  const toolRegistry = {
    getDefinitions: () => [],
    executeTool: async () => ({ isError: true, content: 'not expected' }),
  }
  const coordinator = {
    coordinateTurn: () => ({
      agentName: 'Jarvis General',
      preferredModel: 'qwen3:1.7b',
      filteredTools: [],
    }),
  }
  const messages = [
    { role: 'user', content: 'Meu projeto se chama Atlas.' },
    { role: 'assistant', content: 'Entendido, projeto Atlas.' },
    { role: 'user', content: 'O objetivo é organizar clientes.' },
    { role: 'assistant', content: 'Podemos mapear os fluxos.' },
    { role: 'user', content: 'A aplicação será feita em TypeScript.' },
    { role: 'assistant', content: 'TypeScript será a linguagem principal.' },
    { role: 'user', content: 'A persistência será SQLite.' },
    { role: 'assistant', content: 'SQLite será o banco local.' },
    { role: 'user', content: 'Qual é o objetivo e a tecnologia do projeto?' },
  ]
  const runner = new AgentRunner({ router, toolRegistry, coordinator })
  const events = []

  await runner.runTurn({ messages, send: (event) => events.push(event) })

  assert.equal(receivedMessages.length, 7)
  assert.equal(receivedMessages[0].role, 'assistant')
  assert.match(receivedMessages[0].content, /Resumo histórico informativo/)
  assert.equal(receivedMessages.at(-1).content, 'Qual é o objetivo e a tecnologia do projeto?')
  const completion = events.find((event) => event.type === 'done')
  assert.equal(completion.cognitive.contextCompression.wasCompressed, true)
  assert.equal(completion.cognitive.contextCompression.summarizedTurnsCount, 3)
})

test('AgentRunner usa fallback gratuito e exclui Ollama quando a VRAM não pode ser liberada', async () => {
  let providerRequest = null
  const runner = new AgentRunner({
    router: {
      async *chatStream(params) {
        providerRequest = {
          preferredProvider: params.preferredProvider,
          model: params.model,
          excludeProviders: params.excludeProviders,
        }
        yield {
          type: 'text_delta',
          content: 'Resposta segura pelo provedor gratuito alternativo.',
          provider: 'openrouter',
          model: 'openrouter/free',
        }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator: {
      coordinateTurn: () => ({
        agentName: 'Jarvis General',
        preferredModel: 'qwen3:1.7b',
        filteredTools: [],
      }),
    },
    modelLifecycleManager: {
      prepareForModel: async () => ({ ready: false, reason: 'unmanaged_model_vram_pressure' }),
    },
  })

  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Explique um conceito de forma simples.' }],
    send: () => {},
  })

  assert.equal(answer, 'Resposta segura pelo provedor gratuito alternativo.')
  assert.equal(providerRequest.preferredProvider, 'openrouter')
  assert.equal(providerRequest.model, 'openrouter/free')
  assert.deepEqual(providerRequest.excludeProviders, ['ollama'])
})

test('AgentRunner executa colaboração multiagente sequencial em tarefas complexas sem expor ferramentas', async () => {
  const calls = []
  const router = {
    async *chatStream(params) {
      calls.push(params)
      if (params.messages[0]?.content?.startsWith('[Papel:')) {
        yield { type: 'text_delta', content: 'Análise especializada concluída com recomendações verificáveis.' }
        return
      }
      yield { type: 'text_delta', content: 'Plano consolidado após revisão dos especialistas.' }
    },
  }
  const coordinator = {
    coordinateTurn: () => ({
      agentName: 'Jarvis System',
      preferredModel: 'qwen3:1.7b',
      filteredTools: [],
    }),
    getAgent: (name) => ({
      name,
      roleDescription: name + ' especialista',
      preferredModel: 'qwen3:1.7b',
    }),
  }
  const runner = new AgentRunner({
    router,
    toolRegistry: {
      getDefinitions: () => [{ name: 'sensitive_write_tool' }],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator,
  })
  const prompt = 'Planeje em etapas a evolução do projeto de software com análise de código, CPU, GPU, RAM e armazenamento. Avalie arquitetura, segurança, gargalos, riscos, testes, documentação, compatibilidade, desempenho e estratégias de recuperação antes de propor a implementação final.'
  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: prompt }],
    send: (event) => events.push(event),
  })

  assert.equal(answer, 'Plano consolidado após revisão dos especialistas.')
  assert.equal(calls.length, 3)
  assert.equal(calls[0].tools, undefined)
  assert.equal(calls[1].tools, undefined)
  assert.match(calls[0].messages[0].content, /Jarvis Developer|Jarvis Planner/)
  assert.equal(calls[2].messages.some((message) => message.content.includes('ANÁLISES AUXILIARES DE ESPECIALISTAS')), true)
  assert.equal(events.some((event) => event.type === 'cognitive_collaboration' && event.contributionsCount === 2), true)
  const completion = events.find((event) => event.type === 'done')
  assert.equal(completion.cognitive.collaboration.executed, true)
  assert.equal(completion.cognitive.collaboration.contributionsCount, 2)
  assert.equal(completion.cognitive.specialistsPlanned.length >= 2, true)
})

test('AgentRunner redige credenciais também em conversas curtas antes de enviar ao provedor', async () => {
  let receivedMessages = []
  const runner = new AgentRunner({
    router: {
      async *chatStream({ messages }) {
        receivedMessages = messages
        yield { type: 'text_delta', content: 'Não preciso do segredo para responder.' }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator: {
      coordinateTurn: () => ({
        agentName: 'Jarvis General',
        preferredModel: 'qwen3:1.7b',
        filteredTools: [],
      }),
    },
  })
  const events = []
  await runner.runTurn({
    messages: [{ role: 'user', content: 'Meu api_key=sk_live_1234567890abcdef é este; explique como proteger a chave.' }],
    send: (event) => events.push(event),
  })

  assert.equal(receivedMessages.length, 1)
  assert.doesNotMatch(receivedMessages[0].content, /sk_live_1234567890abcdef/)
  assert.match(receivedMessages[0].content, /SEGREDO REDIGIDO/)
  const completion = events.find((event) => event.type === 'done')
  assert.equal(completion.cognitive.contextCompression.redactedSecrets, true)
})

test('AgentRunner encaminha inferência CPU-only quando a política de RAM permite', async () => {
  let providerParams
  const runner = new AgentRunner({
    router: {
      async *chatStream(params) {
        providerParams = params
        yield { type: 'text_delta', content: 'Resposta local em CPU.' }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator: {
      coordinateTurn: () => ({
        agentName: 'Jarvis General',
        preferredModel: 'qwen3:1.7b',
        filteredTools: [],
      }),
    },
    modelLifecycleManager: {
      prepareForModel: async () => ({
        ready: true,
        cpuOnly: true,
        numGpu: 0,
        numThread: 4,
        contextSize: 2048,
        keepAlive: '1m',
        hardwareProfile: { gpu_model: 'GTX 1650', gpu_vram_mb: 4096 },
      }),
      markModelActive: () => true,
    },
  })

  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Explique uma API em uma frase.' }],
    preferredProvider: 'ollama',
    send: () => {},
  })

  assert.equal(answer, 'Resposta local em CPU.')
  assert.equal(providerParams.preferredProvider, 'ollama')
  assert.equal(providerParams.numGpu, 0)
  assert.equal(providerParams.numThread, 4)
  assert.equal(providerParams.contextSize, 2048)
  assert.equal(providerParams.keepAlive, '1m')
})

test('AgentRunner adapts complex reasoning to critical hardware pressure without spawning specialists', async () => {
  const calls = []
  const events = []
  const runner = new AgentRunner({
    router: {
      async *chatStream(params) {
        calls.push(params)
        yield {
          type: 'text_delta',
          content: 'Plano sequencial otimizado para preservar os recursos locais.',
          provider: 'ollama',
          model: 'qwen3:1.7b',
        }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator: {
      coordinateTurn: () => ({
        agentName: 'Jarvis System',
        preferredModel: 'qwen3:1.7b',
        filteredTools: [],
      }),
      getAgent: (name) => ({
        name,
        roleDescription: name + ' especialista',
        preferredModel: 'qwen3:1.7b',
      }),
    },
    modelLifecycleManager: {
      prepareForModel: async () => ({
        ready: true,
        pressure: 'CRITICAL',
        contextSize: 2048,
        keepAlive: '1m',
      }),
      markModelActive: () => true,
    },
  })

  const prompt = 'Planeje em etapas a evolução do sistema com análise de código, hardware, memória, armazenamento, segurança, arquitetura, automação, desempenho, testes e recuperação. Faça um plano completo e detalhado.'
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: prompt }],
    preferredProvider: 'ollama',
    send: (event) => events.push(event),
  })

  assert.equal(answer, 'Plano sequencial otimizado para preservar os recursos locais.')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].contextSize, 2048)
  const completion = events.find((event) => event.type === 'done')
  assert.equal(completion.cognitive.hardwarePressure, 'CRITICAL')
  assert.equal(completion.cognitive.strategy, 'sequential_react')
  assert.equal(completion.cognitive.collaboration.executed, false)
})


test('AgentRunner não marca como gerenciado um modelo Ollama que já estava carregado por outro aplicativo', async () => {
  let markCalls = 0
  const runner = new AgentRunner({
    router: {
      async *chatStream() {
        yield {
          type: 'text_delta',
          content: 'Modelo compartilhado pronto.',
          provider: 'ollama',
          model: 'qwen3:1.7b',
        }
      },
    },
    toolRegistry: {
      getDefinitions: () => [],
      executeTool: async () => ({ isError: true, content: 'not expected' }),
    },
    coordinator: {
      coordinateTurn: () => ({
        agentName: 'Jarvis General',
        preferredModel: 'qwen3:1.7b',
        filteredTools: [],
      }),
    },
    modelLifecycleManager: {
      prepareForModel: async () => ({
        ready: true,
        alreadyRunning: true,
        managed: false,
        contextSize: 2048,
        keepAlive: '1m',
        hardwareProfile: { gpu_model: 'GTX 1650', gpu_vram_mb: 4096 },
      }),
      markModelActive: () => { markCalls += 1 },
    },
  })

  await runner.runTurn({
    messages: [{ role: 'user', content: 'Explique um conceito rapidamente.' }],
    preferredProvider: 'ollama',
    send: () => {},
  })
  assert.equal(markCalls, 0)
})
