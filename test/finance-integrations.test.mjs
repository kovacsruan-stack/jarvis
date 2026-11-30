import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { ActualBudgetProvider, FireflyIIIProvider } from '../bridge/integrations/finance.mjs'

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
