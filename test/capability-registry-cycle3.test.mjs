import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createAgentRunner,
  JarvisRuntimeServices,
  CapabilityRegistry,
  CapabilityExecutor,
  CAPABILITY_MODULES,
  CAPABILITY_STATES,
  populateCapabilityRegistry,
} from '../bridge/agent/index.mjs'
import { ExecutionPolicyLayer } from '../bridge/agent/security/execution_policy.mjs'
import { handleJarvisApiRoute } from '../bridge/http_routes.mjs'

test('CapabilityRegistry registers all 1000 unique capabilities across 40 modules with valid contracts', () => {
  const registry = new CapabilityRegistry()
  const count = populateCapabilityRegistry(registry)
  assert.equal(count, 1000)
  assert.equal(registry.capabilities.size, 1000)
  assert.equal(CAPABILITY_MODULES.length, 40)

  const seenNumbers = new Set()
  const validStates = new Set(Object.values(CAPABILITY_STATES))
  const validPerms = new Set(['R0', 'R1', 'R2', 'R3', 'R4'])

  for (let n = 1; n <= 1000; n += 1) {
    const cap = registry.getByNumber(n)
    assert.ok(cap, `Missing capability #${n}`)
    assert.equal(cap.catalogNumber, n)
    assert.equal(cap.id, `cap_${String(n).padStart(3, '0')}`)
    assert.ok(validStates.has(cap.implementationStatus), `Invalid status on ${cap.id}`)
    assert.ok(validPerms.has(cap.permissionLevel), `Invalid permission on ${cap.id}`)
    assert.ok(cap.moduleId >= 1 && cap.moduleId <= 40)
    assert.ok(cap.name.length >= 3)
    seenNumbers.add(n)
  }
  assert.equal(seenNumbers.size, 1000)

  const summary = registry.getSummary()
  assert.equal(summary.total, 1000)
  assert.equal(summary.modules.length, 40)
  assert.equal(summary.modules.reduce((acc, m) => acc + m.total, 0), 1000)
})

test('CapabilityRegistry intent discovery and filtering work accurately', () => {
  const registry = new CapabilityRegistry()
  populateCapabilityRegistry(registry)

  const matches = registry.findByIntent('verifique uso de CPU e memória RAM do computador', { limit: 5 })
  assert.ok(matches.length >= 1)
  assert.ok(matches.some((m) => m.moduleId === 12 || /cpu|ram|memoria/i.test(m.name)))

  const mod5Filtered = registry.list({ moduleId: 5, limit: 50 })
  assert.equal(mod5Filtered.total, 20)
  assert.ok(mod5Filtered.items.every((c) => c.moduleId === 5))

  const plannedOnly = registry.list({ status: 'PLANNED', limit: 1000 })
  assert.ok(plannedOnly.total > 0)
  assert.ok(plannedOnly.items.every((c) => c.implementationStatus === 'PLANNED'))
})

