import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  AdaptiveLearningEngine,
  PlannerEngine,
  HomeAssistantAdapter,
  ExecutionPolicyLayer,
  MultimodalPresentationEngine,
  JarvisAgentCoordinator,
  SPECIALIZED_AGENT_TYPES,
  JarvisRuntimeServices,
} from '../bridge/agent/index.mjs'
import { handleJarvisApiRoute } from '../bridge/http_routes.mjs'

test('[SIMULATED] AdaptiveLearningEngine supports persistence, dedup, contradictions, TTL expiry, privacy, doc indexing, short-term summary, and concurrent writes', async () => {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'jarvis-c5-mem-'))
  try {
    const mem = new AdaptiveLearningEngine({ storageDir: tmpDir })

    // 1. Privacy: blocks secrets, JWTs, Bearer tokens, and password assignments
    const s1 = await mem.upsertSemanticKnowledge({ key: 'token_test', value: 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.aaaaaaaaaaa.bbbbbbbbbbb' })
    assert.equal(s1.saved, false)
    assert.equal(s1.reason, 'SENSITIVE_DATA_BLOCKED')

    const s2 = await mem.upsertSemanticKnowledge({ key: 'pass_test', value: 'senha=minhasenha123' })
    assert.equal(s2.saved, false)
    assert.equal(s2.reason, 'SENSITIVE_DATA_BLOCKED')

    // 2. Deduplication & Contradiction tracking
    const first = await mem.upsertSemanticKnowledge({ key: 'cidade_usuario', value: 'São Paulo', verified: true })
    assert.equal(first.saved, true)
    assert.equal(first.deduplicated, false)
    assert.equal(first.contradictionDetected, false)

    const dup = await mem.upsertSemanticKnowledge({ key: 'cidade_usuario', value: 'São Paulo' })
    assert.equal(dup.deduplicated, true)

    const contra = await mem.upsertSemanticKnowledge({ key: 'cidade_usuario', value: 'Curitiba', source: 'user_update' })
    assert.equal(contra.contradictionDetected, true)
    assert.equal(contra.entry.version, 2)
    assert.equal(contra.entry.previousValues.length, 1)
    assert.equal(contra.entry.previousValues[0].value, 'São Paulo')

    // 3. TTL expiration
    await mem.upsertSemanticKnowledge({ key: 'nota_temporaria', value: 'Ligar cafeteira às 7h', ttlSeconds: 1 })
    const futureMs = Date.now() + 5_000
    const searchExpired = await mem.searchContextualMemory('cafeteira', { nowMs: futureMs })
    assert.equal(searchExpired.length, 0)
    const purged = await mem.purgeExpired(futureMs)
    assert.equal(purged.removed, 1)

    // 4. Local document indexing & contextual retrieval
    const idxRes = await mem.indexLocalDocument({
      docId: 'guia_arquitetura',
      title: 'Guia de Arquitetura JARVIS',
      content: 'O JARVIS utiliza ExecutionPolicyLayer R0-R4 e Home Assistant local.',
      tags: ['arquitetura', 'seguranca'],
    })
    assert.equal(idxRes.indexed, true)
    const found = await mem.searchContextualMemory('ExecutionPolicyLayer Home Assistant')
    assert.ok(found.some((r) => r.layer === 'document' && r.key === 'guia_arquitetura'))

    // 5. Short-term memory & rolling auto-summary
    for (let i = 1; i <= 15; i += 1) {
      await mem.addShortTermTurn('sess-1', { role: i % 2 ? 'user' : 'assistant', text: `Mensagem de contexto número ${i}` })
    }
    const st = mem.getShortTermContext('sess-1')
    assert.equal(st.turns.length, 12)
    assert.ok(typeof st.summary === 'string' && st.summary.length > 0)

    // 6. User correction & deletion require explicit authorization
    await assert.rejects(() => mem.deleteSemanticKnowledge('cidade_usuario', { userAuthorized: false }), /ApprovalRequired/)
    const corrected = await mem.correctSemanticKnowledge('cidade_usuario', 'Florianópolis', { userAuthorized: true })
    assert.equal(corrected.entry.value, 'Florianópolis')

    // 7. Concurrent writes (Windows EPERM regression check)
    await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        mem.upsertSemanticKnowledge({ key: `concurrent_key_${i}`, value: `valor_${i}` }),
      ),
    )

    // 8. Persistence after restart (new instance reading same directory)
    const reloaded = new AdaptiveLearningEngine({ storageDir: tmpDir })
    const afterReload = await reloaded.searchContextualMemory('Florianópolis')
    assert.ok(afterReload.some((r) => r.key === 'cidade_usuario' && r.text === 'Florianópolis'))

    const del = await reloaded.deleteSemanticKnowledge('cidade_usuario', { userAuthorized: true })
    assert.equal(del.deleted, true)
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true })
  }
})

