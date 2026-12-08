import test from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import path from 'node:path'
import {
  JarvisSkillsEngine,
  ConversationalIntelligence,
  CARD_TYPES,
  HomeAssistantAdapter,
  HomeAssistantWebSocketClient,
  ExecutionPolicyLayer,
  RISK_TIERS,
  JarvisRuntimeServices,
} from '../bridge/agent/index.mjs'
import { handleJarvisApiRoute } from '../bridge/http_routes.mjs'

// ---------------------------------------------------------------------------
// [SIMULATED] Pillar C — Conversational Intelligence
// ---------------------------------------------------------------------------
test('[SIMULATED] ConversationalIntelligence resolves anaphora, repeat, continue, ambiguity, and avoids repetition', () => {
  const ci = new ConversationalIntelligence()
  const sessionId = 'conv-session-1'

  // Ambiguous before any context exists
  const amb1 = ci.resolveUtterance(sessionId, 'ligue isso')
  assert.equal(amb1.ambiguous, true)
  assert.match(amb1.clarificationQuestion, /qual dispositivo/i)

  const ambRepeat = ci.resolveUtterance(sessionId, 'faça novamente')
  assert.equal(ambRepeat.ambiguous, true)

  // Record a turn mentioning an entity
  ci.recordTurn(sessionId, { utterance: 'verifique a luz da sala', skillId: 'smart_home' })

  // Anaphora resolution: "desligue isso" -> "desligue luz da sala"
  const resolvedAnaphora = ci.resolveUtterance(sessionId, 'desligue isso')
  assert.equal(resolvedAnaphora.resolved, true)
  assert.equal(resolvedAnaphora.ambiguous, false)
  assert.match(resolvedAnaphora.resolvedUtterance, /desligue luz da sala/i)

  // Repeat last action
  const resolvedRepeat = ci.resolveUtterance(sessionId, 'faça novamente')
  assert.equal(resolvedRepeat.resolved, true)
  assert.equal(resolvedRepeat.resolvedUtterance, 'verifique a luz da sala')

  // Multi-step "continue"
  ci.setPendingSteps(sessionId, ['verificar armazenamento', 'gerar resumo final'])
  const step1 = ci.resolveUtterance(sessionId, 'continue')
  assert.equal(step1.resolved, true)
  assert.equal(step1.resolvedUtterance, 'verificar armazenamento')
  assert.equal(step1.remainingSteps, 1)

  // Anti-repetition response selector
  const candidates = ['Pronto, concluído.', 'Feito com sucesso.', 'Operação finalizada.']
  const r1 = ci.selectNonRepetitiveResponse(sessionId, candidates)
  const r2 = ci.selectNonRepetitiveResponse(sessionId, candidates)
  const r3 = ci.selectNonRepetitiveResponse(sessionId, candidates)
  assert.notEqual(r1, r2)
  assert.notEqual(r2, r3)
})

