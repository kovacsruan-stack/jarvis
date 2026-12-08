import test from 'node:test'
import assert from 'node:assert/strict'
import {
  HomeAssistantAdapter,
  HomeAssistantWebSocketClient,
  HOME_ASSISTANT_DOMAINS,
  createHomeAssistantAdapterToolDefinitions,
} from '../bridge/integrations/home_assistant_adapter.mjs'
import { LocalDeviceRegistry } from '../bridge/agent/skills/audio_focus_and_devices.mjs'
import { ExecutionPolicyLayer } from '../bridge/agent/security/execution_policy.mjs'

function createMockFetch(routes = {}) {
  const calls = []
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, method: options.method || 'GET', body: options.body || null, headers: options.headers || {} })
    const parsed = new URL(url)
    const key = `${options.method || 'GET'} ${parsed.pathname}`
    const handler = routes[key] || routes[parsed.pathname]
    if (!handler) {
      return { ok: false, status: 404, text: async () => JSON.stringify({ message: 'Not Found' }) }
    }
    const result = typeof handler === 'function' ? await handler(parsed, options) : handler
    return {
      ok: result.status >= 200 && result.status < 300,
      status: result.status ?? 200,
      text: async () => JSON.stringify(result.data ?? {}),
    }
  }
  return { fetchImpl, calls }
}

class MockWebSocket {
  constructor(url) {
    this.url = url
    this.listeners = new Map()
    this.sent = []
    this.closed = false
    setTimeout(() => {
      this._emit('message', { data: JSON.stringify({ type: 'auth_required' }) })
    }, 5)
  }

  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, [])
    this.listeners.get(type).push(fn)
  }

  _emit(type, payload) {
    for (const fn of this.listeners.get(type) || []) {
      fn(payload)
    }
  }

  send(raw) {
    const msg = JSON.parse(raw)
    this.sent.push(msg)
    if (msg.type === 'auth') {
      if (msg.access_token === 'valid-mock-token') {
        this._emit('message', { data: JSON.stringify({ type: 'auth_ok' }) })
      } else {
        this._emit('message', { data: JSON.stringify({ type: 'auth_invalid', message: 'Invalid token' }) })
      }
    }
  }

  close() {
    this.closed = true
    this._emit('close', {})
  }
}

test('HomeAssistantAdapter supports all 17 required domains and future IoT protocol registry', () => {
  const domains = Object.keys(HOME_ASSISTANT_DOMAINS)
  assert.equal(domains.length, 17)
  for (const expected of [
    'light', 'switch', 'plug', 'fan', 'climate', 'sensor', 'binary_sensor',
    'cover', 'lock', 'alarm_control_panel', 'media_player', 'camera',
    'scene', 'automation', 'script', 'vacuum', 'notify',
  ]) {
    assert.ok(HOME_ASSISTANT_DOMAINS[expected], `Missing domain ${expected}`)
  }

  const adapter = new HomeAssistantAdapter({ baseUrl: '', token: '' })
  const protocols = adapter.listProtocolAdapters()
  assert.equal(protocols.length, 10)
  assert.ok(protocols.every((p) => p.configured === false))

  adapter.registerProtocolAdapter('matter_custom', { name: 'Matter Custom Bridge', configured: false })
  assert.equal(adapter.listProtocolAdapters().length, 11)
})

test('HomeAssistantAdapter handles missing credentials honestly without network call', async () => {
  const { fetchImpl, calls } = createMockFetch()
  const adapter = new HomeAssistantAdapter({ baseUrl: 'http://192.168.1.9:8123', token: '', fetchImpl })
  const diag = await adapter.getDiagnostics()
  assert.equal(diag.ok, false)
  assert.equal(diag.code, 'CREDENTIAL_MISSING')
  assert.equal(calls.length, 0)
})