test('[SIMULATED] PlannerEngine plans "prepare minha casa para dormir", enforces R2/R3/wake-word security, verifies post-execution state, and supports interrupt/resume', async () => {
  // Simulated home state map (ZERO real home devices touched)
  const entityStates = new Map([
    ['light.sala', { entity_id: 'light.sala', state: 'on', attributes: { friendly_name: 'Luz da Sala' } }],
    ['switch.tomada_tv', { entity_id: 'switch.tomada_tv', state: 'on', attributes: { friendly_name: 'Tomada TV', device_class: 'outlet' } }],
    ['lock.porta_frente', { entity_id: 'lock.porta_frente', state: 'unlocked', attributes: { friendly_name: 'Porta da Frente' } }],
  ])

  let simulateStuckPlug = false
  const fetchImpl = async (url, options = {}) => {
    const parsed = new URL(url)
    const method = options.method || 'GET'
    if (method === 'GET' && parsed.pathname === '/api/states') {
      return { ok: true, status: 200, text: async () => JSON.stringify([...entityStates.values()]) }
    }
    if (method === 'GET' && parsed.pathname.startsWith('/api/states/')) {
      const id = decodeURIComponent(parsed.pathname.replace('/api/states/', ''))
      const ent = entityStates.get(id)
      return ent
        ? { ok: true, status: 200, text: async () => JSON.stringify(ent) }
        : { ok: false, status: 404, text: async () => '{}' }
    }
    if (method === 'POST' && parsed.pathname.startsWith('/api/services/')) {
      const body = JSON.parse(options.body || '{}')
      const ent = entityStates.get(body.entity_id)
      if (ent) {
        if (parsed.pathname.endsWith('/turn_off') && !(simulateStuckPlug && body.entity_id === 'switch.tomada_tv')) {
          ent.state = 'off'
        }
        if (parsed.pathname.endsWith('/lock')) {
          ent.state = 'locked'
        }
      }
      return { ok: true, status: 200, text: async () => JSON.stringify(ent ? [ent] : []) }
    }
    return { ok: false, status: 404, text: async () => '{}' }
  }

  const policyLayer = new ExecutionPolicyLayer()
  const haAdapter = new HomeAssistantAdapter({
    baseUrl: 'http://127.0.0.1:8123',
    token: 'mock-ha-token',
    fetchImpl,
    policyLayer,
  })
  const presentationEngine = new MultimodalPresentationEngine()
  const planner = new PlannerEngine({ policyLayer, homeAssistantAdapter: haAdapter, presentationEngine })

  // R4 destructive goal blocked immediately
  const r4 = await planner.createPlan('format c: e apagar tudo')
  assert.equal(r4.ok, false)
  assert.equal(r4.blocked, true)

  // Build sleep mode plan
  const created = await planner.createPlan('JARVIS, prepare minha casa para dormir')
  assert.equal(created.ok, true)
  assert.equal(created.plan.workflowType, 'home_sleep_routine')
  assert.equal(created.plan.steps.length, 3)
  assert.equal(created.plan.requiresConfirmation, true)
  assert.equal(created.plan.requiresAdditionalAuth, true)

  // 1. Wake word NEVER authorizes execution even if flags are passed
  const wakeAttempt = await planner.executePlan(created.plan.planId, {
    userAuthorized: true,
    additionalAuthConfirmed: true,
    triggeredByWakeWord: true,
  })
  assert.equal(wakeAttempt.ok, false)
  assert.equal(wakeAttempt.executedCount, 0)
  assert.equal(wakeAttempt.skippedUnauthorized, 3)

  // 2. Partial authorization (R2 yes, R3 no) + simulate stuck plug (API 200 but state stays 'on' -> UNVERIFIED!)
  simulateStuckPlug = true
  const partialRun = await planner.resumePlan(created.plan.planId, {
    userAuthorized: true,
    additionalAuthConfirmed: false,
  })
  assert.equal(partialRun.verifiedCount, 1) // light.sala verified off
  assert.equal(partialRun.failedCount, 1) // switch.tomada_tv API 200 but stayed 'on' -> UNVERIFIED
  assert.equal(partialRun.skippedUnauthorized, 1) // lock.porta_frente awaits R3
  assert.equal(entityStates.get('light.sala').state, 'off')
  assert.equal(entityStates.get('lock.porta_frente').state, 'unlocked')

  // 3. Full authorization executes remaining R3 lock and verifies state === 'locked'
  const r3Run = await planner.resumePlan(created.plan.planId, {
    userAuthorized: true,
    additionalAuthConfirmed: true,
  })
  assert.equal(entityStates.get('lock.porta_frente').state, 'locked')
  assert.ok(r3Run.verifiedCount >= 1)

  // 4. AbortSignal interruption
  const ac = new AbortController()
  ac.abort()
  const pcPlan = await planner.createPlan('verifique meu computador')
  const interrupted = await planner.executePlan(pcPlan.plan.planId, { signal: ac.signal })
  assert.equal(interrupted.interrupted, true)
  assert.equal(interrupted.status, 'INTERRUPTED')

  // Multimodal card was emitted
  assert.ok(presentationEngine.getRecentCards().length >= 1)
})

