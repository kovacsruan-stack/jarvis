// bridge/agent/hardware_optimizer.mjs
// Gerenciador de Recursos de Hardware e Ciclo de Vida dos Modelos Locais do JARVIS
// Projetado especificamente para: Intel Core i5-9300HF (4C/8T), 16GB RAM, GTX 1650 (4GB VRAM) e SSD

import os from 'node:os'
import { statfs } from 'node:fs/promises'
import { getCpuUsagePercent, getNvidiaGpuResources, getLocalAiRuntime } from './assistant_tools.mjs'

export const HARDWARE_PROFILE = Object.freeze({
  cpuModel: 'Intel Core i5-9300HF',
  cpuPhysicalCores: 4,
  cpuLogicalCores: 8,
  totalRamBytes: 16 * 1024 * 1024 * 1024,
  gpuModel: 'NVIDIA GeForce GTX 1650',
  totalVramBytes: 4096 * 1024 * 1024,
  supportedLocalModels: ['qwen3:1.7b', 'qwen2.5-coder:3b'],
})

export const PRESSURE_LEVELS = Object.freeze({
  NORMAL: 'NORMAL',
  MODERATE: 'MODERATE',
  HIGH: 'HIGH',
  CRITICAL: 'CRITICAL',
})

/**
 * Avalia o nível de pressão de memória RAM e VRAM do sistema
 */
export function evaluateResourcePressure({ memoryUsedPercent = 0, vramUsedPercent = 0 } = {}) {
  const maxPressure = Math.max(memoryUsedPercent, vramUsedPercent)
  if (maxPressure >= 92) return PRESSURE_LEVELS.CRITICAL
  if (maxPressure >= 80) return PRESSURE_LEVELS.HIGH
  if (maxPressure >= 65) return PRESSURE_LEVELS.MODERATE
  return PRESSURE_LEVELS.NORMAL
}

/**
 * Recomenda o tamanho de contexto (num_ctx) ideal para evitar estouro de VRAM
 * na GTX 1650 de 4GB.
 */
export function recommendContextSize(pressureLevel) {
  switch (pressureLevel) {
    case PRESSURE_LEVELS.CRITICAL:
      return 2048
    case PRESSURE_LEVELS.HIGH:
      return 2048
    case PRESSURE_LEVELS.MODERATE:
      return 4096
    case PRESSURE_LEVELS.NORMAL:
    default:
      return 4096
  }
}

/**
 * Recomenda o tempo de keep_alive ideal para o Ollama
 */
export function recommendKeepAlive(pressureLevel) {
  switch (pressureLevel) {
    case PRESSURE_LEVELS.CRITICAL:
      return '1m'
    case PRESSURE_LEVELS.HIGH:
      return '2m'
    case PRESSURE_LEVELS.MODERATE:
      return '5m'
    case PRESSURE_LEVELS.NORMAL:
    default:
      return '10m'
  }
}

export class HardwareResourceManager {
  constructor({
    cwd = process.cwd(),
    gpuProbe = getNvidiaGpuResources,
    cpuProbe = getCpuUsagePercent,
    ollamaProbe = getLocalAiRuntime,
    memoryProbe = () => ({ totalBytes: os.totalmem(), freeBytes: os.freemem() }),
  } = {}) {
    this.cwd = cwd
    this.gpuProbe = gpuProbe
    this.cpuProbe = cpuProbe
    this.ollamaProbe = ollamaProbe
    this.memoryProbe = memoryProbe
    this.metricsHistory = []
  }

  /**
   * Coleta métricas completas e consolidadas de hardware em tempo real
   */
  async getSnapshot() {
    const mem = this.memoryProbe()
    const totalMemory = mem.totalBytes
    const freeMemory = mem.freeBytes
    const memoryUsedBytes = totalMemory - freeMemory
    const memoryUsedPercent = totalMemory > 0 ? (memoryUsedBytes / totalMemory) * 100 : 0
    const processMemory = process.memoryUsage()

    let diskInfo = null
    try {
      const disk = await statfs(this.cwd)
      const totalDisk = Number(disk.blocks) * Number(disk.bsize)
      const freeDisk = Number(disk.bavail) * Number(disk.bsize)
      diskInfo = {
        path: this.cwd,
        totalBytes: totalDisk,
        freeBytes: freeDisk,
        usedBytes: totalDisk - freeDisk,
        freePercent: totalDisk > 0 ? (freeDisk / totalDisk) * 100 : 0,
      }
    } catch {
      diskInfo = null
    }

    const [gpuResult, cpuUsagePercent, ollamaRuntime] = await Promise.all([
      this.gpuProbe().catch(() => ({ available: false, devices: [] })),
      this.cpuProbe().catch(() => null),
      this.ollamaProbe().catch(() => ({ status: 'unavailable', runningModels: [] })),
    ])

    const primaryGpu = gpuResult?.devices?.[0] || null
    const vramTotalMiB = primaryGpu?.memoryTotalMiB || 4096
    const vramUsedMiB = primaryGpu?.memoryUsedMiB || 0
    const vramUsedPercent = vramTotalMiB > 0 ? (vramUsedMiB / vramTotalMiB) * 100 : 0

    const pressure = evaluateResourcePressure({
      memoryUsedPercent,
      vramUsedPercent,
    })

    const snapshot = {
      timestamp: new Date().toISOString(),
      pressure,
      recommendedContextSize: recommendContextSize(pressure),
      recommendedKeepAlive: recommendKeepAlive(pressure),
      cpu: {
        model: os.cpus()[0]?.model || HARDWARE_PROFILE.cpuModel,
        logicalCores: os.cpus().length,
        usagePercent: cpuUsagePercent,
      },
      ram: {
        totalBytes: totalMemory,
        freeBytes: freeMemory,
        usedBytes: memoryUsedBytes,
        usedPercent: Math.round(memoryUsedPercent * 10) / 10,
        processRssBytes: processMemory.rss,
        processHeapUsedBytes: processMemory.heapUsed,
      },
      gpu: {
        available: Boolean(gpuResult?.available),
        name: primaryGpu?.name || HARDWARE_PROFILE.gpuModel,
        temperatureCelsius: primaryGpu?.temperatureCelsius ?? null,
        utilizationPercent: primaryGpu?.utilizationPercent ?? null,
        vramTotalMiB,
        vramUsedMiB,
        vramFreeMiB: primaryGpu?.memoryFreeMiB || Math.max(0, vramTotalMiB - vramUsedMiB),
        vramUsedPercent: Math.round(vramUsedPercent * 10) / 10,
      },
      disk: diskInfo,
      ollama: {
        status: ollamaRuntime?.status || 'unknown',
        runningModels: ollamaRuntime?.runningModels || [],
        installedModels: ollamaRuntime?.installedModels || [],
      },
    }

    this.metricsHistory.push({
      timestamp: snapshot.timestamp,
      cpuPercent: cpuUsagePercent,
      ramUsedPercent: snapshot.ram.usedPercent,
      vramUsedPercent: snapshot.gpu.vramUsedPercent,
    })
    if (this.metricsHistory.length > 60) this.metricsHistory.shift()

    return snapshot
  }
}

