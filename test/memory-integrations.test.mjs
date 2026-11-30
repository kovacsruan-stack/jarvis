import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Mem0LocalProvider } from '../bridge/integrations/memory.mjs'

test('Mem0 searches only a loopback self-hosted server and applies workspace isolation', async () => {
  const calls = []
  const provider = new Mem0LocalProvider({
    baseUrl: 'http://127.0.0.1:8888',
    apiKey: 'mem0-local-test-key-123456',
    fetchImpl: async (url, options) => {
      calls.push({ url: String(url), options })
      return new Response(JSON.stringify({
        results: [
          { id: 'm1', memory: 'Memória local', score: 0.91 },
          { id: 'm2', memory: 'Outra memória', score: 0.81 },
        ],
      }), { status: 200 })
    },
  })

  const result = await provider.search({
    query: 'preferências',
    workspace: 'studio_rk',
    limit: 1,
  })

  assert.equal(result.length, 1)
  assert.equal(result[0].workspace, 'studio_rk')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.headers['X-API-Key'], 'mem0-local-test-key-123456')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    query: 'preferências',
    user_id: 'jarvis-studio_rk',
  })
})

test('Mem0 rejects cloud endpoints and unapproved workspaces', async () => {
  assert.throws(() => new Mem0LocalProvider({
    baseUrl: 'https://api.mem0.ai',
    apiKey: 'mem0-local-test-key-123456',
  }), /localhost/)
  const provider = new Mem0LocalProvider({
    baseUrl: 'http://localhost:8888',
    apiKey: 'mem0-local-test-key-123456',
  })
  await assert.rejects(provider.search({ query: 'teste', workspace: 'personal-other' }), /Workspace/)
})

test('Mem0 enforces query length, result limits and bounded response size', async () => {
  const provider = new Mem0LocalProvider({
    baseUrl: 'http://localhost:8888',
    apiKey: 'mem0-local-test-key-123456',
    fetchImpl: async () => new Response(JSON.stringify({ results: Array(5).fill({ memory: 'x' }) }), { status: 200 }),
    maxResponseBytes: 80,
  })
  await assert.rejects(provider.search({ query: 'x'.repeat(1001) }), /1000/)
  await assert.rejects(provider.search({ query: 'teste', limit: 100 }), /1 e 20/)
  await assert.rejects(provider.search({ query: 'teste' }), /excedeu o limite/)
})

test('Mem0 is read-only and never exposes add/update/delete methods', () => {
  const provider = new Mem0LocalProvider({
    baseUrl: 'http://localhost:8888',
    apiKey: 'mem0-local-test-key-123456',
  })
  for (const method of ['add', 'update', 'delete', 'reset']) {
    assert.equal(provider[method], undefined)
  }
})