test('HomeAssistantAdapter REST discovery, TTL cache, unavailable diagnostics, and LocalDeviceRegistry sync', async () => {
  const sampleEntities = [
    { entity_id: 'light.sala', state: 'on', attributes: { friendly_name: 'Luz da Sala' } },
    { entity_id: 'switch.tomada_pc', state: 'on', attributes: { friendly_name: 'Tomada PC', device_class: 'outlet' } },
    { entity_id: 'sensor.temperatura_quarto', state: '23.4', attributes: { friendly_name: 'Temperatura Quarto' } },
    { entity_id: 'lock.porta_principal', state: 'locked', attributes: { friendly_name: 'Porta Principal' } },
    { entity_id: 'climate.ar_quarto', state: 'unavailable', attributes: { friendly_name: 'Ar Quarto' } },
    { entity_id: 'binary_sensor.presenca_hall', state: 'unknown', attributes: { friendly_name: 'Presença Hall' } },
  ]
  const { fetchImpl, calls } = createMockFetch({
    'GET /api/': { status: 200, data: { message: 'API running.' } },
    'GET /api/states': { status: 200, data: sampleEntities },
    'GET /api/states/light.sala': { status: 200, data: sampleEntities[0] },
    'GET /api/services': { status: 200, data: [{ domain: 'light', services: { turn_on: {}, turn_off: {} } }] },
  })

  const deviceRegistry = new LocalDeviceRegistry()
  const adapter = new HomeAssistantAdapter({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'valid-mock-token',
    fetchImpl,
    deviceRegistry,
    discoveryTtlMs: 60_000,
  })

  const diag = await adapter.getDiagnostics()
  assert.equal(diag.ok, true)
  assert.equal(diag.code, 'CONNECTED')

  // First discovery hits REST API
  const disc1 = await adapter.discoverEntities()
  assert.equal(disc1.ok, true)
  assert.equal(disc1.fromCache, false)
  assert.equal(disc1.total, 6)
  // Plug inference from switch with device_class=outlet
  assert.equal(disc1.entities.find((e) => e.entity_id === 'switch.tomada_pc').domain, 'plug')

  // Second discovery uses TTL cache
  const disc2 = await adapter.discoverEntities({ domain: 'light' })
  assert.equal(disc2.ok, true)
  assert.equal(disc2.fromCache, true)
  assert.equal(disc2.total, 1)

  // Unavailable diagnostics
  const unavail = await adapter.diagnoseUnavailableEntities()
  assert.equal(unavail.ok, true)
  assert.equal(unavail.unavailableCount, 2)
  assert.equal(unavail.healthyCount, 4)

  // Sync to LocalDeviceRegistry
  const initialEndpoints = deviceRegistry.endpoints.size
  const sync = await adapter.syncToLocalDeviceRegistry()
  assert.equal(sync.ok, true)
  assert.equal(sync.syncedCount, 6)
  assert.equal(deviceRegistry.endpoints.size, initialEndpoints + 6)

  // Single entity state + services
  const st = await adapter.getEntityState('light.sala')
  assert.equal(st.ok, true)
  assert.equal(st.state, 'on')

  const svcs = await adapter.listServices({ domain: 'light' })
  assert.equal(svcs.ok, true)
  assert.equal(svcs.total, 1)

  // Cache invalidation forces a new GET /api/states call
  adapter.invalidateCache()
  const statesBefore = calls.filter((c) => c.url.endsWith('/api/states')).length
  await adapter.discoverEntities()
  const statesAfter = calls.filter((c) => c.url.endsWith('/api/states')).length
  assert.equal(statesAfter, statesBefore + 1)
})

