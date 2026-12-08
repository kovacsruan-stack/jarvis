/**
 * JARVIS 4.0 — Capability Execution Metrics Tracker.
 */

import { redactLogValue } from '../../logger.mjs'

export class CapabilityMetrics {
  constructor() {
    this.stats = new Map()
  }

  _ensure(capId) {
    if (!this.stats.has(capId)) {
      this.stats.set(capId, {
        totalExecutions: 0,
        successCount: 0,
        failureCount: 0,
        totalDurationMs: 0,
        lastExecutionAt: null,
        knownErrors: [],
      })
    }
    return this.stats.get(capId)
  }

  record({ capabilityId, success, durationMs = 0, error = null }) {
    const rec = this._ensure(capabilityId)
    rec.totalExecutions += 1
    if (success) rec.successCount += 1
    else rec.failureCount += 1
    rec.totalDurationMs += Math.max(0, Number(durationMs) || 0)
    rec.lastExecutionAt = new Date().toISOString()

    if (error) {
      const cleanErr = redactLogValue(String(error).slice(0, 180))
      if (!rec.knownErrors.includes(cleanErr)) {
        rec.knownErrors.push(cleanErr)
        if (rec.knownErrors.length > 5) rec.knownErrors.shift()
      }
    }
    return this.get(capabilityId)
  }

  get(capabilityId) {
    const rec = this.stats.get(capabilityId)
    if (!rec) {
      return {
        totalExecutions: 0,
        successCount: 0,
        failureCount: 0,
        successRate: null,
        avgExecutionMs: null,
        lastExecutionAt: null,
        knownErrors: [],
      }
    }
    return {
      totalExecutions: rec.totalExecutions,
      successCount: rec.successCount,
      failureCount: rec.failureCount,
      successRate: rec.totalExecutions > 0
        ? Number((rec.successCount / rec.totalExecutions).toFixed(4))
        : null,
      avgExecutionMs: rec.totalExecutions > 0
        ? Number((rec.totalDurationMs / rec.totalExecutions).toFixed(2))
        : null,
      lastExecutionAt: rec.lastExecutionAt,
      knownErrors: [...rec.knownErrors],
    }
  }
}