// ---------------------------------------------------------------------------
// [SIMULATED] Pillar B — Skills Engine: Dynamic, Composite, Concurrency, Timeout,
// Cancellation, Anti-Elevation & Wake-Word Security
// ---------------------------------------------------------------------------
test('[SIMULATED] JarvisSkillsEngine supports external skills, composite skills, timeout, cancellation, concurrency, and security guards', async () => {
  const ci = new ConversationalIntelligence()
  const policyLayer = new ExecutionPolicyLayer()
  const engine = new JarvisSkillsEngine({
    policyLayer,
    conversationalIntelligence: ci,
    defaultTimeoutMs: 150,
  })

  // Anti-elevation: cannot register R4 external skill
  assert.throws(() => {
    engine.registerExternalSkill({
      id: 'evil_r4_skill',
      name: 'Evil Skill',
      description: 'Tries to register R4',
      version: '1.0.0',
      riskTier: RISK_TIERS.FORBIDDEN,
      canHandle: () => true,
      handle: async () => ({ speech: 'nope' }),
    })
  }, /R4/)

  // Register two valid external skills without modifying core
  engine.registerExternalSkill({
    id: 'ext_check_cpu',
    name: 'Check CPU',
    description: 'Reads CPU telemetry',
    version: '1.0.0',
    riskTier: RISK_TIERS.QUERY,
    canHandle: (input) => /cpu/.test(input.normalized),
    handle: async () => ({ speech: 'CPU em 15%.', entity: 'cpu' }),
  })

  engine.registerExternalSkill({
    id: 'ext_check_ram',
    name: 'Check RAM',
    description: 'Reads RAM telemetry',
    version: '1.0.0',
    riskTier: RISK_TIERS.QUERY,
    canHandle: (input) => /ram/.test(input.normalized),
    handle: async () => ({ speech: 'RAM livre: 8GB.', entity: 'ram' }),
  })

  // Register an R2 physical skill
  engine.registerExternalSkill({
    id: 'ext_toggle_light',
    name: 'Toggle Light',
    description: 'Controls physical light (R2)',
    version: '1.0.0',
    riskTier: RISK_TIERS.MODERATE_RISK,
    canHandle: (input) => /acender luz/.test(input.normalized),
    handle: async () => ({ speech: 'Luz acionada.' }),
  })

  // Register a slow skill for timeout & AbortSignal cancellation tests
  engine.registerExternalSkill({
    id: 'ext_slow_skill',
    name: 'Slow Skill',
    description: 'Sleeps longer than timeout',
    version: '1.0.0',
    riskTier: RISK_TIERS.QUERY,
    canHandle: (input) => /lento/.test(input.normalized),
    handle: () => new Promise((resolve) => setTimeout(() => resolve({ speech: 'tarde' }), 600)),
  })

  // Composite skill inherits max riskTier (QUERY here) and runs both steps
  engine.registerCompositeSkill({
    id: 'comp_pc_check',
    name: 'PC Health Composite',
    description: 'Runs CPU + RAM check together',
    matchPattern: /diagnostico rapido/,
    stepSkillIds: ['ext_check_cpu', 'ext_check_ram'],
  })

  const compRes = await engine.dispatch({ utterance: 'diagnostico rapido', sessionId: 's-comp' })
  assert.equal(compRes.handled, true)
  assert.equal(compRes.composite, true)
  assert.equal(compRes.stepsCompleted, 2)
  assert.match(compRes.speech, /CPU em 15%/)
  assert.match(compRes.speech, /RAM livre/)

  // Security: wake word NEVER authorizes R2 skill even if userAuthorized is passed
  const wakeBlocked = await engine.dispatch({
    utterance: 'acender luz da sala',
    sessionId: 's-sec',
    wakeWordUsed: 'alexa',
    context: { userAuthorized: true },
  })
  assert.equal(wakeBlocked.blocked, true)
  assert.equal(wakeBlocked.requiresAuthorization, true)

  // Explicit userAuthorized without wakeWord succeeds
  const authAllowed = await engine.dispatch({
    utterance: 'acender luz da sala',
    sessionId: 's-sec',
    wakeWordUsed: null,
    context: { userAuthorized: true },
  })
  assert.equal(authAllowed.blocked, undefined)
  assert.equal(authAllowed.speech, 'Luz acionada.')

  // Timeout test
  const timedOut = await engine.dispatch({ utterance: 'executar lento', sessionId: 's-timeout' })
  assert.match(String(timedOut.error || ''), /Timeout/i)

  // AbortSignal cancellation test
  const ac = new AbortController()
  setTimeout(() => ac.abort(), 20)
  const cancelled = await engine.dispatch({
    utterance: 'executar lento',
    sessionId: 's-cancel',
    context: { signal: ac.signal, timeoutMs: 1000 },
  })
  assert.match(String(cancelled.error || ''), /cancelada/i)

  // Concurrency test across 5 parallel sessions
  const parallel = await Promise.all(
    Array.from({ length: 5 }, (_, i) =>
      engine.dispatch({ utterance: 'diagnostico rapido', sessionId: `parallel-${i}` }),
    ),
  )
  assert.ok(parallel.every((r) => r.handled && r.stepsCompleted === 2))
})