test('[SIMULATED] Specialized Agents enforce non-escalation and GET /api/operations/overview returns live telemetry', async () => {
  const coordinator = new JarvisAgentCoordinator()
  const agents = coordinator.listAgents()
  assert.ok(agents.length >= 13)

  // Non-escalation: R0 Research agent CANNOT delegate to R2 Home or Productivity agent
  const blocked = coordinator.canDelegate(SPECIALIZED_AGENT_TYPES.RESEARCH, SPECIALIZED_AGENT_TYPES.PRODUCTIVITY)
  assert.equal(blocked.allowed, false)
  assert.match(blocked.reason, /Escalada de privilégio bloqueada/i)

  // Allowed delegation: R2 Planner CAN delegate to R0 Security agent
  const allowed = coordinator.canDelegate(SPECIALIZED_AGENT_TYPES.PLANNER, SPECIALIZED_AGENT_TYPES.SECURITY)
  assert.equal(allowed.allowed, true)

  // HTTP /api/operations/overview
  const services = new JarvisRuntimeServices()
  let statusCode = 0
  let body = ''
  const res = {
    writeHead: (code) => { statusCode = code },
    end: (chunk) => { body = String(chunk || '') },
  }
  await handleJarvisApiRoute(
    { method: 'GET', url: '/api/operations/overview' },
    res,
    {},
    { getOrCreateRuntimeServices: () => services },
  )
  assert.equal(statusCode, 200)
  const data = JSON.parse(body)
  assert.equal(data.ok, true)
  assert.ok(data.agents.total >= 13)
  assert.ok(data.capabilities.total >= 400)
  assert.ok(data.hardware.cpus >= 1)
})
