/**
 * JARVIS 4.0 — Intelligence Per Watt (IPW) Telemetry & Cloud Cost Savings Tracker.
 *
 * Adapted from open-jarvis/OpenJarvis:
 *  - `src/openjarvis/telemetry/{efficiency,energy_nvidia}.py`
 *  - `src/openjarvis/server/savings.py`
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 */

import { execFile } from 'node:child_process'
import os from 'node:os'

// Reference frontier cloud pricing ($3.00 / 1M input, $15.00 / 1M output) to quantify $0.00 local/free savings
const CLOUD_INPUT_USD_PER_1M = 3.0
const CLOUD_OUTPUT_USD_PER_1M = 15.0

export function estimateModelFlopsPerToken(paramCountB = 1.7, activeParamsB = null) {
  const active = typeof activeParamsB === 'number' && activeParamsB > 0 ? activeParamsB : paramCountB
  return 2.0 * active * 1e9
}

export function computeInferenceEfficiency({
  tokensGenerated = 0,
  durationMs = 0,
  powerWatts = 28,
  paramCountB = 1.7,
} = {}) {
  const durationSec = Math.max(0.001, Number(durationMs) / 1000)
  const watts = Math.max(5, Number(powerWatts) || 28)
  const joules = watts * durationSec
  const tokensPerSec = tokensGenerated > 0 ? tokensGenerated / durationSec : 0
  const ipj = joules > 0 ? tokensGenerated / joules : 0
  const totalFlops = tokensGenerated * estimateModelFlopsPerToken(paramCountB)

  return {
    tokensGenerated,
    durationMs: Math.round(durationMs),
    tokensPerSec: Number(tokensPerSec.toFixed(2)),
    powerWatts: Number(watts.toFixed(2)),
    energyJoules: Number(joules.toFixed(3)),
    intelligencePerJoule: Number(ipj.toFixed(4)),
    estimatedGflops: Number((totalFlops / 1e9).toFixed(2)),
  }
}

export class IntelligencePerWattTelemetry {
  constructor({ gpuCacheTtlMs = 15_000 } = {}) {
    this.gpuCacheTtlMs = gpuCacheTtlMs
    this._cachedGpu = null
    this._cachedGpuAt = 0
    this.totals = {
      turnsRecorded: 0,
      localTurns: 0,
      freeCloudTurns: 0,
      inputTokens: 0,
      outputTokens: 0,
      totalEnergyJoules: 0,
      actualCostUsd: 0,
      estimatedCloudEquivalentUsd: 0,
    }
  }

  async probeGpuMetrics() {
    const now = Date.now()
    if (this._cachedGpu && now - this._cachedGpuAt < this.gpuCacheTtlMs) {
      return this._cachedGpu
    }

    const result = await new Promise((resolve) => {
      execFile(
        'nvidia-smi',
        ['--query-gpu=name,power.draw,memory.used,memory.total,utilization.gpu', '--format=csv,noheader,nounits'],
        { timeout: 1200, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({
              available: false,
              source: 'cpu_tdp_estimate',
              name: os.cpus()[0]?.model || 'CPU Local',
              powerWatts: 25,
              vramUsedMB: null,
              vramTotalMB: null,
              utilizationPct: null,
            })
            return
          }
          const firstLine = String(stdout).trim().split(/\r?\n/)[0] || ''
          const parts = firstLine.split(',').map((s) => s.trim())
          resolve({
            available: true,
            source: 'nvidia-smi',
            name: parts[0] || 'NVIDIA GPU',
            powerWatts: Number.isFinite(Number(parts[1])) ? Number(parts[1]) : 35,
            vramUsedMB: Number.isFinite(Number(parts[2])) ? Number(parts[2]) : null,
            vramTotalMB: Number.isFinite(Number(parts[3])) ? Number(parts[3]) : null,
            utilizationPct: Number.isFinite(Number(parts[4])) ? Number(parts[4]) : null,
          })
        },
      )
    })

    this._cachedGpu = result
    this._cachedGpuAt = now
    return result
  }

  recordTurn({
    provider = 'ollama',
    inputTokens = 120,
    outputTokens = 80,
    durationMs = 500,
    powerWatts = 28,
    paramCountB = 1.7,
  } = {}) {
    const inTok = Math.max(0, Number(inputTokens) || 0)
    const outTok = Math.max(0, Number(outputTokens) || 0)
    const isLocal = provider === 'ollama' || provider === 'local-deterministic' || provider === 'local'
    const eff = computeInferenceEfficiency({
      tokensGenerated: outTok,
      durationMs,
      powerWatts: isLocal ? powerWatts : 8,
      paramCountB,
    })

    const savedUsd =
      (inTok / 1_000_000) * CLOUD_INPUT_USD_PER_1M +
      (outTok / 1_000_000) * CLOUD_OUTPUT_USD_PER_1M

    this.totals.turnsRecorded += 1
    if (isLocal) this.totals.localTurns += 1
    else this.totals.freeCloudTurns += 1
    this.totals.inputTokens += inTok
    this.totals.outputTokens += outTok
    this.totals.totalEnergyJoules = Number((this.totals.totalEnergyJoules + eff.energyJoules).toFixed(3))
    this.totals.estimatedCloudEquivalentUsd = Number((this.totals.estimatedCloudEquivalentUsd + savedUsd).toFixed(6))

    return eff
  }

  async getSnapshot() {
    const gpu = await this.probeGpuMetrics()
    const avgIpj = this.totals.totalEnergyJoules > 0
      ? Number((this.totals.outputTokens / this.totals.totalEnergyJoules).toFixed(4))
      : 0
    return {
      gpu,
      totals: {
        ...this.totals,
        averageIntelligencePerJoule: avgIpj,
        savingsUsd: Number(this.totals.estimatedCloudEquivalentUsd.toFixed(4)),
        freeOnlyEnforced: true,
      },
    }
  }
}