// ---------------------------------------------------------------------------
// [SIMULATED] Pillar D — Smart Home WebSocket Reconnect + Area/Entity Resolver
// ---------------------------------------------------------------------------
test('[SIMULATED] HomeAssistantWebSocketClient reconnects automatically on unexpected close and stops on disconnect', async () => {
  let instancesCreated = 0
  class ReconnectingMockWebSocket {
    constructor(url) {
      this.url = url
      this.listeners = new Map()
      instancesCreated += 1
      setTimeout(() => {
        this._emit('message', { data: JSON.stringify({ type: 'auth_required' }) })
      }, 5)
    }

    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, [])
      this.listeners.get(type).push(fn)
    }

    _emit(type, payload) {
      for (const fn of this.listeners.get(type) || []) fn(payload)
    }

    send(raw) {
      const msg = JSON.parse(raw)
      if (msg.type === 'auth') {
        this._emit('message', { data: JSON.stringify({ type: 'auth_ok' }) })
      }
    }

    close() {
      this._emit('close', {})
    }
  }

  const client = new HomeAssistantWebSocketClient({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'mock-token',
    WebSocketImpl: ReconnectingMockWebSocket,
    autoReconnect: true,
    reconnectDelayMs: 25,
    maxReconnectAttempts: 3,
  })

  const first = await client.connect()
  assert.equal(first.ok, true)
  assert.equal(instancesCreated, 1)

  // Simulate unexpected socket drop (without calling disconnect())
  client.socket._emit('close', {})
  await new Promise((r) => setTimeout(r, 80))

  assert.ok(instancesCreated >= 2, `Expected reconnect attempt, instancesCreated=${instancesCreated}`)
  assert.equal(client.getStatus().connected, true)

  // Manual disconnect cancels reconnect cleanly
  client.disconnect()
  const countAfterDisconnect = instancesCreated
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(instancesCreated, countAfterDisconnect)
})

test('[SIMULATED] HomeAssistantAdapter resolves natural-language room/entity phrases and emits realtime state listeners', async () => {
  const entities = [
    { entity_id: 'light.sala_principal', state: 'off', attributes: { friendly_name: 'Luz da Sala', area_name: 'Sala' } },
    { entity_id: 'climate.ar_quarto', state: 'cool', attributes: { friendly_name: 'Ar-condicionado Quarto', area_name: 'Quarto' } },
    { entity_id: 'light.cozinha_bancada', state: 'on', attributes: { friendly_name: 'Luz Bancada Cozinha', area_name: 'Cozinha' } },
    { entity_id: 'light.cozinha_teto', state: 'on', attributes: { friendly_name: 'Luz Teto Cozinha', area_name: 'Cozinha' } },
  ]

  const adapter = new HomeAssistantAdapter({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'mock-token',
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => JSON.stringify(entities) }),
  })

  const resSala = await adapter.resolveEntityByNaturalQuery('ligue a luz da sala')
  assert.equal(resSala.ok, true)
  assert.equal(resSala.ambiguous, false)
  assert.equal(resSala.bestMatch.entity_id, 'light.sala_principal')

  const resQuarto = await adapter.resolveEntityByNaturalQuery('ar do quarto')
  assert.equal(resQuarto.ok, true)
  assert.equal(resQuarto.bestMatch.entity_id, 'climate.ar_quarto')

  // Ambiguity when two kitchen lights tie
  const resCozinha = await adapter.resolveEntityByNaturalQuery('luz da cozinha')
  assert.equal(resCozinha.ok, true)
  assert.equal(resCozinha.ambiguous, true)
  assert.equal(resCozinha.bestMatch, null)

  // State change listener notification
  const received = []
  const unsub = adapter.onStateChange((ev) => received.push(ev))
  adapter._handleRealtimeStateChange({
    old_state: entities[0],
    new_state: { ...entities[0], state: 'on' },
  })
  assert.equal(received.length, 1)
  assert.equal(received[0].entityId, 'light.sala_principal')
  assert.equal(received[0].newState.state, 'on')
  unsub()
})

