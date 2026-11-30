// bridge/agent/hardware_optimizer.mjs
// Gerenciador de Recursos de Hardware e Ciclo de Vida dos Modelos Locais do JARVIS
// Projetado especificamente para: Intel Core i5-9300HF (4C/8T), 16GB RAM, GTX 1650 (4GB VRAM) e SSD

import os from 'node:os'
import { statfs } from 'node:fs/promises'
import { getCpuUsagePercent, getNvidiaGpuResources, getLocalAiRuntime, getWindowsPagefileUsage } from './assistant_tools.mjs'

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
    pagefileProbe = getWindowsPagefileUsage,
  } = {}) {
    this.cwd = cwd
    this.gpuProbe = gpuProbe
    this.cpuProbe = cpuProbe
    this.ollamaProbe = ollamaProbe
    this.memoryProbe = memoryProbe
    this.pagefileProbe = pagefileProbe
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

    const [gpuResult, cpuUsagePercent, ollamaRuntime, virtualMemory] = await Promise.all([
      this.gpuProbe().catch(() => ({ available: false, devices: [] })),
      this.cpuProbe().catch(() => null),
      this.ollamaProbe().catch(() => ({ status: 'unavailable', runningModels: [] })),
      this.pagefileProbe
        ? this.pagefileProbe().catch(() => ({ available: false, reason: 'query_failed', files: [] }))
        : Promise.resolve(null),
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
      virtualMemory,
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
    const runningOtherModels = running.filter((model) => model.name !== targetModel)
    const managedPreviousModels = this.currentlyLoadedModel
      ? runningOtherModels.filter((model) => model.name === this.currentlyLoadedModel)
      : []
    const targetModelInfo = (snapshot.ollama.installedModels || [])
      .find((model) => model.name === targetModel)

    if (snapshot.ollama.status !== 'online' || !targetModelInfo) {
      return {
        ready: true,
        managed: false,
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    const estimatedTargetMiB = Number(targetModelInfo.sizeBytes || 0) / (1024 * 1024)
    const projectedVramUsedPercent = snapshot.gpu.vramTotalMiB > 0
      ? ((snapshot.gpu.vramUsedMiB + estimatedTargetMiB) / snapshot.gpu.vramTotalMiB) * 100
      : snapshot.gpu.vramUsedPercent
    const projectedPressure = Math.max(snapshot.gpu.vramUsedPercent, projectedVramUsedPercent)

    // Só descarrega um modelo que esta instância do JARVIS já gerenciava.
    // Modelos iniciados por outros aplicativos Ollama nunca são encerrados automaticamente.
    let managedVramFreedMiB = 0
    if (managedPreviousModels.length > 0 && projectedPressure >= 75) {
      for (const previousModel of managedPreviousModels) {
        const unloaded = await this.unloadModel(previousModel.name)
        if (!unloaded) {
          return {
            ready: false,
            reason: 'managed_model_unload_failed',
            contextSize: snapshot.recommendedContextSize,
            keepAlive: snapshot.recommendedKeepAlive,
            vramFreeMiB: snapshot.gpu.vramFreeMiB,
          }
        }
        managedVramFreedMiB += Number(previousModel.size_vram || 0) / (1024 * 1024)
      }
    }

    const unmanagedOtherModels = runningOtherModels.filter(
      (model) => !managedPreviousModels.some((managed) => managed.name === model.name),
    )
    const estimatedVramAfterManagedUnload = Math.max(
      0,
      snapshot.gpu.vramUsedMiB - managedVramFreedMiB,
    ) + estimatedTargetMiB
    const projectedVramAfterManagedUnload = snapshot.gpu.vramTotalMiB > 0
      ? (estimatedVramAfterManagedUnload / snapshot.gpu.vramTotalMiB) * 100
      : snapshot.gpu.vramUsedPercent

    if (projectedVramAfterManagedUnload >= 95) {
      return {
        ready: false,
        reason: 'target_model_vram_pressure',
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    if (unmanagedOtherModels.length > 0 && projectedVramAfterManagedUnload >= 75) {
      return {
        ready: false,
        reason: 'unmanaged_model_vram_pressure',
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    return {
      ready: true,
      managed: true,
      contextSize: snapshot.recommendedContextSize,
      keepAlive: snapshot.recommendedKeepAlive,
      vramFreeMiB: snapshot.gpu.vramFreeMiB,
      projectedVramUsedPercent: Math.round(projectedVramAfterManagedUnload * 10) / 10,
    }
  }

  markModelActive(modelName) {
    if (typeof modelName !== 'string' || !modelName.trim()) return false
    this.currentlyLoadedModel = modelName.trim()
    return true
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

/**
 * Cache LRU em memória para respostas determinísticas (cálculos, conversões, datas)
 * Elimina consumo de CPU/GPU para perguntas repetidas ou puramente computacionais.
 */
export class ResponseCache {
  constructor({ maxEntries = 128, defaultTtlMs = 1000 * 60 * 30 } = {}) {
    this.maxEntries = maxEntries
    this.defaultTtlMs = defaultTtlMs
    this.cache = new Map()
    this.hits = 0
    this.misses = 0
  }

  _normalizeKey(key) {
    return String(key || '').trim().toLowerCase()
  }

  get(key) {
    const normKey = this._normalizeKey(key)
    if (!this.cache.has(normKey)) {
      this.misses += 1
      return null
    }

    const entry = this.cache.get(normKey)
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(normKey)
      this.misses += 1
      return null
    }

    // Move para o final (mais recentemente usado no Map)
    this.cache.delete(normKey)
    this.cache.set(normKey, entry)
    this.hits += 1
    return entry.value
  }

  set(key, value, ttlMs = this.defaultTtlMs) {
    const normKey = this._normalizeKey(key)
    if (!normKey || value === undefined) return false

    if (this.cache.has(normKey)) {
      this.cache.delete(normKey)
    } else if (this.cache.size >= this.maxEntries) {
      // Evict least recently used (primeiro item do Map)
      const oldestKey = this.cache.keys().next().value
      this.cache.delete(oldestKey)
    }

    this.cache.set(normKey, {
      value,
      expiresAt: Date.now() + ttlMs,
      cachedAt: new Date().toISOString()
    })
    return true
  }

  has(key) {
    const normKey = this._normalizeKey(key)
    const entry = this.cache.get(normKey)
    if (!entry) return false
    if (Date.now() > entry.expiresAt) {
      this.cache.delete(normKey)
      return false
    }
    return true
  }

  clear() {
    this.cache.clear()
    this.hits = 0
    this.misses = 0
  }

  getStats() {
    return {
      size: this.cache.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      hitRatio: (this.hits + this.misses) > 0 ? Number((this.hits / (this.hits + this.misses)).toFixed(3)) : 0
    }
  }
}

/**
 * Fila de execução sequencial para inferências e tarefas pesadas de hardware
 * Garante que a GTX 1650 de 4GB nunca execute múltiplas inferências concorrentes.
 */
export class TaskQueue {
  constructor({ maxConcurrency = 1, maxQueueLength = 16 } = {}) {
    if (!Number.isInteger(maxConcurrency) || maxConcurrency < 1 || maxConcurrency > 8) {
      throw new RangeError('maxConcurrency deve ser um inteiro entre 1 e 8.')
    }
    if (!Number.isInteger(maxQueueLength) || maxQueueLength < 0 || maxQueueLength > 100) {
      throw new RangeError('maxQueueLength deve ser um inteiro entre 0 e 100.')
    }
    this.maxConcurrency = maxConcurrency
    this.maxQueueLength = maxQueueLength
    this.activeWorkers = 0
    this.queue = []
    this.totalProcessed = 0
    this.totalRejected = 0
  }

  /**
   * Enfileira uma função assíncrona e retorna uma Promise com seu resultado.
   * A fila é limitada para impedir crescimento ilimitado de memória.
   */
  enqueue(taskFn, taskName = 'anonymous_task') {
    if (typeof taskFn !== 'function') {
      return Promise.reject(new TypeError('taskFn deve ser uma função.'))
    }
    if (this.queue.length >= this.maxQueueLength && this.activeWorkers >= this.maxConcurrency) {
      this.totalRejected += 1
      return Promise.reject(new Error('Fila de execução cheia; tente novamente após a conclusão de uma tarefa.'))
    }

    return new Promise((resolve, reject) => {
      this.queue.push({
        taskFn,
        taskName,
        enqueuedAt: Date.now(),
        resolve,
        reject,
      })
      this._processNext()
    })
  }

  _processNext() {
    if (this.activeWorkers >= this.maxConcurrency || this.queue.length === 0) {
      return
    }

    this.activeWorkers += 1
    const item = this.queue.shift()

    Promise.resolve()
      .then(() => item.taskFn())
      .then(
        (result) => {
          this.totalProcessed += 1
          this.activeWorkers -= 1
          item.resolve(result)
          this._processNext()
        },
        (error) => {
          this.activeWorkers -= 1
          item.reject(error)
          this._processNext()
        }
      )
  }

  getQueueLength() {
    return this.queue.length
  }

  getStats() {
    return {
      queueLength: this.queue.length,
      activeWorkers: this.activeWorkers,
      maxConcurrency: this.maxConcurrency,
      maxQueueLength: this.maxQueueLength,
      totalProcessed: this.totalProcessed,
      totalRejected: this.totalRejected,
    }
  }
}

