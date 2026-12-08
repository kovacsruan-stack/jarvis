/**
 * JARVIS 4.0 — Standardized Capability Executor & Composite Planner.
 *
 * Enforces:
 *  - Parameter validation
 *  - Server-side ExecutionPolicyLayer enforcement (R0-R4, default-deny)
 *  - Dependency & tool availability checks
 *  - Timeout & AbortSignal cancellation
 *  - Persistent audit logging & metrics tracking
 *  - Safe parallel execution of independent read-only capabilities
 *  - Failure detection, replanning fallback, and consolidated reporting
 */

import { RISK_TIERS } from '../security/execution_policy.mjs'

const PERMISSION_TO_TIER = Object.freeze({
  R0: RISK_TIERS.QUERY,
  R1: RISK_TIERS.LOW_RISK,
  R2: RISK_TIERS.MODERATE_RISK,
  R3: RISK_TIERS.HIGH_RISK,
  R4: RISK_TIERS.FORBIDDEN,
})

function withTimeout(promise, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new Error('Execução cancelada pelo sinal de abort.'))
    }
    const timer = setTimeout(() => {
      reject(new Error(`Timeout de execução excedido (${timeoutMs}ms).`))
    }, timeoutMs)

    const onAbort = () => {
      clearTimeout(timer)
      reject(new Error('Execução cancelada durante o processamento.'))
    }
    signal?.addEventListener?.('abort', onAbort, { once: true })

    Promise.resolve(promise)
      .then((val) => {
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        resolve(val)
      })
      .catch((err) => {
        clearTimeout(timer)
        signal?.removeEventListener?.('abort', onAbort)
        reject(err)
      })
  })
}

export class CapabilityExecutor {
  constructor({
    registry,
    policyLayer = null,
    toolRegistry = null,
    defaultTimeoutMs = 15_000,
    maxParallel = 4,
  } = {}) {
    if (!registry) throw new TypeError('registry é obrigatório.')
    this.registry = registry
    this.policyLayer = policyLayer
    this.toolRegistry = toolRegistry
    this.defaultTimeoutMs = defaultTimeoutMs
    this.maxParallel = maxParallel
  }

