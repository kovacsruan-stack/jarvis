import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ActualBudgetProvider, FireflyIIIProvider } from '../bridge/integrations/finance.mjs'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
const waitFor = async (predicate, attempts = 30) => {
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    if (predicate()) return
    await delay(10)
  }
  throw new Error('Condição assíncrona não foi alcançada no teste.')
}

test('Firefly III adapter makes bounded GET-only account requests', async () => {
  const calls = []
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://127.0.0.1:8080',
    token: 'test-token-with-more-than-16-chars',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options })
      return new Response(JSON.stringify({
        data: [{
          id: '12',
          attributes: {
            name: 'Conta principal',
            type: 'asset',
            currency_code: 'BRL',
            current_balance: '1200.00',
          },
        }],
      }), { status: 200 })
    },
  })

  const accounts = await provider.getAccounts({ limit: 10 })
  assert.equal(accounts[0].name, 'Conta principal')
  assert.equal(accounts[0].balance, '1200.00')
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(calls[0].options.headers.Authorization, 'Bearer test-token-with-more-than-16-chars')
  assert.match(calls[0].url, /limit=10/)
})

test('Firefly III refuses non-loopback hosts and redirects', async () => {
  assert.throws(() => new FireflyIIIProvider({
    baseUrl: 'https://finance.example.com',
    token: 'test-token-with-more-than-16-chars',
  }), /localhost/)
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'test-token-with-more-than-16-chars',
    fetchImpl: async () => new Response('redirect', { status: 302 }),
  })
  await assert.rejects(provider.getAccounts(), /HTTP 302/)
})

test('Firefly III rejects oversized date ranges and invalid limits', async () => {
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'test-token-with-more-than-16-chars',
    fetchImpl: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
  })
  await assert.rejects(
    provider.getTransactions({ startDate: '2026-01-01', endDate: '2026-04-15' }),
    /90 dias/,
  )
  await assert.rejects(provider.getAccounts({ limit: 1000 }), /entre 1 e 100/)
})

test('Actual Budget uses the official Node API and exposes read-only methods', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-actual-'))
  const calls = []
  const api = {
    async init(options) { calls.push(['init', options]) },
    async downloadBudget(syncId) { calls.push(['downloadBudget', syncId]) },
    async getAccounts() {
      calls.push(['getAccounts'])
      return [{ id: 'a1', name: 'Conta', type: 'checking', balance: 5000 }]
    },
    async getTransactions(accountId, start, end) {
      calls.push(['getTransactions', accountId, start, end])
      return [{ id: 't1', date: start, amount: -100, payee: 'Mercado' }]
    },
    async shutdown() { calls.push(['shutdown']) },
  }

  const provider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(directory, 'cache'),
    dataRoot: directory,
    apiLoader: async () => api,
  })

  try {
    const accounts = await provider.getAccounts()
    assert.equal(accounts[0].name, 'Conta')
    const transactions = await provider.getTransactions({
      accountId: 'a1',
      startDate: '2026-10-01',
      endDate: '2026-10-31',
    })
    assert.equal(transactions[0].payee, 'Mercado')
    assert.equal(calls[0][0], 'init')
    assert.equal(calls[1][0], 'downloadBudget')
    assert.equal(calls.filter(([name]) => name === 'init').length, 1)
    assert.equal(calls.filter(([name]) => name === 'downloadBudget').length, 1)
  } finally {
    await provider.close()
    await rm(directory, { recursive: true, force: true })
  }

  assert.equal(calls.at(-1)[0], 'shutdown')
})

test('Actual Budget rejects external endpoints and data paths outside its dedicated root', () => {
  assert.throws(() => new ActualBudgetProvider({
    serverUrl: 'https://example.com',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
  }), /localhost/)
  assert.throws(() => new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: resolve(tmpdir(), 'not-under-root'),
  }), /subdiretório/)
})

for (const status of [401, 403, 404, 500]) {
  test(`Firefly III trata HTTP ${status} sem revelar token`, async () => {
    const token = 'finance-test-token-secret-123456'
    const provider = new FireflyIIIProvider({
      baseUrl: 'http://localhost:8080',
      token,
      fetchImpl: async () => new Response('erro', { status }),
    })
    await assert.rejects(provider.getAccounts(), (error) => {
      assert.match(error.message, new RegExp(`HTTP ${status}`))
      assert.equal(error.message.includes(token), false)
      return true
    })
  })
}

test('Firefly III trata servidor desligado sem transformar a falha em sucesso vazio', async () => {
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
    fetchImpl: async () => { throw new TypeError('fetch failed') },
  })
  await assert.rejects(provider.getAccounts(), /fetch failed/)
})

test('Firefly III aborta consulta que excede o timeout configurado', async () => {
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
    timeoutMs: 500,
    fetchImpl: async (_url, { signal }) => new Promise((_resolve, reject) => {
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }),
  })
  await assert.rejects(provider.getAccounts(), /Tempo limite/)
})

test('Firefly III rejeita JSON inválido e corpos acima do limite em streaming', async () => {
  const invalidJson = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
    fetchImpl: async () => new Response('{not-json', { status: 200 }),
  })
  await assert.rejects(invalidJson.getAccounts(), /JSON inválido/)

  const oversized = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
    maxResponseBytes: 32,
    fetchImpl: async () => new Response(JSON.stringify({ data: Array(100).fill({ id: 'x' }) }), { status: 200 }),
  })
  await assert.rejects(oversized.getAccounts(), /excedeu o limite/)
})

