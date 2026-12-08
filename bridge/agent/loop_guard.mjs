/**
 * JARVIS 4.0 — Agent LoopGuard (Degenerate Tool-Calling Loop Detector).
 *
 * Adapted from open-jarvis/OpenJarvis (`src/openjarvis/agents/loop_guard.py`)
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 *
 * Features:
 *  1. Canonical SHA-256 hash tracking of (toolName, normalizedArguments)
 *  2. Sliding-window ping-pong cycle detection (A-B-A-B and A-B-C-A-B-C)
 *  3. Relaxed polling budget for status/monitoring tools
 *  4. Warn-before-block recovery hint so the LLM can self-correct before hard stop
 */

import { createHash } from 'node:crypto'

const DEFAULT_POLLING_TOOLS = new Set([
  'get_plan_status',
  'home_assistant_status',
  'get_system_resources',
  'get_local_ai_runtime',
  'list_autonomous_tasks',
  'get_execution_audit_log',
])

function canonicalizeValue(value) {
  if (value === null || typeof value !== 'object') {
    return value
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeValue)
  }
  const sortedKeys = Object.keys(value).sort()
  const out = {}
  for (const key of sortedKeys) {
    out[key] = canonicalizeValue(value[key])
  }
  return out
}

export function hashToolCall(toolName, rawArgs) {
  let normalized = rawArgs
  if (typeof rawArgs === 'string') {
    try {
      normalized = JSON.parse(rawArgs)
    } catch {
      normalized = rawArgs.trim()
    }
  }
  const canonical = JSON.stringify({
    tool: String(toolName || '').trim().toLowerCase(),
    args: canonicalizeValue(normalized ?? {}),
  })
  return createHash('sha256').update(canonical).digest('hex')
}

export class LoopGuard {
  constructor({
    enabled = true,
    maxIdenticalCalls = 3,
    pingPongWindow = 6,
    pollToolBudget = 6,
    warnBeforeBlock = true,
    pollingTools = DEFAULT_POLLING_TOOLS,
  } = {}) {
    this.enabled = Boolean(enabled)
    this.maxIdenticalCalls = Math.max(2, Number(maxIdenticalCalls) || 3)
    this.pingPongWindow = Math.max(4, Number(pingPongWindow) || 6)
    this.pollToolBudget = Math.max(3, Number(pollToolBudget) || 6)
    this.warnBeforeBlock = Boolean(warnBeforeBlock)
    this.pollingTools = new Set(pollingTools)

    this.callCounts = new Map()
    this.perToolCounts = new Map()
    this.toolSequence = []
    this.warnedKeys = new Set()
    this.stats = {
      checkedCalls: 0,
      warningsIssued: 0,
      blockedCalls: 0,
      identicalBlocks: 0,
      pingPongBlocks: 0,
      pollBudgetBlocks: 0,
    }
  }

  _detectPingPongCycle() {
    const seq = this.toolSequence
    const len = seq.length
    // Check period-2 (A-B-A-B) and period-3 (A-B-C-A-B-C)
    for (const period of [2, 3]) {
      const requiredLen = period * 2
      if (len < requiredLen) continue
      const tail = seq.slice(-requiredLen)
      const firstHalf = tail.slice(0, period)
      const secondHalf = tail.slice(period)
      const uniqueInCycle = new Set(firstHalf)
      if (uniqueInCycle.size < 2) continue
      if (firstHalf.every((item, idx) => item === secondHalf[idx])) {
        return {
          cycleKey: `cycle:${firstHalf.join('->')}`,
          pattern: firstHalf.join(' -> '),
        }
      }
    }
    return null
  }

  /**
   * Evaluates whether a tool call should proceed, emit a recovery warning, or be blocked.
   * @param {string} toolName
   * @param {unknown} args
   * @returns {{ blocked: boolean, warned: boolean, reason: string, callHash: string }}
   */
  checkCall(toolName, args = {}) {
    const cleanName = String(toolName || '').trim()
    const callHash = hashToolCall(cleanName, args)
    if (!this.enabled) {
      return { blocked: false, warned: false, reason: '', callHash }
    }

    this.stats.checkedCalls += 1
    const isPollingTool = this.pollingTools.has(cleanName)

    const identicalCount = (this.callCounts.get(callHash) || 0) + 1
    this.callCounts.set(callHash, identicalCount)

    const toolTotal = (this.perToolCounts.get(cleanName) || 0) + 1
    this.perToolCounts.set(cleanName, toolTotal)

    this.toolSequence.push(cleanName)
    if (this.toolSequence.length > this.pingPongWindow * 2) {
      this.toolSequence.shift()
    }

    // 1. Polling tool budget check
    if (isPollingTool && toolTotal > this.pollToolBudget) {
      this.stats.blockedCalls += 1
      this.stats.pollBudgetBlocks += 1
      return {
        blocked: true,
        warned: false,
        reason: `Orçamento de polling excedido para '${cleanName}' (${toolTotal}/${this.pollToolBudget} chamadas). Consolide a resposta com os dados já obtidos.`,
        callHash,
      }
    }

    // 2. Identical (tool, args) hash check
    const effectiveIdenticalLimit = isPollingTool
      ? Math.max(this.maxIdenticalCalls + 1, this.pollToolBudget)
      : this.maxIdenticalCalls

    if (identicalCount >= effectiveIdenticalLimit) {
      const warnKey = `identical:${callHash}`
      if (this.warnBeforeBlock && !this.warnedKeys.has(warnKey) && identicalCount === effectiveIdenticalLimit) {
        this.warnedKeys.add(warnKey)
        this.stats.warningsIssued += 1
        return {
          blocked: false,
          warned: true,
          reason: `Aviso LoopGuard: chamada idêntica repetida (${identicalCount}x) para '${cleanName}'. Se repetir novamente com os mesmos argumentos, será bloqueada.`,
          callHash,
        }
      }

      this.stats.blockedCalls += 1
      this.stats.identicalBlocks += 1
      return {
        blocked: true,
        warned: false,
        reason: `LoopGuard bloqueou chamada idêntica repetida (${identicalCount}x) para '${cleanName}'. Use o resultado anterior ou mude a estratégia.`,
        callHash,
      }
    }

    // 3. Ping-pong cycle check (A -> B -> A -> B)
    const cycle = this._detectPingPongCycle()
    if (cycle) {
      if (this.warnBeforeBlock && !this.warnedKeys.has(cycle.cycleKey)) {
        this.warnedKeys.add(cycle.cycleKey)
        this.stats.warningsIssued += 1
        return {
          blocked: false,
          warned: true,
          reason: `Aviso LoopGuard: padrão cíclico detectado (${cycle.pattern}). Evite alternar indefinidamente entre as mesmas ferramentas.`,
          callHash,
        }
      }
      this.stats.blockedCalls += 1
      this.stats.pingPongBlocks += 1
      return {
        blocked: true,
        warned: false,
        reason: `LoopGuard bloqueou ciclo degenerado de ferramentas (${cycle.pattern}). Finalize a resposta com as evidências disponíveis.`,
        callHash,
      }
    }

    return { blocked: false, warned: false, reason: '', callHash }
  }

  reset() {
    this.callCounts.clear()
    this.perToolCounts.clear()
    this.toolSequence = []
    this.warnedKeys.clear()
  }

  getStats() {
    return { ...this.stats }
  }
}
