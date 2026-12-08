import test from 'node:test'
import assert from 'node:assert/strict'
import { ToolRegistry } from '../bridge/agent/tools.mjs'
import { createCapabilityToolDefinitions } from '../bridge/agent/capability_tools.mjs'

function definition(name) {
  return { name, description: 'Ferramenta de teste', handler: async () => ({ ok: true }) }
}

test('ToolRegistry.getInventory exposes only registered tools and write mode', () => {
  const registry = new ToolRegistry({ allowWrites: false })
  registry.registerTool('read_status', definition('read_status'), 'system')
  registry.registerTool('update_setting', definition('update_setting'), 'settings')

  const inventory = registry.getInventory()
  assert.equal(inventory.writeModeEnabled, false)
  assert.deepEqual(inventory.tools.map((tool) => tool.name), ['update_setting', 'read_status'])
  assert.deepEqual(inventory.tools.map((tool) => tool.namespace), ['settings', 'system'])
  assert.equal(inventory.tools.some((tool) => 'handler' in tool), false)
})

test('capability tools report live registry, provider and runtime diagnostics', async () => {
  const registry = new ToolRegistry({ allowWrites: true })
  registry.registerTool('get_status', definition('get_status'), 'system')

  const runtimeServices = {
    getTelemetry: () => ({
      ok: true,
      scheduler: { running: true, jobsCount: 2 },
      evolution: { activeSandboxesCount: 1 },
    }),
    hardwareManager: {
      getSnapshot: async () => ({ pressure: 'LOW', ram: { usedPercent: 42 } }),
    },
  }
  const router = {
    getStatus: async () => ({
      gemini: { configured: true, available: true, model: 'gemini-test' },
      ollama: { configured: true, available: false },
      openai: { configured: true, available: false, modelAllowed: false },
    }),
  }

  const tools = createCapabilityToolDefinitions({ toolRegistry: registry, router, runtimeServices })
  const list = await tools[0].handler()
  const diagnostics = await tools[1].handler()

  assert.equal(list.total, 1)
  assert.equal(list.source, 'live_tool_registry')
  assert.equal(list.writeModeEnabled, true)
  assert.equal(list.tools[0].name, 'get_status')

  assert.equal(diagnostics.ok, true)
  assert.equal(diagnostics.policy.openAiInferenceEnabled, false)
  assert.equal(diagnostics.providers.availableCount, 1)
  assert.equal(diagnostics.providers.items.find((item) => item.name === 'gemini').available, true)
  assert.equal(diagnostics.runtime.scheduler.running, true)
  assert.equal(diagnostics.hardware.pressure, 'LOW')
})

test('capability diagnostics degrade safely when optional subsystems fail', async () => {
  const registry = new ToolRegistry()
  const tools = createCapabilityToolDefinitions({
    toolRegistry: registry,
    router: { getStatus: async () => { throw new Error('provider offline') } },
    runtimeServices: {
      getTelemetry: () => { throw new Error('runtime unavailable') },
      hardwareManager: { getSnapshot: async () => { throw new Error('probe failed') } },
    },
  })

  const result = await tools[1].handler()
  assert.equal(result.ok, true)
  assert.equal(result.providers.total, 0)
  assert.equal(result.runtime.ok, false)
  assert.equal(result.hardware.ok, false)
})
