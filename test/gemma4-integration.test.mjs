import assert from 'node:assert/strict'
import test from 'node:test'

import {
  assertFreeOnly,
  isModelAuthorized,
} from '../bridge/agent/model_registry.mjs'
import { OllamaProvider } from '../bridge/agent/providers/ollama_provider.mjs'
import {
  AGENT_SPECIFICATIONS,
  JarvisAgentCoordinator,
  routeToSpecializedAgent,
  SPECIALIZED_AGENT_TYPES,
} from '../bridge/agent/specialized_agents.mjs'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'
import {
  HARDWARE_PROFILE,
  ModelLifecycleManager,
} from '../bridge/agent/hardware_optimizer.mjs'

test('Gemma 4 E2B is explicitly allowlisted as a local free model', () => {
  assert.equal(isModelAuthorized('ollama', 'gemma4:e2b'), true)
  assert.doesNotThrow(() => assertFreeOnly('ollama', 'gemma4:e2b'))
  assert.equal(isModelAuthorized('ollama', 'gemma4:31b'), false)
  assert.equal(isModelAuthorized('ollama', 'gemma4:cloud'), false)
})

test('Jarvis routes explicit Gemma requests to the dedicated Gemma specialist', () => {
  assert.equal(
    routeToSpecializedAgent('Use o Gemma 4 para analisar este texto'),
    SPECIALIZED_AGENT_TYPES.GEMMA,
  )
  assert.equal(
    routeToSpecializedAgent('Quero testar o Gemma'),
    SPECIALIZED_AGENT_TYPES.GEMMA,
  )
  assert.equal(
    AGENT_SPECIFICATIONS[SPECIALIZED_AGENT_TYPES.GEMMA].preferredModel,
    'gemma4:e2b',
  )
})

test('Hardware profile recognizes Gemma without making it the default model', () => {
  assert.ok(HARDWARE_PROFILE.supportedLocalModels.includes('gemma4:e2b'))
  assert.equal(
    AGENT_SPECIFICATIONS[SPECIALIZED_AGENT_TYPES.GENERAL].preferredModel,
    'qwen3:1.7b',
  )
})

function makeGemmaSnapshot(freeRamGiB) {
  return {
    pressure: 'NORMAL',
    recommendedContextSize: 4096,
    recommendedKeepAlive: '10m',
    resourceWarnings: [],
    cpu: { usagePercent: 20, logicalCores: 8 },
    ram: { totalBytes: 16 * 1024 ** 3, freeBytes: freeRamGiB * 1024 ** 3 },
    gpu: {
      available: true,
      vramTotalMiB: 4096,
      vramUsedMiB: 1596,
      vramFreeMiB: 2500,
      vramUsedPercent: 39,
    },
    ollama: {
      status: 'online',
      runningModels: [],
      installedModels: [{ name: 'gemma4:e2b', sizeBytes: 4.27 * 1024 ** 3 }],
    },
  }
}

test('Gemma uses guarded mixed CPU/GPU offload when enough physical RAM is free', async () => {
  const manager = new ModelLifecycleManager({
    resourceManager: { getSnapshot: async () => makeGemmaSnapshot(6) },
    fetchImpl: async () => new Response('{}', { status: 200 }),
  })

  const plan = await manager.prepareForModel('gemma4:e2b')
  assert.equal(plan.ready, true)
  assert.equal(plan.cpuGpuSplit, true)
  assert.ok(plan.numGpu >= 12 && plan.numGpu <= 16)
  assert.equal(plan.contextSize, 2048)
  assert.equal(plan.keepAlive, '1m')
  assert.equal(plan.numThread, 4)
})

test('Gemma remains blocked when physical RAM margin is insufficient', async () => {
  const manager = new ModelLifecycleManager({
    resourceManager: { getSnapshot: async () => makeGemmaSnapshot(3.2) },
    fetchImpl: async () => new Response('{}', { status: 200 }),
  })

  const plan = await manager.prepareForModel('gemma4:e2b')
  assert.equal(plan.ready, false)
})

test('OllamaProvider disables hidden thinking mode for Gemma so final text is emitted', async () => {
  let requestPayload
  const provider = new OllamaProvider({
    fetchImpl: async (_url, options) => {
      requestPayload = JSON.parse(options.body)
      return new Response('{"message":{"content":"Gemma está pronta."},"done":true}\n', {
        status: 200,
        headers: { 'content-type': 'application/x-ndjson' },
      })
    },
  })

  const chunks = []
  for await (const chunk of provider.chatStream({
    messages: [{ role: 'user', content: 'Responda em português.' }],
    model: 'gemma4:e2b',
    contextSize: 2048,
    keepAlive: '0',
    numGpu: 16,
    numThread: 4,
  })) chunks.push(chunk)

  assert.equal(requestPayload.think, false)
  assert.equal(requestPayload.options.num_ctx, 2048)
  assert.equal(requestPayload.options.num_gpu, 16)
  assert.equal(chunks.map((chunk) => chunk.content).join(''), 'Gemma está pronta.')
})

test('AgentRunner does not silently replace an explicitly requested Gemma with a cloud model', async () => {
  let routerCalled = false
  const coordinator = new JarvisAgentCoordinator()
  const runner = new AgentRunner({
    router: {
      chatStream: async function* () {
        routerCalled = true
        yield { type: 'text_delta', content: 'unexpected fallback' }
      },
    },
    toolRegistry: { getDefinitions: () => [] },
    coordinator,
    cognitive: {
      preProcess: () => ({
        compression: null,
        context: {},
        strategy: { strategy: 'direct' },
        specialistRoster: [],
      }),
      factVerifier: { setHardwareProfile() {} },
    },
    modelLifecycleManager: {
      prepareForModel: async () => ({
        ready: false,
        pressure: 'HIGH',
        hardwareProfile: null,
        reason: 'target_model_vram_pressure',
      }),
    },
  })

  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: 'Use Gemma 4 para responder.' }],
    preferredProvider: 'ollama',
    send: (event) => events.push(event),
  })

  assert.match(answer, /Gemma 4 E2B está instalado/)
  assert.equal(routerCalled, false)
  assert.equal(events.at(-1).provider, 'local-policy')
  assert.equal(events.at(-1).model, 'gemma4:e2b')
})
