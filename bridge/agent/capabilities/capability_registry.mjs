/**
 * JARVIS 4.0 — Central Capability Registry (400 Capabilities across 20 Modules).
 *
 * Single source of truth for capability discovery, traceability, live dependency
 * verification, intent matching, and brain integration.
 */

import {
  CAPABILITY_MODULES,
  CAPABILITY_STATES,
  validateCapabilityEntry,
} from './capability_schema.mjs'
import { CapabilityMetrics } from './capability_metrics.mjs'

function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

export class CapabilityRegistry {
  constructor({ metrics = null } = {}) {
    this.capabilities = new Map()
    this.byNumber = new Map()
    this.metrics = metrics || new CapabilityMetrics()
    this._liveToolNames = new Set()
    this._availableDependencies = new Set()
  }

  register(rawEntry) {
    const entry = validateCapabilityEntry(rawEntry)
    if (this.capabilities.has(entry.id) || this.byNumber.has(entry.catalogNumber)) {
      throw new Error(`Capacidade duplicada: ${entry.id} (#${entry.catalogNumber}).`)
    }
    this.capabilities.set(entry.id, entry)
    this.byNumber.set(entry.catalogNumber, entry)
    return entry
  }

  registerMany(entries) {
    let count = 0
    for (const entry of entries) {
      this.register(entry)
      count += 1
    }
    return count
  }

  /**
   * Synchronizes the registry with live runtime tools and available dependencies.
   */
  syncRuntimeEnvironment({ toolNames = [], availableDependencies = [] } = {}) {
    this._liveToolNames = new Set(toolNames)
    this._availableDependencies = new Set(availableDependencies)
  }

  getById(id) {
    const entry = this.capabilities.get(id)
    return entry ? this._enrich(entry) : null
  }

  getByNumber(num) {
    const entry = this.byNumber.get(Number(num))
    return entry ? this._enrich(entry) : null
  }

  _enrich(entry) {
    const runtimeMetrics = this.metrics.get(entry.id)
    const missingTools = this._liveToolNames.size > 0
      ? entry.requiredTools.filter((t) => !this._liveToolNames.has(t))
      : []
    const missingDependencies = this._availableDependencies.size > 0
      ? entry.dependencies.filter((d) => !this._availableDependencies.has(d))
      : []

    const executableNow = (
      (entry.implementationStatus === CAPABILITY_STATES.TESTED ||
       entry.implementationStatus === CAPABILITY_STATES.IMPLEMENTED ||
       entry.implementationStatus === CAPABILITY_STATES.PARTIAL) &&
      entry.requiredTools.length > 0 &&
      missingTools.length === 0 &&
      missingDependencies.length === 0
    )

    return {
      ...entry,
      knownErrors: [...new Set([...entry.knownErrors, ...runtimeMetrics.knownErrors])],
      lastExecutionAt: runtimeMetrics.lastExecutionAt,
      totalExecutions: runtimeMetrics.totalExecutions,
      successRate: runtimeMetrics.successRate,
      avgExecutionMs: runtimeMetrics.avgExecutionMs,
      missingTools,
      missingDependencies,
      executableNow,
    }
  }

  list({
    moduleId = null,
    status = null,
    permissionLevel = null,
    executableOnly = false,
    search = '',
    limit = 1000,
    offset = 0,
  } = {}) {
    let items = [...this.capabilities.values()].map((e) => this._enrich(e))
    if (moduleId !== null && moduleId !== undefined) {
      items = items.filter((c) => c.moduleId === Number(moduleId))
    }
    if (status) {
      items = items.filter((c) => c.implementationStatus === String(status).toUpperCase())
    }
    if (permissionLevel) {
      items = items.filter((c) => c.permissionLevel === String(permissionLevel).toUpperCase())
    }
    if (executableOnly) {
      items = items.filter((c) => c.executableNow)
    }
    if (search && String(search).trim()) {
      const q = normalizeText(search)
      items = items.filter((c) =>
        normalizeText(`${c.id} ${c.catalogNumber} ${c.name} ${c.description} ${c.category} ${c.intent} ${c.keywords.join(' ')}`).includes(q),
      )
    }
    const total = items.length
    const start = Math.max(0, Number(offset) || 0)
    const end = start + Math.max(1, Math.min(Number(limit) || 1000, 1000))
    return { total, items: items.slice(start, end) }
  }

