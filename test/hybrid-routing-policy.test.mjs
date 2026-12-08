import test from 'node:test'
import assert from 'node:assert/strict'
import { ProviderRouter } from '../bridge/agent/provider_router.mjs'

test('política padrão mantém somente Ollama e não habilita fallback externo automático', () => {
  const router = new ProviderRouter()
  assert.deepEqual(router.fallbackOrder, ['ollama'])
})

test('ordem customizada não concede autorização para provedores externos', async () => {
  const router = new ProviderRouter({ fallbackOrder: ['gemini', 'ollama'] })
  assert.deepEqual(router.fallbackOrder, ['gemini', 'ollama'])
  const calls = []
  router.providers.set('gemini', { name: 'gemini', defaultModel: 'gemini-3.1-flash-lite', isAvailable: () => true, async *chatStream() { calls.push('gemini'); yield { type: 'text_delta', content: 'remote' } } })
  router.providers.set('ollama', { name: 'ollama', defaultModel: 'qwen3:1.7b', isAvailable: () => true, async *chatStream() { calls.push('ollama'); yield { type: 'text_delta', content: 'local' } } })
  const chunks = []
  for await (const chunk of router.chatStream({ messages: [{ role: 'user', content: 'test' }] })) chunks.push(chunk)
  assert.deepEqual(calls, ['ollama'])
  assert.equal(chunks[0].provider, 'ollama')
})
