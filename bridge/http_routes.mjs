/**
 * JARVIS 4.0 — Modular HTTP API Routes for Evolution Review, Memory & Offline Telemetry.
 *
 * Mounted inside bridge/server.mjs behind hostAllowed() and originAllowed() gates.
 */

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

  return false
}
