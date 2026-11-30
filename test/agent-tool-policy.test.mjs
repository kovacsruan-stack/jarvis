import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import { ToolRegistry } from '../bridge/agent/tools.mjs'

function makeTool(handler = async () => ({
  content: [{ type: 'text', text: 'executed' }],
})) {
  return {
    description: 'Tool policy test',
    inputSchema: z.object({ target: z.string().optional() }),
    handler,
  }
}

test('namespaced write tool is blocked when general write mode is disabled', async () => {
  const registry = new ToolRegistry({ allowWrites: false })
  let executed = false

  registry.registerTool(
    'open_app',
    makeTool(async () => {
      executed = true
      return { content: [{ type: 'text', text: 'opened' }] }
    }),
    'jarvis_core',
  )

  const result = await registry.executeTool('open_app', { target: 'calc' })

  assert.equal(result.isError, true)
  assert.equal(executed, false)
  assert.match(result.content, /read-only mode|Blocked/i)
})

test('R2 memory mutation is blocked until general write mode is enabled', async () => {
  const registry = new ToolRegistry({ allowWrites: false })
  let executed = false

  registry.registerTool(
    'save_memory',
    makeTool(async () => {
      executed = true
      return { content: [{ type: 'text', text: '{"requires_approval":true}' }] }
    }),
    'jarvis_core',
  )

  const result = await registry.executeTool('save_memory', { target: 'approval-only' })

  assert.equal(result.isError, true)
  assert.equal(executed, false)
  assert.match(result.content, /read-only mode|Blocked/i)
})

test('R2 memory mutation reaches the Python approval gate when general write mode is enabled', async () => {
  const registry = new ToolRegistry({ allowWrites: true })
  let executed = false

  registry.registerTool(
    'save_memory',
    makeTool(async () => {
      executed = true
      return { content: [{ type: 'text', text: '{"requires_approval":true}' }] }
    }),
    'jarvis_core',
  )

  const result = await registry.executeTool('save_memory', { target: 'approval-only' })

  assert.equal(result.isError, false)
  assert.equal(executed, true)
  assert.deepEqual(JSON.parse(result.content), { requires_approval: true })
})

test('HUD display tools keep their existing namespace exemption', async () => {
  const registry = new ToolRegistry({ allowWrites: false })
  let executed = false

  registry.registerTool(
    'display',
    makeTool(async () => {
      executed = true
      return { content: [{ type: 'text', text: 'displayed' }] }
    }),
    'jarvis',
  )

  const result = await registry.executeTool('display', { target: 'panel' })

  assert.equal(result.isError, false)
  assert.equal(executed, true)
})