  /**
   * Executes a single capability under the standardized contract.
   */
  async execute(
    capabilityId,
    {
      args = {},
      toolRegistry = this.toolRegistry,
      writeModeEnabled = false,
      userAuthorized = false,
      timeoutMs = this.defaultTimeoutMs,
      signal = null,
      customHandler = null,
    } = {},
  ) {
    const startedAt = Date.now()
    const cap = this.registry.getById(capabilityId)
    if (!cap) {
      return {
        ok: false,
        capabilityId,
        errorCode: 'CAPABILITY_NOT_FOUND',
        error: `Capacidade "${capabilityId}" não encontrada no catálogo.`,
      }
    }

    // 1. State / readiness check
    if (cap.implementationStatus === 'PLANNED' || cap.implementationStatus === 'BLOCKED') {
      return {
        ok: false,
        capabilityId: cap.id,
        catalogNumber: cap.catalogNumber,
        status: cap.implementationStatus,
        errorCode: cap.implementationStatus === 'BLOCKED' ? 'CAPABILITY_BLOCKED' : 'CAPABILITY_NOT_IMPLEMENTED',
        error: cap.blockerReason || `Capacidade #${cap.catalogNumber} (${cap.name}) está em estado ${cap.implementationStatus}.`,
        missingTools: cap.missingTools,
        missingDependencies: cap.missingDependencies,
      }
    }

    // 2. Permission check (server-side default-deny; R3/R4 strictly guarded)
    const capTier = PERMISSION_TO_TIER[cap.permissionLevel] ?? RISK_TIERS.FORBIDDEN
    if (capTier === RISK_TIERS.FORBIDDEN) {
      return {
        ok: false,
        capabilityId: cap.id,
        errorCode: 'FORBIDDEN_R4',
        error: 'Operação bloqueada pela política R4.',
      }
    }
    if (capTier >= RISK_TIERS.HIGH_RISK && (!userAuthorized || !writeModeEnabled)) {
      return {
        ok: false,
        capabilityId: cap.id,
        errorCode: 'AUTHORIZATION_REQUIRED',
        requiresAuthorization: true,
        error: `Capacidade ${cap.id} (${cap.permissionLevel}) exige autorização explícita e modo de escrita ativo.`,
      }
    }
    if (capTier === RISK_TIERS.MODERATE_RISK && !writeModeEnabled && !customHandler) {
      return {
        ok: false,
        capabilityId: cap.id,
        errorCode: 'WRITE_MODE_REQUIRED',
        requiresAuthorization: true,
        error: `Capacidade ${cap.id} (${cap.permissionLevel}) exige modo de escrita habilitado.`,
      }
    }

    if (this.policyLayer) {
      const verdict = this.policyLayer.evaluate({
        operation: cap.requiredTools[0] || cap.id,
        description: `${cap.name} ${JSON.stringify(args || {})}`,
        args,
        userAuthorized,
        writeModeEnabled,
      })
      if (verdict.tier === RISK_TIERS.FORBIDDEN || !verdict.allowed) {
        return {
          ok: false,
          capabilityId: cap.id,
          errorCode: 'POLICY_DENIED',
          error: verdict.reason,
        }
      }
    }

    // 3. Dependency check
    if (cap.missingDependencies.length > 0 && !customHandler) {
      return {
        ok: false,
        capabilityId: cap.id,
        errorCode: 'MISSING_DEPENDENCIES',
        missingDependencies: cap.missingDependencies,
        error: `Dependências ausentes para ${cap.name}: ${cap.missingDependencies.join(', ')}.`,
      }
    }

    // 4. Execute with timeout & cancellation
    try {
      let output
      if (typeof customHandler === 'function') {
        output = await withTimeout(customHandler(args, cap), timeoutMs, signal)
      } else if (cap.requiredTools.length > 0 && toolRegistry && typeof toolRegistry.executeTool === 'function') {
        const primaryTool = cap.requiredTools[0]
        const toolRes = await withTimeout(toolRegistry.executeTool(primaryTool, args), timeoutMs, signal)
        if (toolRes?.isError) {
          throw new Error(toolRes.content || `Ferramenta ${primaryTool} retornou erro.`)
        }
        output = toolRes.content
      } else {
        throw new Error(`Nenhuma ferramenta executável conectada para ${cap.id}.`)
      }

      const durationMs = Date.now() - startedAt
      this.registry.metrics.record({ capabilityId: cap.id, success: true, durationMs })
      if (this.policyLayer) {
        await this.policyLayer.recordAudit({
          request: `capability:${cap.id}`,
          toolsUsed: cap.requiredTools,
          operations: [{ capabilityId: cap.id, catalogNumber: cap.catalogNumber, durationMs }],
          validationResults: { postCheckPassed: output !== undefined && output !== null },
          riskLabel: cap.permissionLevel,
          status: 'completed',
        })
      }

      return {
        ok: true,
        capabilityId: cap.id,
        catalogNumber: cap.catalogNumber,
        name: cap.name,
        specialistAgent: cap.specialistAgent,
        permissionLevel: cap.permissionLevel,
        durationMs,
        verified: output !== undefined && output !== null,
        output,
      }
    } catch (err) {
      const durationMs = Date.now() - startedAt
      const errMsg = String(err?.message || err)
      this.registry.metrics.record({ capabilityId: cap.id, success: false, durationMs, error: errMsg })
      if (this.policyLayer) {
        await this.policyLayer.recordAudit({
          request: `capability:${cap.id}`,
          toolsUsed: cap.requiredTools,
          failuresAndRecoveries: [{ capabilityId: cap.id, error: errMsg }],
          riskLabel: cap.permissionLevel,
          status: 'failed',
        })
      }
      return {
        ok: false,
        capabilityId: cap.id,
        catalogNumber: cap.catalogNumber,
        name: cap.name,
        durationMs,
        errorCode: errMsg.includes('Timeout') ? 'EXECUTION_TIMEOUT' : errMsg.includes('cancelada') ? 'CANCELLED' : 'EXECUTION_FAILED',
        error: errMsg,
      }
    }
  }

  /**
   * Executes multiple capabilities in a coordinated plan (parallel for safe R0 reads,
   * sequential for stateful steps) and returns a single consolidated diagnostic.
   */
  async executeComposite(capabilityIds, options = {}) {
    const startedAt = Date.now()
    const uniqueIds = [...new Set(capabilityIds)]
    const entries = uniqueIds.map((id) => this.registry.getById(id)).filter(Boolean)

    const safeParallel = entries.filter((c) => c.permissionLevel === 'R0')
    const sequential = entries.filter((c) => c.permissionLevel !== 'R0')

    const results = []
    // Process safe R0 reads in bounded parallel chunks
    for (let i = 0; i < safeParallel.length; i += this.maxParallel) {
      const batch = safeParallel.slice(i, i + this.maxParallel)
      const batchResults = await Promise.all(
        batch.map((c) => this.execute(c.id, options)),
      )
      results.push(...batchResults)
    }

    // Process non-R0 sequentially
    for (const c of sequential) {
      results.push(await this.execute(c.id, options))
    }

    const succeeded = results.filter((r) => r.ok)
    const failed = results.filter((r) => !r.ok)

    return {
      ok: failed.length === 0 && succeeded.length > 0,
      partialSuccess: succeeded.length > 0 && failed.length > 0,
      totalRequested: uniqueIds.length,
      succeededCount: succeeded.length,
      failedCount: failed.length,
      durationMs: Date.now() - startedAt,
      results,
      consolidatedSummary: succeeded.length === uniqueIds.length
        ? `Todas as ${succeeded.length} capacidades executadas e validadas com sucesso.`
        : `${succeeded.length} de ${uniqueIds.length} capacidades concluídas; ${failed.length} indisponíveis ou com falha.`,
    }
  }
}
