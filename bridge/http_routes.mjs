/**
 * JARVIS 4.0 — Modular HTTP API Routes for Evolution Review, Memory & Offline Telemetry.
 *
 * Mounted inside bridge/server.mjs behind hostAllowed() and originAllowed() gates.
 */

import os from 'node:os'
import { AGENT_SPECIFICATIONS } from './agent/specialized_agents.mjs'

async function readJsonBody(req, maxBytes = 64 * 1024) {
  let body = ''
  for await (const chunk of req) {
    body += chunk
    if (body.length > maxBytes) {
      req.destroy()
      const err = new RangeError('body too large')
      err.status = 413
      throw err
    }
  }
  if (!body.trim()) return {}
  try {
    return JSON.parse(body)
  } catch {
    const err = new SyntaxError('invalid json')
    err.status = 400
    throw err
  }
}

export async function handleJarvisApiRoute(
  req,
  res,
  cors,
  {
    getOrCreateProviderRouter,
    getOrCreateRuntimeServices,
    getSharedMemoryCore,
    logger,
  },
) {
  const parsed = new URL(req.url || '/', 'http://127.0.0.1')
  const pathname = parsed.pathname

  if (req.method === 'GET' && (pathname === '/status' || pathname === '/api/providers')) {
    const router = getOrCreateProviderRouter()
    const st = await router.getStatus()
    const cloudOnline = Boolean(st?.gemini?.available || st?.openrouter?.available || st?.groq?.available)
    const ollamaOnline = Boolean(st?.ollama?.available)
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ...st, offlineMode: !cloudOnline && ollamaOnline }, null, 2))
  }

  if (req.method === 'GET' && pathname === '/api/evolution') {
    const services = getOrCreateRuntimeServices()
    const router = getOrCreateProviderRouter()
    const providers = await router.getStatus().catch(() => ({}))
    const cloudOnline = Boolean(providers?.gemini?.available || providers?.openrouter?.available || providers?.groq?.available)
    const ollamaOnline = Boolean(providers?.ollama?.available)
    const telemetry = services.getTelemetry()
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({
      ...telemetry,
      providers,
      offlineMode: !cloudOnline && ollamaOnline,
    }, null, 2))
  }

  const sandboxMatch = /^\/api\/evolution\/sandbox\/([a-zA-Z0-9_-]{4,128})(?:\/(approve|discard))?$/.exec(pathname)
  if (sandboxMatch) {
    const sandboxId = sandboxMatch[1]
    const action = sandboxMatch[2] || null
    const services = getOrCreateRuntimeServices()

    try {
      if (req.method === 'GET' && !action) {
        const bundle = await services.sandboxManager.buildPatchReviewBundle(sandboxId)
        res.writeHead(200, { ...cors, 'content-type': 'application/json' })
        return res.end(JSON.stringify(bundle))
      }

      if (req.method === 'POST' && action === 'approve') {
        const body = await readJsonBody(req)
        const result = await services.sandboxManager.applyApprovedProposalToBranch({
          sandboxId,
          userApproved: body?.userApproved === true,
        })
        logger?.info('evolution_proposal_applied', { sandboxId, branchName: result.branchName })
        res.writeHead(200, { ...cors, 'content-type': 'application/json' })
        return res.end(JSON.stringify(result))
      }

      if (req.method === 'POST' && action === 'discard') {
        const result = await services.sandboxManager.discardSandbox(sandboxId)
        logger?.info('evolution_sandbox_discarded', { sandboxId, success: result.success })
        res.writeHead(200, { ...cors, 'content-type': 'application/json' })
        return res.end(JSON.stringify(result))
      }
    } catch (err) {
      const status = err?.status || (/ApprovalRequired|SecurityViolation/.test(err?.message || '') ? 403 : 400)
      res.writeHead(status, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
    }
  }

  if (req.method === 'GET' && pathname === '/api/capabilities/summary') {
    const services = getOrCreateRuntimeServices()
    const summary = services.capabilityRegistry.getSummary()
    const homeAssistant = await services.homeAssistantAdapter.getDiagnostics().catch((err) => ({
      ok: false,
      configured: false,
      error: String(err?.message || err),
    }))
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, ...summary, homeAssistant }, null, 2))
  }

  if (req.method === 'GET' && pathname === '/api/capabilities') {
    const services = getOrCreateRuntimeServices()
    const moduleIdRaw = parsed.searchParams.get('moduleId')
    const moduleId = moduleIdRaw ? Number(moduleIdRaw) : undefined
    const status = parsed.searchParams.get('status') || undefined
    const search = parsed.searchParams.get('search') || undefined
    const executableOnly = parsed.searchParams.get('executableOnly') === 'true'
    const limit = Math.min(400, Math.max(1, Number(parsed.searchParams.get('limit')) || 100))
    const offset = Math.max(0, Number(parsed.searchParams.get('offset')) || 0)

    const result = services.capabilityRegistry.list({
      moduleId: Number.isFinite(moduleId) ? moduleId : undefined,
      status,
      search,
      executableOnly,
      limit,
      offset,
    })
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, ...result }))
  }

  if (req.method === 'GET' && pathname === '/api/home-assistant/diagnostics') {
    const services = getOrCreateRuntimeServices()
    const diag = await services.homeAssistantAdapter.getDiagnostics().catch((err) => ({
      ok: false,
      configured: false,
      error: String(err?.message || err),
    }))
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, ...diag }, null, 2))
  }

  if (req.method === 'GET' && pathname === '/api/multimodal/cards') {
    const services = getOrCreateRuntimeServices()
    const limit = Math.min(30, Math.max(1, Number(parsed.searchParams.get('limit')) || 15))
    const cards = services.presentationEngine.getRecentCards({ limit })
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify({ ok: true, total: cards.length, cards }))
  }

  if (req.method === 'GET' && pathname === '/api/operations/overview') {
    const services = getOrCreateRuntimeServices()
    const router = typeof getOrCreateProviderRouter === 'function' ? getOrCreateProviderRouter() : null
    const providers = router ? await router.getStatus().catch(() => ({})) : {}
    const haDiag = await services.homeAssistantAdapter.getDiagnostics().catch(() => ({ ok: false, configured: false, code: 'UNAVAILABLE' }))
    const memorySummary = await services.learningEngine.getSummary().catch(() => null)
    const capSummary = services.capabilityRegistry.getSummary()
    const plans = services.plannerEngine ? services.plannerEngine.listPlans({ limit: 10 }) : []
    const ipwSnapshot = services.ipwTelemetry ? await services.ipwTelemetry.getSnapshot().catch(() => null) : null
    const knowledgeSummary = services.knowledgeStore ? services.knowledgeStore.getSummary() : null
    const securityMetrics = services.policyLayer?.getSecurityMetrics ? services.policyLayer.getSecurityMetrics() : null
    const agents = Object.values(AGENT_SPECIFICATIONS).map((a) => ({
      id: a.id,
      name: a.name,
      preferredModel: a.preferredModel,
      maxRiskTier: a.maxRiskTier ?? 2,
      toolsCount: a.relevantTools.length,
    }))

    const overview = {
      ok: true,
      brain: {
        providers,
        skillsCount: services.skillsEngine.skills.size,
      },
      memory: memorySummary,
      agents: { total: agents.length, items: agents },
      homeAssistant: {
        configured: Boolean(haDiag.configured),
        reachable: Boolean(haDiag.reachable),
        code: haDiag.code || 'UNKNOWN',
        supportedDomainsCount: haDiag.supportedDomainsCount ?? 17,
        cachedEntitiesCount: haDiag.cache?.entitiesCached ?? 0,
      },
      workflows: {
        total: plans.length,
        items: plans.map((p) => ({
          planId: p.planId,
          goal: p.goal,
          status: p.status,
          stepsCount: p.steps.length,
          updatedAt: p.updatedAt,
        })),
      },
      hardware: {
        platform: os.platform(),
        cpus: os.cpus().length,
        totalRamMB: Math.round(os.totalmem() / (1024 * 1024)),
        freeRamMB: Math.round(os.freemem() / (1024 * 1024)),
      },
      security: {
        recentAuditEvents: services.policyLayer.recentAuditEntries.length,
        recentAlerts: services.recentAlerts.slice(-5),
        informationFlow: securityMetrics?.informationFlow || null,
      },
      ipwTelemetry: ipwSnapshot,
      knowledgeStore: knowledgeSummary,
      capabilities: {
        total: capSummary.total,
        executableNowCount: capSummary.executableNowCount,
        byStatus: capSummary.byStatus,
      },
      generatedAt: new Date().toISOString(),
    }
    res.writeHead(200, { ...cors, 'content-type': 'application/json' })
    return res.end(JSON.stringify(overview))
  }

  if (pathname === '/api/memory' && req.method === 'GET') {
    const workspace = (parsed.searchParams.get('workspace') || 'personal').trim().toLowerCase()
    try {
      const core = getSharedMemoryCore()
      const data = await core.invoke('memory_list', { workspace, min_importance: 1, limit: 50 })
      res.writeHead(200, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: true, workspace, ...data }))
    } catch (err) {
      res.writeHead(400, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
    }
  }

  if (pathname === '/api/memory/delete' && req.method === 'POST') {
    try {
      const body = await readJsonBody(req)
      const core = getSharedMemoryCore()
      const data = await core.invoke('memory_delete', {
        key: String(body?.key || ''),
        workspace: String(body?.workspace || 'personal'),
        ...(body?.approval_token ? { approval_token: String(body.approval_token) } : {}),
      })
      res.writeHead(200, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: Boolean(data?.success), ...data }))
    } catch (err) {
      const status = err?.status || 400
      res.writeHead(status, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
    }
  }

  if (req.method === 'POST' && pathname === '/api/digest/morning') {
    const services = getOrCreateRuntimeServices()
    try {
      const digest = await services.morningDigest.generateDigest()
      res.writeHead(200, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: true, ...digest }))
    } catch (err) {
      res.writeHead(500, { ...cors, 'content-type': 'application/json' })
      return res.end(JSON.stringify({ ok: false, error: String(err?.message || err) }))
    }
  }

  return false
}