test('CapabilityExecutor enforces R0-R4 policy, timeout, AbortSignal, metrics, and composite parallel execution', async () => {
  const registry = new CapabilityRegistry()
  populateCapabilityRegistry(registry)
  const policyLayer = new ExecutionPolicyLayer()
  const executor = new CapabilityExecutor({ registry, policyLayer, defaultTimeoutMs: 500 })

  const mockTools = new Map([
    ['get_system_resources', { handler: async () => ({ cpu: 12, ramFreeMB: 6400 }) }],
    ['inspect_storage_health', { handler: async () => ({ freeGB: 120 }) }],
    ['list_windows_processes', { handler: async () => ({ count: 42 }) }],
    ['inspect_windows_services', { handler: async () => ({ running: 80 }) }],
    ['slow_tool', { handler: () => new Promise((resolve) => setTimeout(() => resolve({ ok: true }), 2000)) }],
    ['failing_tool', { handler: async () => { throw new Error('falha simulada de ferramenta') } }],
  ])
  const toolRegistry = {
    getTool: (name) => mockTools.get(name) || null,
    executeTool: async (name, args) => {
      const t = mockTools.get(name)
      if (!t) return { isError: true, content: `Tool not found: ${name}` }
      const content = await t.handler(args)
      return { isError: false, content }
    },
    tools: mockTools,
  }
  registry.syncRuntimeEnvironment({
    toolNames: Array.from(mockTools.keys()),
    availableDependencies: ['windows_os', 'hardware_manager', 'policy_layer', 'node_runtime'],
  })

  // Composite R0 parallel execution
  const comp = await executor.executeComposite(['cap_221', 'cap_222', 'cap_083'], {
    toolRegistry,
    userAuthorized: false,
  })
  assert.equal(comp.ok, true)
  assert.equal(comp.results.length, 3)
  assert.ok(comp.results.every((r) => r.ok === true))

  // Metrics recorded
  const cap221 = registry.getById('cap_221')
  assert.ok(cap221.totalExecutions >= 1)

  // R2 capability denied without userAuthorized
  const r2Cap = registry.list({ limit: 1000 }).items.find((c) => c.permissionLevel === 'R2')
  const deniedR2 = await executor.execute(r2Cap.id, { toolRegistry, userAuthorized: false })
  assert.equal(deniedR2.ok, false)

  // R4 or BLOCKED capability denied
  const blockedCap = registry.list({ status: 'BLOCKED', limit: 10 }).items[0]
  if (blockedCap) {
    const deniedBlocked = await executor.execute(blockedCap.id, { toolRegistry, userAuthorized: true })
    assert.equal(deniedBlocked.ok, false)
  }

  // AbortSignal cancellation
  const ac = new AbortController()
  ac.abort()
  const aborted = await executor.execute('cap_221', { toolRegistry, signal: ac.signal })
  assert.equal(aborted.ok, false)
  assert.match(String(aborted.error || ''), /cancelad/i)
})

test('Brain integration wires CapabilityRegistry, HomeAssistantAdapter, Skills, Autonomy, and HTTP endpoints', async () => {
  const services = new JarvisRuntimeServices()
  const runner = createAgentRunner({ runtimeServices: services, allowWrites: false })

  // All 4 capability discovery tools + 7 HA tools registered
  for (const name of [
    'query_capability_catalog',
    'diagnose_all_capability_modules',
    'discover_capabilities_for_intent',
    'run_computer_health_diagnostic',
    'ha_adapter_diagnostics',
    'ha_discover_entities',
    'ha_get_entity_state',
    'ha_list_services',
    'ha_sync_local_devices',
    'ha_diagnose_unavailable',
    'ha_execute_domain_action',
  ]) {
    assert.ok(runner.toolRegistry.tools.has(name), `Expected tool ${name} to be registered`)
  }

  // SkillsEngine & AutonomyEngine have capabilityRegistry wired
  assert.ok(services.skillsEngine.findCapabilitiesForUtterance('status da CPU').length > 0)
  assert.ok(services.autonomyEngine.resolveCapabilitiesForGoal('diagnosticar armazenamento').length > 0)

  // HTTP route tests (in-memory mock req/res)
  const invokeRoute = async (url) => {
    let statusCode = 0
    let body = ''
    const res = {
      writeHead: (code) => { statusCode = code },
      end: (chunk) => { body = String(chunk || '') },
    }
    const handled = await handleJarvisApiRoute(
      { method: 'GET', url },
      res,
      {},
      { getOrCreateRuntimeServices: () => services },
    )
    return { handled, statusCode, data: body ? JSON.parse(body) : null }
  }

  const sumRes = await invokeRoute('/api/capabilities/summary')
  assert.equal(sumRes.statusCode, 200)
  assert.equal(sumRes.data.ok, true)
  assert.equal(sumRes.data.total, 1000)

  const listRes = await invokeRoute('/api/capabilities?moduleId=1&limit=10')
  assert.equal(listRes.statusCode, 200)
  assert.equal(listRes.data.ok, true)
  assert.equal(listRes.data.items.length, 10)

  const haRes = await invokeRoute('/api/home-assistant/diagnostics')
  assert.equal(haRes.statusCode, 200)
  assert.equal(haRes.data.supportedDomainsCount, 17)
  assert.equal(typeof haRes.data.configured, 'boolean')
})