test('Firefly III rejeita datas inválidas, datas invertidas e credencial ausente', async () => {
  assert.throws(() => new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: '',
  }), /Token/)
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
    fetchImpl: async () => new Response(JSON.stringify({ data: [] }), { status: 200 }),
  })
  await assert.rejects(provider.getTransactions({
    startDate: '2026-02-30',
    endDate: '2026-03-01',
  }), /não é uma data válida/)
  await assert.rejects(provider.getTransactions({
    startDate: '2026-03-01',
    endDate: '2026-02-01',
  }), /não pode anteceder/)
})

test('Firefly III expõe somente operações financeiras de leitura', () => {
  const provider = new FireflyIIIProvider({
    baseUrl: 'http://localhost:8080',
    token: 'finance-test-token-secret-123456',
  })
  for (const method of ['createTransaction', 'updateTransaction', 'deleteTransaction', 'transfer']) {
    assert.equal(provider[method], undefined)
  }
})

test('Actual Budget inicializa uma única sessão para duas consultas concorrentes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-actual-parallel-'))
  const calls = []
  let releaseDownload
  const downloadGate = new Promise((resolve) => { releaseDownload = resolve })
  const api = {
    async init() { calls.push('init') },
    async downloadBudget() { calls.push('download'); await downloadGate },
    async getAccounts() { calls.push('accounts'); return [] },
    async getTransactions() { calls.push('transactions'); return [] },
    async shutdown() { calls.push('shutdown') },
  }
  const provider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(directory, 'cache'),
    dataRoot: directory,
    apiLoader: async () => api,
  })

  try {
    const accounts = provider.getAccounts()
    const transactions = provider.getTransactions({
      accountId: 'a1',
      startDate: '2026-10-01',
      endDate: '2026-10-02',
    })
    await waitFor(() => calls.includes('download'))
    assert.equal(calls.filter((name) => name === 'init').length, 1)
    assert.equal(calls.filter((name) => name === 'download').length, 1)
    releaseDownload()
    await Promise.all([accounts, transactions])
    assert.equal(calls.filter((name) => name === 'accounts').length, 1)
    assert.equal(calls.filter((name) => name === 'transactions').length, 1)
  } finally {
    releaseDownload()
    await provider.close()
    await rm(directory, { recursive: true, force: true })
  }
})

test('Actual Budget fecha a sessão se close ocorrer durante download inicial', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-actual-close-race-'))
  const calls = []
  let releaseDownload
  const gate = new Promise((resolve) => { releaseDownload = resolve })
  const api = {
    async init() { calls.push('init') },
    async downloadBudget() { calls.push('download'); await gate },
    async getAccounts() { calls.push('accounts'); return [] },
    async shutdown() { calls.push('shutdown') },
  }
  const provider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(directory, 'cache'),
    dataRoot: directory,
    apiLoader: async () => api,
  })

  try {
    const accountRequest = provider.getAccounts()
    await delay(0)
    const closing = provider.close()
    releaseDownload()
    await Promise.allSettled([accountRequest, closing])
    assert.equal(calls.filter((name) => name === 'shutdown').length, 1)
    await assert.rejects(provider.getAccounts(), /encerrando ou encerrada/)
    await provider.close()
    assert.equal(calls.filter((name) => name === 'shutdown').length, 1)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

test('Actual Budget converte credencial inválida e resposta malformada em falhas explícitas', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-actual-invalid-'))
  const invalidCredentialsApi = {
    async init() { throw new Error('password rejected') },
    async shutdown() {},
    async downloadBudget() {},
    async getAccounts() { return [] },
  }
  const provider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'invalid-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(directory, 'cache'),
    dataRoot: directory,
    apiLoader: async () => invalidCredentialsApi,
  })
  try {
    await assert.rejects(provider.getAccounts(), /Não foi possível inicializar/)
    assert.equal(provider.initialized, false)
  } finally {
    await provider.close()
    await rm(directory, { recursive: true, force: true })
  }

  const malformedDirectory = await mkdtemp(join(tmpdir(), 'jarvis-actual-malformed-'))
  const malformedProvider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(malformedDirectory, 'cache'),
    dataRoot: malformedDirectory,
    apiLoader: async () => ({
      async init() {},
      async downloadBudget() {},
      async shutdown() {},
      async getAccounts() { return { unexpected: true } },
    }),
  })
  try {
    await assert.rejects(malformedProvider.getAccounts(), /lista de contas inválida/)
  } finally {
    await malformedProvider.close()
    await rm(malformedDirectory, { recursive: true, force: true })
  }
})

test('Actual Budget expõe somente métodos de consulta', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'jarvis-actual-readonly-'))
  const provider = new ActualBudgetProvider({
    serverUrl: 'http://localhost:5006',
    password: 'local-test-password',
    syncId: '123e4567-e89b-42d3-a456-426614174000',
    dataDir: join(directory, 'cache'),
    dataRoot: directory,
    apiLoader: async () => ({
      async init() {},
      async downloadBudget() {},
      async getAccounts() { return [] },
      async shutdown() {},
    }),
  })
  try {
    for (const method of ['createTransaction', 'updateTransaction', 'deleteTransaction', 'transfer']) {
      assert.equal(provider[method], undefined)
    }
  } finally {
    await provider.close()
    await rm(directory, { recursive: true, force: true })
  }
})
