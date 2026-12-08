import test from 'node:test'
import assert from 'node:assert/strict'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'
import { selectModelForSpecialist } from '../bridge/agent/task_router.mjs'
import { MultiAgentCollaborator } from '../bridge/agent/cognitive/multi_agent_collaborator.mjs'

test('specialists use approved local provider/model lanes by default', () => {
  assert.deepEqual(selectModelForSpecialist('Jarvis Developer'), { provider: 'ollama', model: 'qwen2.5-coder:3b' })
  assert.deepEqual(selectModelForSpecialist('Jarvis Analyst'), { provider: 'ollama', model: 'qwen3:1.7b' })
  assert.deepEqual(selectModelForSpecialist('Jarvis Planner'), { provider: 'ollama', model: 'qwen3:1.7b' })
  assert.deepEqual(selectModelForSpecialist('Jarvis General'), { provider: 'ollama', model: 'qwen3:1.7b' })
  assert.deepEqual(selectModelForSpecialist('Jarvis Gemma'), { provider: 'ollama', model: 'gemma4:e2b' })
  assert.deepEqual(selectModelForSpecialist('Jarvis Memory'), { provider: 'ollama', model: 'qwen3:1.7b' })
})

test('sensitive specialists can be forced to local inference', () => {
  assert.deepEqual(selectModelForSpecialist('Jarvis Planner', { forceLocal: true }), { provider: 'ollama', model: 'qwen3:1.7b' })
})

test('collaboration result preserves provider and model provenance', async () => {
  const coordinator = { getAgent: (name) => ({ name, roleDescription: 'Independent reviewer' }) }
  const collaborator = new MultiAgentCollaborator(coordinator, { maxSpecialists: 2 })
  const result = await collaborator.collaborate('Review this implementation plan', ['Jarvis Analyst'], async () => ({ text: 'The plan is consistent.', provider: 'groq', model: 'qwen/qwen3.8-27b' }))
  assert.equal(result.contributionsCount, 1)
  assert.equal(result.contributions[0].provider, 'groq')
  assert.equal(result.contributions[0].model, 'qwen/qwen3.8-27b')
})

test('ordinary substantive requests receive an independent model review', async () => {
  const calls = []
  const events = []
  const runner = new AgentRunner({
    router: { async *chatStream(params) { calls.push(params); yield { type: 'text_delta', content: 'Resposta revisada.' } } },
    toolRegistry: { getDefinitions: () => [], executeTool: async () => ({ isError: true, content: 'not expected' }) },
    coordinator: { coordinateTurn: () => ({ agentName: 'Jarvis General', preferredModel: 'qwen3:1.7b', filteredTools: [] }), getAgent: (name) => ({ name, roleDescription: 'Independent reviewer' }) },
  })
  await runner.runTurn({ messages: [{ role: 'user', content: 'Explique o que é uma API REST.' }], send: (event) => events.push(event) })
  assert.equal(calls.length, 2)
  assert.equal(calls[0].preferredProvider, 'ollama')
  assert.equal(calls[0].model, 'qwen3:1.7b')
  assert.equal(calls[1].preferredProvider, 'ollama')
  const collaboration = events.find((event) => event.type === 'cognitive_collaboration')
  assert.equal(collaboration.contributionsCount, 1)
  assert.equal(collaboration.providersUsed[0].provider, 'ollama')
})

test('sensitive requests never fall back to remote providers when local inference is unavailable', async () => {
  let remoteCalls = 0
  const events = []
  const runner = new AgentRunner({
    router: { async *chatStream() { remoteCalls += 1; yield { type: 'text_delta', content: 'should not run' } } },
    toolRegistry: { getDefinitions: () => [], executeTool: async () => ({ isError: true, content: 'not expected' }) },
    coordinator: { coordinateTurn: () => ({ agentName: 'Jarvis General', preferredModel: 'qwen3:1.7b', filteredTools: [] }) },
    modelLifecycleManager: { prepareForModel: async () => ({ ready: false, pressure: 'HIGH' }) },
  })
  const answer = await runner.runTurn({ messages: [{ role: 'user', content: 'Explique como proteger meus dados pessoais e minha senha.' }], preferredProvider: 'gemini', send: (event) => events.push(event) })
  assert.match(answer, /nenhum conteúdo foi enviado a provedores externos/i)
  assert.equal(remoteCalls, 0)
  assert.equal(events.find((event) => event.type === 'done').provider, 'local-policy')
})