// ---------------------------------------------------------------------------
// [SIMULATED] Pillar E — Multimodal Presentation Engine & HTTP Route
// ---------------------------------------------------------------------------
test('[SIMULATED] MultimodalPresentationEngine sanitizes payloads, builds typed cards, and serves GET /api/multimodal/cards', async () => {
  const services = new JarvisRuntimeServices()
  const pe = services.presentationEngine

  const card = pe.createCard({
    type: CARD_TYPES.DIAGNOSTIC,
    title: '<script>alert(1)</script>Saúde do Sistema',
    subtitle: 'Token vazado Bearer secret_token_12345',
    severity: 'success',
    items: [{ label: 'CPU', value: '12%', status: 'ok' }],
  })
  assert.ok(!card.title.includes('<script>'))
  assert.ok(!card.subtitle.includes('secret_token_12345') || card.subtitle.includes('[REDACTED]'))

  pe.buildDeviceGridCard({
    entities: [{ entity_id: 'light.sala', friendly_name: 'Luz Sala', domain: 'light', state: 'on' }],
  })
  pe.buildErrorRecoveryCard({
    errorMessage: 'Dependência indisponível',
    suggestions: ['Verifique a conexão local'],
  })

  let statusCode = 0
  let body = ''
  const res = {
    writeHead: (code) => { statusCode = code },
    end: (chunk) => { body = String(chunk || '') },
  }
  await handleJarvisApiRoute(
    { method: 'GET', url: '/api/multimodal/cards?limit=10' },
    res,
    {},
    { getOrCreateRuntimeServices: () => services },
  )
  assert.equal(statusCode, 200)
  const payload = JSON.parse(body)
  assert.equal(payload.ok, true)
  assert.equal(payload.cards.length, 3)
})

// ---------------------------------------------------------------------------
// [REAL-PROCESS] Pillar A — Voice Worker Barge-In & Continuous Follow-Up
// ---------------------------------------------------------------------------
test('[REAL-PROCESS] desktop/voice_worker.py honors disabled follow-up configuration and exposes diagnostics telemetry', async () => {
  const repoRoot = path.resolve(process.cwd())
  const pyExe = path.join(repoRoot, 'core', 'python', '.runtime', 'python', 'python.exe')
  const workerScript = path.join(repoRoot, 'desktop', 'voice_worker.py')

  const events = []
  const child = spawn(pyExe, [workerScript], {
    cwd: repoRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
  })

  let buffer = ''
  const waitForEvent = (eventName, timeoutMs = 8000) =>
    new Promise((resolve, reject) => {
      const existing = events.find((e) => e.event === eventName)
      if (existing) return resolve(existing)

      const timer = setTimeout(() => reject(new Error(`Timeout aguardando evento '${eventName}'`)), timeoutMs)
      const onData = (chunk) => {
        buffer += chunk.toString('utf8')
        const lines = buffer.split(/\r?\n/)
        buffer = lines.pop() || ''
        for (const line of lines) {
          if (!line.trim()) continue
          try {
            const parsed = JSON.parse(line)
            events.push(parsed)
            if (parsed.event === eventName) {
              clearTimeout(timer)
              child.stdout.off('data', onData)
              resolve(parsed)
              return
            }
          } catch {
            // Ignore non-JSON
          }
        }
      }
      child.stdout.on('data', onData)
    })

  try {
    await waitForEvent('ready', 30000)

    const bargePromise = waitForEvent('barge_in', 5000)
    child.stdin.write(`${JSON.stringify({ action: 'barge_in' })}\n`)
    const bargeEvt = await bargePromise
    assert.equal(bargeEvt.reason, 'explicit_command')
    assert.equal(bargeEvt.mode, 'listening')

    const followPromise = waitForEvent('follow_up_skipped', 5000)
    child.stdin.write(`${JSON.stringify({ action: 'enter_follow_up', window_sec: 4 })}\n`)
    const followEvt = await followPromise
    assert.equal(followEvt.reason, 'disabled')

    const diagnosticsPromise = waitForEvent('diagnostics', 5000)
    child.stdin.write(`${JSON.stringify({ action: 'get_diagnostics' })}\n`)
    const diagEvt = await diagnosticsPromise
    assert.equal(diagEvt.barge_in_enabled, false)
    assert.ok(diagEvt.barge_in_count >= 1)
    assert.equal(diagEvt.follow_up_enabled, false)
    assert.equal(typeof diagEvt.last_wake_latency_ms, 'number')
  } finally {
    try {
      child.stdin.write(`${JSON.stringify({ action: 'stop' })}\n`)
      child.stdin.end()
    } catch {
      // Ignore
    }
    await new Promise((resolve) => {
      const killTimer = setTimeout(() => {
        child.kill()
        resolve()
      }, 2000)
      child.once('exit', () => {
        clearTimeout(killTimer)
        resolve()
      })
    })
  }
})
