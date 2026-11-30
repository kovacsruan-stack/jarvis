import { test } from 'node:test'
import assert from 'node:assert/strict'
import { OllamaProvider } from '../bridge/agent/providers/ollama_provider.mjs'

test('OllamaProvider usa contexto 4096 e mantém modelo carregado por cinco minutos', async () => {
  let captured
  let requestOptions
  const provider = new OllamaProvider({
    fetchImpl: async (_url, options) => {
      requestOptions = options
      captured = JSON.parse(options.body)
      return new Response(
        JSON.stringify({ message: { content: 'Resposta local.' }, done: true }) + '\n',
        { status: 200 },
      )
    },
  })

  const chunks = []
  for await (const chunk of provider.chatStream({
    messages: [{ role: 'user', content: 'Olá.' }],
    systemPrompt: 'Responda em português.',
    model: 'qwen3:1.7b',
  })) {
    chunks.push(chunk)
  }

  assert.equal(captured.options.num_ctx, 4096)
  assert.equal(captured.keep_alive, '5m')
  assert.equal(captured.think, false)
  assert.equal(captured.stream, true)
  assert.equal(requestOptions.redirect, 'error')
  assert.equal(chunks[0].content, 'Resposta local.')
})

test('OllamaProvider permite configuração de contexto e keep_alive via opções', async () => {
  const provider = new OllamaProvider({
    contextSize: 2048,
    keepAlive: '30s',
    fetchImpl: async () => new Response('', { status: 200 }),
  })

  assert.equal(provider.contextSize, 2048)
  assert.equal(provider.keepAlive, '30s')
  assert.equal(new OllamaProvider({ keepAlive: '3600s' }).keepAlive, '3600s')
  assert.equal(new OllamaProvider({ keepAlive: '60m' }).keepAlive, '60m')
})

test('OllamaProvider rejeita contexto inválido e duração sem limite', () => {
  for (const contextSize of [0, 1024, 8193, 4096.5, Number.NaN]) {
    assert.throws(() => new OllamaProvider({ contextSize }), /JARVIS_OLLAMA_NUM_CTX/)
  }

  for (const keepAlive of ['', '-1', '2h', '61m', '3601s', '30d', '0m', '5minutes']) {
    assert.throws(() => new OllamaProvider({ keepAlive }), /JARVIS_OLLAMA_KEEP_ALIVE/)
  }
})

test('OllamaProvider usa cliente HTTP injetado e status local para disponibilidade', async () => {
  const calls = []
  const provider = new OllamaProvider({
    baseUrl: 'http://127.0.0.1:11434',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options })
      return new Response('{"models":[]}', { status: 200 })
    },
  })

  assert.equal(await provider.isAvailable(), true)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].url, 'http://127.0.0.1:11434/api/tags')
  assert.equal(calls[0].options.redirect, 'error')
})


test('OllamaProvider rejects remote hosts, unsafe protocols, embedded credentials and URL parameters', () => {
  for (const baseUrl of [
    'http://192.168.1.20:11434',
    'https://ollama.example.com',
    'file:///tmp/ollama',
    'http://user:password@localhost:11434',
    'http://localhost:11434?token=secret',
    'http://localhost:11434/#fragment',
    'http://127.999.1.1:11434',
  ]) {
    assert.throws(
      () => new OllamaProvider({ baseUrl }),
      /OLLAMA_BASE_URL|endpoints locais/,
      baseUrl,
    )
  }
})

test('OllamaProvider accepts IPv4, localhost and IPv6 loopback only', () => {
  for (const baseUrl of [
    'http://127.0.0.1:11434/',
    'http://localhost:11434/',
    'http://[::1]:11434/',
  ]) {
    const provider = new OllamaProvider({ baseUrl })
    assert.equal(provider.baseUrl.endsWith('/'), false)
  }
})

test('OllamaProvider aceita limites dinâmicos por inferência sem alterar defaults globais', async () => {
  let captured
  const provider = new OllamaProvider({
    contextSize: 4096,
    keepAlive: '5m',
    fetchImpl: async (_url, options) => {
      captured = JSON.parse(options.body)
      return new Response(
        JSON.stringify({ message: { content: 'Resposta com contexto reduzido.' }, done: true }) + '\\n',
        { status: 200 },
      )
    },
  })

  for await (const _chunk of provider.chatStream({
    messages: [{ role: 'user', content: 'Teste de pressão de memória.' }],
    model: 'qwen3:1.7b',
    contextSize: 2048,
    keepAlive: '2m',
  })) {}

  assert.equal(captured.options.num_ctx, 2048)
  assert.equal(captured.keep_alive, '2m')
  assert.equal(provider.contextSize, 4096)
  assert.equal(provider.keepAlive, '5m')
  await assert.rejects(
    async () => {
      for await (const _chunk of provider.chatStream({
        messages: [{ role: 'user', content: 'Contexto inválido.' }],
        contextSize: 1024,
      })) {}
    },
    /JARVIS_OLLAMA_NUM_CTX/,
  )
})

test('OllamaProvider permite execução CPU-only e valida limites de threads', async () => {
  let captured
  const provider = new OllamaProvider({
    fetchImpl: async (_url, options) => {
      captured = JSON.parse(options.body)
      return new Response(
        JSON.stringify({ message: { content: 'Resposta em CPU.' }, done: true }) + '\n',
        { status: 200 },
      )
    },
  })

  for await (const _chunk of provider.chatStream({
    messages: [{ role: 'user', content: 'Teste CPU-only.' }],
    model: 'qwen3:1.7b',
    numGpu: 0,
    numThread: 4,
    contextSize: 2048,
    keepAlive: '1m',
  })) {}

  assert.equal(captured.options.num_gpu, 0)
  assert.equal(captured.options.num_thread, 4)
  assert.equal(captured.options.num_ctx, 2048)

  await assert.rejects(async () => {
    for await (const _chunk of provider.chatStream({
      messages: [{ role: 'user', content: 'Limite inválido.' }],
      numGpu: -1,
    })) {}
  }, /numGpu/)

  await assert.rejects(async () => {
    for await (const _chunk of provider.chatStream({
      messages: [{ role: 'user', content: 'Threads inválidas.' }],
      numThread: 129,
    })) {}
  }, /numThread/)
})