test('HomeAssistantAdapter enforces R0/R2/R3 security and blocks wake-word authorization', async () => {
  const { fetchImpl } = createMockFetch({
    'POST /api/services/light/turn_on': { status: 200, data: [{ entity_id: 'light.sala', state: 'on' }] },
    'POST /api/services/switch/turn_off': { status: 200, data: [{ entity_id: 'switch.tomada_pc', state: 'off' }] },
    'POST /api/services/lock/unlock': { status: 200, data: [{ entity_id: 'lock.porta_principal', state: 'unlocked' }] },
    'POST /api/services/alarm_control_panel/alarm_disarm': { status: 200, data: [] },
  })
  const policyLayer = new ExecutionPolicyLayer()
  const adapter = new HomeAssistantAdapter({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'valid-mock-token',
    fetchImpl,
    policyLayer,
  })

  // R2 without authorization -> blocked
  const lightDenied = await adapter.executeDomainAction({
    domain: 'light',
    service: 'turn_on',
    entityId: 'light.sala',
    userAuthorized: false,
  })
  assert.equal(lightDenied.ok, false)
  assert.equal(lightDenied.code, 'R2_AUTHORIZATION_REQUIRED')

  // R2 triggered by wake word -> STILL blocked even if userAuthorized=true
  const wakeWordDenied = await adapter.executeDomainAction({
    domain: 'light',
    service: 'turn_on',
    entityId: 'light.sala',
    userAuthorized: true,
    triggeredByWakeWord: true,
  })
  assert.equal(wakeWordDenied.ok, false)
  assert.equal(wakeWordDenied.code, 'R2_AUTHORIZATION_REQUIRED')

  // R2 authorized -> allowed
  const lightOk = await adapter.executeDomainAction({
    domain: 'light',
    service: 'turn_on',
    entityId: 'light.sala',
    userAuthorized: true,
  })
  assert.equal(lightOk.ok, true)

  // Plug routes to HA 'switch' service domain
  const plugOk = await adapter.executeDomainAction({
    domain: 'plug',
    service: 'turn_off',
    entityId: 'switch.tomada_pc',
    userAuthorized: true,
  })
  assert.equal(plugOk.ok, true)
  assert.equal(plugOk.haServiceDomain, 'switch')

  // R3 lock without additionalAuthConfirmed -> blocked
  const lockDenied = await adapter.executeDomainAction({
    domain: 'lock',
    service: 'unlock',
    entityId: 'lock.porta_principal',
    userAuthorized: true,
    additionalAuthConfirmed: false,
  })
  assert.equal(lockDenied.ok, false)
  assert.equal(lockDenied.code, 'R3_AUTHORIZATION_REQUIRED')

  // R3 lock with both userAuthorized + additionalAuthConfirmed -> allowed (mocked)
  const lockOk = await adapter.executeDomainAction({
    domain: 'lock',
    service: 'unlock',
    entityId: 'lock.porta_principal',
    userAuthorized: true,
    additionalAuthConfirmed: true,
  })
  assert.equal(lockOk.ok, true)

  // Read-only sensor rejects write services
  const sensorDenied = await adapter.executeDomainAction({
    domain: 'sensor',
    service: 'turn_on',
    entityId: 'sensor.temp',
    userAuthorized: true,
  })
  assert.equal(sensorDenied.ok, false)
  assert.equal(sensorDenied.code, 'READ_ONLY_DOMAIN')

  // Tool definitions export all 7 expected tools
  const tools = createHomeAssistantAdapterToolDefinitions(adapter)
  assert.equal(tools.length, 7)
  assert.deepEqual(
    tools.map((t) => t.name),
    [
      'ha_adapter_diagnostics',
      'ha_discover_entities',
      'ha_get_entity_state',
      'ha_list_services',
      'ha_sync_local_devices',
      'ha_diagnose_unavailable',
      'ha_execute_domain_action',
    ],
  )
})

test('HomeAssistantWebSocketClient authenticates, subscribes to state_changed, and updates cache', async () => {
  const events = []
  const wsClient = new HomeAssistantWebSocketClient({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'valid-mock-token',
    WebSocketImpl: MockWebSocket,
    onStateChanged: (data) => events.push(data),
  })

  const conn = await wsClient.connect()
  assert.equal(conn.ok, true)
  assert.equal(conn.authenticated, true)

  // Simulate incoming state_changed event
  wsClient.socket._emit('message', {
    data: JSON.stringify({
      type: 'event',
      event: {
        event_type: 'state_changed',
        data: { new_state: { entity_id: 'light.sala', state: 'off', attributes: {} } },
      },
    }),
  })
  assert.equal(events.length, 1)
  assert.equal(wsClient.getStatus().eventsReceived, 1)

  wsClient.disconnect()
  assert.equal(wsClient.getStatus().connected, false)
})