/**
 * Gerenciador inteligente de ciclo de vida dos modelos no Ollama
 * Garante que nunca carreguemos modelos simultâneos concorrentes quando
 * a VRAM da GTX 1650 estiver restrita.
 */
export class ModelLifecycleManager {
  constructor({
    baseUrl = process.env.JARVIS_OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    fetchImpl = globalThis.fetch,
    resourceManager = null,
  } = {}) {
    this.baseUrl = baseUrl.replace(/\/+$/, '')
    this.fetch = fetchImpl
    this.resourceManager = resourceManager || new HardwareResourceManager()
    this.activeInferenceLock = false
    this.currentlyLoadedModel = null
    this.benchmarks = new Map()
  }

  /**
   * Registra métricas de uma execução de inferência
   */
  recordBenchmark({ model, durationMs, promptTokens: _promptTokens = 0, completionTokens = 0, ttfbMs = 0, vramUsedMiB = null }) {
    if (!model) return
    const existing = this.benchmarks.get(model) || {
      model,
      executions: 0,
      totalDurationMs: 0,
      totalCompletionTokens: 0,
      averageTtfbMs: 0,
      averageTokensPerSec: 0,
      lastVramUsedMiB: vramUsedMiB,
    }

    existing.executions += 1
    existing.totalDurationMs += durationMs
    existing.totalCompletionTokens += completionTokens
    existing.averageTtfbMs = Math.round(
      (existing.averageTtfbMs * (existing.executions - 1) + ttfbMs) / existing.executions
    )
    if (existing.totalDurationMs > 0 && existing.totalCompletionTokens > 0) {
      existing.averageTokensPerSec = Math.round(
        (existing.totalCompletionTokens / (existing.totalDurationMs / 1000)) * 10
      ) / 10
    }
    if (vramUsedMiB !== null) {
      existing.lastVramUsedMiB = vramUsedMiB
    }

    this.benchmarks.set(model, existing)
  }

  getBenchmarks() {
    return Array.from(this.benchmarks.values())
  }

  /**
   * Prepara o hardware antes de iniciar a inferência com um modelo
   * Se houver pressão alta de VRAM e o modelo a ser chamado for diferente do atual,
   * solicita ao Ollama a liberação do modelo anterior com keep_alive: 0.
   */
  async prepareForModel(targetModel) {
    if (!targetModel) return { ready: true }
    if (this.activeInferenceLock) {
      // Outra inferência está ativa, não descarregar
      return { ready: true, concurrent: true }
    }

    const snapshot = await this.resourceManager.getSnapshot()
    const running = snapshot.ollama.runningModels || []
    const runningOtherModels = running.filter((m) => m.name !== targetModel)

    // Se temos mais de um modelo carregado ou um modelo diferente sob pressão alta de VRAM (> 80%),
    // descarregamos o modelo não utilizado para evitar que o driver aloque VRAM compartilhada na RAM.
    if (runningOtherModels.length > 0 && snapshot.gpu.vramUsedPercent >= 75) {
      for (const other of runningOtherModels) {
        try {
          await this.unloadModel(other.name)
        } catch {
          // Descarte seguro de erro de descarregamento
        }
      }
    }

    this.currentlyLoadedModel = targetModel
    return {
      ready: true,
      contextSize: snapshot.recommendedContextSize,
      keepAlive: snapshot.recommendedKeepAlive,
      vramFreeMiB: snapshot.gpu.vramFreeMiB,
    }
  }

  /**
   * Descarrega explicitamente um modelo do Ollama liberando VRAM instantaneamente
   */
  async unloadModel(modelName) {
    if (!modelName || this.activeInferenceLock) return false
    try {
      const response = await this.fetch(`${this.baseUrl}/api/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelName,
          keep_alive: 0,
        }),
        signal: AbortSignal.timeout(3000),
      })
      return response.ok
    } catch {
      return false
    }
  }
}