  /**
   * Matches natural-language requests to ranked capabilities.
   */
  findByIntent(utterance, { limit = 8 } = {}) {
    const norm = normalizeText(utterance)
    if (!norm) return []
    const tokens = new Set(norm.split(/[^a-z0-9]+/).filter((t) => t.length > 2))

    const scored = []
    for (const entry of this.capabilities.values()) {
      let score = 0
      for (const kw of entry.keywords) {
        const nkw = normalizeText(kw)
        if (!nkw) continue
        if (norm.includes(nkw)) score += nkw.includes(' ') ? 5 : 3
        else if (tokens.has(nkw)) score += 2
      }
      const normName = normalizeText(entry.name)
      for (const tok of tokens) {
        if (normName.includes(tok)) score += 1
      }
      if (score > 0) {
        const enriched = this._enrich(entry)
        // Prefer tested/implemented capabilities slightly on ties
        const readinessBoost = enriched.implementationStatus === 'TESTED' ? 0.5 : enriched.implementationStatus === 'IMPLEMENTED' ? 0.3 : 0
        scored.push({ ...enriched, matchScore: Number((score + readinessBoost).toFixed(2)) })
      }
    }

    return scored
      .sort((a, b) => (b.matchScore - a.matchScore) || (a.catalogNumber - b.catalogNumber))
      .slice(0, Math.max(1, Math.min(limit, 30)))
  }

  getSummary() {
    const all = [...this.capabilities.values()].map((e) => this._enrich(e))
    const byStatus = {
      TESTED: 0,
      IMPLEMENTED: 0,
      PARTIAL: 0,
      IN_DEVELOPMENT: 0,
      PLANNED: 0,
      BLOCKED: 0,
      FAILED: 0,
    }
    const byValidation = {
      VERIFIED: 0,
      UNVERIFIABLE: 0,
      BLOCKED: 0,
      FAILED: 0,
      NOT_TESTED: 0,
    }
    let executableNowCount = 0
    for (const cap of all) {
      byStatus[cap.implementationStatus] = (byStatus[cap.implementationStatus] || 0) + 1
      byValidation[cap.validationStatus] = (byValidation[cap.validationStatus] || 0) + 1
      if (cap.executableNow) executableNowCount += 1
    }

    const modules = CAPABILITY_MODULES.map((m) => {
      const modCaps = all.filter((c) => c.moduleId === m.id)
      return {
        moduleId: m.id,
        key: m.key,
        name: m.name,
        range: m.range,
        priority: m.priority || 'P2',
        total: modCaps.length,
        tested: modCaps.filter((c) => c.implementationStatus === 'TESTED').length,
        implemented: modCaps.filter((c) => c.implementationStatus === 'IMPLEMENTED').length,
        partial: modCaps.filter((c) => c.implementationStatus === 'PARTIAL').length,
        planned: modCaps.filter((c) => c.implementationStatus === 'PLANNED').length,
        blocked: modCaps.filter((c) => c.implementationStatus === 'BLOCKED').length,
        failed: modCaps.filter((c) => c.implementationStatus === 'FAILED').length,
        executableNow: modCaps.filter((c) => c.executableNow).length,
      }
    })

    const total = all.length
    const functionalCount = byStatus.TESTED + byStatus.IMPLEMENTED
    return {
      total,
      byStatus,
      byValidation,
      executableNowCount,
      functionalCoveragePercent: total > 0 ? Number(((functionalCount / total) * 100).toFixed(1)) : 0,
      testedCoveragePercent: total > 0 ? Number(((byStatus.TESTED / total) * 100).toFixed(1)) : 0,
      modules,
      generatedAt: new Date().toISOString(),
    }
  }
}
