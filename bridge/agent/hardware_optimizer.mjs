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
  supportedLocalModels: ['qwen3:1.7b', 'qwen2.5-coder:3b', 'gemma4:e2b'],
})

const GEMMA_E2B_LAYER_COUNT = 35
const GEMMA_E2B_MAX_GPU_LAYERS = 16
const GIB = 1024 ** 3

function createGemmaMixedGpuPlan(snapshot, modelInfo, hardwareProfile, freedVramMiB = 0) {
  const modelBytes = Number(modelInfo?.sizeBytes || 0)
  const freeRamBytes = Number(snapshot?.ram?.freeBytes)
  const cpuUsage = Number.isFinite(snapshot?.cpu?.usagePercent)
    ? snapshot.cpu.usagePercent
    : Number.NaN
  const totalVramMiB = Number(snapshot?.gpu?.vramTotalMiB)
  const freeVramMiB = Number(snapshot?.gpu?.vramFreeMiB) + freedVramMiB
  const modelMiB = modelBytes / (1024 * 1024)

  if (
    !Number.isFinite(modelBytes) || modelBytes <= 0 ||
    !Number.isFinite(freeRamBytes) ||
    !Number.isFinite(cpuUsage) ||
    !Number.isFinite(totalVramMiB) || totalVramMiB <= 0 ||
    !Number.isFinite(freeVramMiB) || freeVramMiB <= 512
  ) return null

  // Keep at least 512 MiB free for the desktop compositor and GPU driver.
  const usableVramMiB = Math.max(0, freeVramMiB - 512)
  const estimatedGpuLayers = Math.floor(
    (usableVramMiB / modelMiB) * GEMMA_E2B_LAYER_COUNT,
  )
  const numGpu = Math.min(GEMMA_E2B_MAX_GPU_LAYERS, estimatedGpuLayers)
  if (numGpu < 12 || cpuUsage > 85) return null

  const cpuModelBytes = modelBytes * (
    (GEMMA_E2B_LAYER_COUNT - numGpu) / GEMMA_E2B_LAYER_COUNT
  )
  const requiredRamBytes = Math.ceil(cpuModelBytes * 1.2 + 1.25 * GIB)
  if (freeRamBytes < requiredRamBytes) return null

  return {
    ready: true,
    managed: true,
    cpuGpuSplit: true,
    numGpu,
    numThread: Math.max(1, Math.min(4, Number(snapshot.cpu?.logicalCores) || 4)),
    contextSize: 2048,
    keepAlive: '1m',
    pressure: snapshot.pressure,
    hardwareProfile,
    resourceWarnings: snapshot.resourceWarnings || [],
    reason: 'gemma4_mixed_gpu_cpu_offload',
    estimatedGpuLayers: numGpu,
    estimatedCpuModelMiB: Math.ceil(cpuModelBytes / (1024 * 1024)),
    requiredRamMiB: Math.ceil(requiredRamBytes / (1024 * 1024)),
    freeRamMiB: Math.floor(freeRamBytes / (1024 * 1024)),
    vramReserveMiB: 512,
  }
}

function createCpuOnlyFallback(snapshot, modelInfo, hardwareProfile, reason) {
  const modelBytes = Number(modelInfo?.sizeBytes || 0)
  const freeRamBytes = Number(snapshot?.ram?.freeBytes)
  const cpuUsage = typeof snapshot?.cpu?.usagePercent === 'number'
    ? snapshot.cpu.usagePercent
    : Number.NaN
  const reserveBytes = 1.5 * 1024 * 1024 * 1024
  const requiredRamBytes = Math.ceil(modelBytes * 1.75 + reserveBytes)
  const memorySafe = modelBytes > 0 && Number.isFinite(freeRamBytes) &&
    freeRamBytes >= requiredRamBytes
  const cpuSafe = Number.isFinite(cpuUsage)
    ? cpuUsage <= 85
    : freeRamBytes >= requiredRamBytes + 1024 * 1024 * 1024

  if (!memorySafe || !cpuSafe) {
    return {
      ready: false,
      pressure: snapshot?.pressure ?? null,
      reason: 'cpu_fallback_memory_or_cpu_pressure',
      blockedReason: reason,
      hardwareProfile,
      resourceWarnings: snapshot?.resourceWarnings || [],
      contextSize: 2048,
      keepAlive: '1m',
      requiredRamMiB: Math.ceil(requiredRamBytes / (1024 * 1024)),
      freeRamMiB: Number.isFinite(freeRamBytes) ? Math.floor(freeRamBytes / (1024 * 1024)) : null,
    }
  }

  return {
    ready: true,
    managed: true,
    pressure: snapshot?.pressure ?? null,
    cpuOnly: true,
    numGpu: 0,
    numThread: Math.max(1, Math.min(4, Number(snapshot.cpu?.logicalCores) || 4)),
    contextSize: 2048,
    keepAlive: '1m',
    hardwareProfile,
    resourceWarnings: snapshot?.resourceWarnings || [],
    reason: 'cpu_only_fallback_' + reason,
    requiredRamMiB: Math.ceil(requiredRamBytes / (1024 * 1024)),
    freeRamMiB: Math.floor(freeRamBytes / (1024 * 1024)),
  }
}

function createVerifiedHardwareProfile(snapshot) {
  const gpu = snapshot?.gpu
  if (!gpu?.available || typeof gpu.name !== 'string' || !gpu.name.trim()) return null
  if (!Number.isFinite(gpu.vramTotalMiB) || gpu.vramTotalMiB <= 0) return null
  return {
    gpu_model: gpu.name.trim(),
    gpu_vram_mb: gpu.vramTotalMiB,
  }
}

export function buildResourceWarnings(snapshot = {}) {
  const warnings = []
  const add = (code, severity, message, value) => warnings.push({ code, severity, message, value })

  const cpu = Number(snapshot.cpu?.usagePercent)
  const ram = Number(snapshot.ram?.usedPercent)
  const vram = Number(snapshot.gpu?.vramUsedPercent)
  const temperature = Number(snapshot.gpu?.temperatureCelsius)
  const diskFree = Number(snapshot.disk?.freeBytes)
  const pagefileAllocated = Number(
    snapshot.virtualMemory?.allocatedMB ?? snapshot.virtualMemory?.allocatedBaseSizeMB,
  )
  const pagefileUsed = Number(snapshot.virtualMemory?.currentUsageMB)

  if (Number.isFinite(cpu) && cpu >= 95) {
    add('cpu_saturation', 'critical', 'CPU próxima da saturação; limite tarefas simultâneas.', cpu)
  } else if (Number.isFinite(cpu) && cpu >= 85) {
    add('cpu_high_usage', 'warning', 'CPU com utilização elevada.', cpu)
  }

  if (Number.isFinite(ram) && ram >= 92) {
    add('ram_critical', 'critical', 'RAM física quase esgotada; evite carregar modelos adicionais.', ram)
  } else if (Number.isFinite(ram) && ram >= 85) {
    add('ram_high_usage', 'warning', 'RAM física com pouca margem disponível.', ram)
  }

  if (snapshot.gpu?.available && Number.isFinite(vram) && vram >= 92) {
    add('vram_critical', 'critical', 'VRAM quase esgotada; suspenda novas cargas de modelo.', vram)
  } else if (snapshot.gpu?.available && Number.isFinite(vram) && vram >= 80) {
    add('vram_high_usage', 'warning', 'VRAM com pouca margem para novos modelos.', vram)
  }

  if (snapshot.gpu?.available && Number.isFinite(temperature) && temperature >= 85) {
    add('gpu_temperature_high', 'critical', 'Temperatura da GPU elevada; reduza a carga e verifique a refrigeração.', temperature)
  }

  if (Number.isFinite(ram) && ram >= 85 && pagefileAllocated > 0 && Number.isFinite(pagefileUsed)) {
    const pagefilePercent = (pagefileUsed / pagefileAllocated) * 100
    if (pagefilePercent >= 85) {
      add('pagefile_pressure', 'critical', 'RAM e arquivo de paginação estão sob pressão simultânea.', pagefilePercent)
    }
  }

  if (Number.isFinite(diskFree) && diskFree < 10 * 1024 ** 3) {
    add('disk_space_low', 'warning', 'Menos de 10 GiB livres no volume do projeto.', diskFree)
  }

  return warnings
}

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
    const gpuAvailable = Boolean(gpuResult?.available && primaryGpu &&
      Number.isFinite(primaryGpu.memoryTotalMiB) && primaryGpu.memoryTotalMiB > 0)
    const vramTotalMiB = gpuAvailable ? primaryGpu.memoryTotalMiB : null
    const vramUsedMiB = gpuAvailable && Number.isFinite(primaryGpu.memoryUsedMiB)
      ? primaryGpu.memoryUsedMiB
      : null
    const vramUsedPercent = gpuAvailable
      ? (vramUsedMiB / vramTotalMiB) * 100
      : 0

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
        available: gpuAvailable,
        name: gpuAvailable ? primaryGpu.name : null,
        temperatureCelsius: primaryGpu?.temperatureCelsius ?? null,
        utilizationPercent: primaryGpu?.utilizationPercent ?? null,
        vramTotalMiB,
        vramUsedMiB,
        vramFreeMiB: gpuAvailable
          ? (Number.isFinite(primaryGpu.memoryFreeMiB)
              ? primaryGpu.memoryFreeMiB
              : Math.max(0, vramTotalMiB - vramUsedMiB))
          : null,
        vramUsedPercent: Math.round(vramUsedPercent * 10) / 10,
      },
      disk: diskInfo,
      ollama: {
        status: ollamaRuntime?.status || 'unknown',
        runningModels: ollamaRuntime?.runningModels || [],
        installedModels: ollamaRuntime?.installedModels || [],
      },
    }
    snapshot.resourceWarnings = buildResourceWarnings(snapshot)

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
    const hardwareProfile = createVerifiedHardwareProfile(snapshot)
    const running = snapshot.ollama.runningModels || []
    const targetAlreadyRunning = running.find((model) => model.name === targetModel)
    const runningOtherModels = running.filter((model) => model.name !== targetModel)
    const managedPreviousModels = this.currentlyLoadedModel
      ? runningOtherModels.filter((model) => model.name === this.currentlyLoadedModel)
      : []
    const targetModelInfo = (snapshot.ollama.installedModels || [])
      .find((model) => model.name === targetModel)

    if (snapshot.ollama.status !== 'online') {
      return {
        ready: true,
        managed: false,
        pressure: snapshot.pressure,
        hardwareProfile,
        resourceWarnings: snapshot.resourceWarnings || [],
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    if (targetAlreadyRunning) {
      const rawVramBytes = targetAlreadyRunning.vramBytes ?? targetAlreadyRunning.size_vram
      const modelVramBytes = Number(rawVramBytes)
      const modelUsesGpu = !Number.isFinite(modelVramBytes) || modelVramBytes > 0
      if (!snapshot.gpu.available && (modelUsesGpu || !Number.isFinite(modelVramBytes))) {
        return {
          ready: false,
          reason: 'gpu_probe_unavailable_existing_model',
          hardwareProfile: null,
          vramFreeMiB: null,
        }
      }
      if (modelUsesGpu && snapshot.gpu.vramFreeMiB < 512) {
        return {
          ready: false,
          reason: 'target_model_already_running_critical_vram',
          hardwareProfile,
          vramFreeMiB: snapshot.gpu.vramFreeMiB,
        }
      }
      return {
        ready: true,
        managed: this.currentlyLoadedModel === targetModel,
        alreadyRunning: true,
        pressure: snapshot.pressure,
        hardwareProfile,
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    if (!targetModelInfo) {
      return {
        ready: true,
        managed: false,
        pressure: snapshot.pressure,
        hardwareProfile,
        contextSize: snapshot.recommendedContextSize,
        keepAlive: snapshot.recommendedKeepAlive,
        vramFreeMiB: snapshot.gpu.vramFreeMiB,
      }
    }

    if (!snapshot.gpu.available) {
      return createCpuOnlyFallback(snapshot, targetModelInfo, null, 'gpu_probe_unavailable')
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
          return createCpuOnlyFallback(snapshot, targetModelInfo, hardwareProfile, 'managed_model_unload_failed')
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
      if (targetModel === 'gemma4:e2b' && unmanagedOtherModels.length === 0) {
        const mixedPlan = createGemmaMixedGpuPlan(
          snapshot,
          targetModelInfo,
          hardwareProfile,
          managedVramFreedMiB,
        )
        if (mixedPlan) return mixedPlan
      }
      return createCpuOnlyFallback(snapshot, targetModelInfo, hardwareProfile, 'target_model_vram_pressure')
    }

    if (unmanagedOtherModels.length > 0 && projectedVramAfterManagedUnload >= 75) {
      return createCpuOnlyFallback(snapshot, targetModelInfo, hardwareProfile, 'unmanaged_model_vram_pressure')
    }

    return {
      ready: true,
      managed: true,
      pressure: snapshot.pressure,
      hardwareProfile,
      resourceWarnings: snapshot.resourceWarnings || [],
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
  constructor({ maxEntries = 128, defaultTtlMs = 1000 * 60 * 30, maxValueBytes = 64 * 1024 } = {}) {
    if (!Number.isInteger(maxEntries) || maxEntries < 1 || maxEntries > 4096) {
      throw new RangeError('maxEntries deve ser um inteiro entre 1 e 4096.')
    }
    if (!Number.isInteger(defaultTtlMs) || defaultTtlMs < 1 || defaultTtlMs > 86_400_000) {
      throw new RangeError('defaultTtlMs deve estar entre 1 ms e 24 horas.')
    }
    if (!Number.isInteger(maxValueBytes) || maxValueBytes < 128 || maxValueBytes > 1_048_576) {
      throw new RangeError('maxValueBytes deve estar entre 128 bytes e 1 MiB.')
    }
    this.maxEntries = maxEntries
    this.defaultTtlMs = defaultTtlMs
    this.maxValueBytes = maxValueBytes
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
    if (!normKey || normKey.length > 512 || value === undefined) return false
    if (!Number.isInteger(ttlMs) || ttlMs < 1 || ttlMs > 86_400_000) {
      throw new RangeError('ttlMs deve estar entre 1 ms e 24 horas.')
    }

    let serializedValue
    try {
      serializedValue = JSON.stringify(value)
    } catch {
      return false
    }
    if (typeof serializedValue !== 'string' ||
        Buffer.byteLength(serializedValue, 'utf8') > this.maxValueBytes) {
      return false
    }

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
    this.totalCancelled = 0
  }

  /**
   * Enfileira uma tarefa limitada. Sinais abortados removem tarefas ainda
   * pendentes imediatamente, evitando ocupar slots e reter contexto sem uso.
   */
  enqueue(taskFn, taskName = 'anonymous_task', { signal } = {}) {
    if (typeof taskFn !== 'function') {
      return Promise.reject(new TypeError('taskFn deve ser uma função.'))
    }
    if (signal?.aborted) {
      this.totalCancelled += 1
      return Promise.reject(this._createAbortError())
    }
    if (this.queue.length >= this.maxQueueLength && this.activeWorkers >= this.maxConcurrency) {
      this.totalRejected += 1
      return Promise.reject(new Error('Fila de execução cheia; tente novamente após a conclusão de uma tarefa.'))
    }

    return new Promise((resolve, reject) => {
      const item = {
        taskFn,
        taskName,
        enqueuedAt: Date.now(),
        resolve,
        reject,
        signal,
        abortHandler: null,
        started: false,
      }

      if (signal) {
        item.abortHandler = () => {
          if (item.started) return
          const index = this.queue.indexOf(item)
          if (index === -1) return
          this.queue.splice(index, 1)
          this._cleanupItem(item)
          this.totalCancelled += 1
          reject(this._createAbortError())
          this._processNext()
        }
        signal.addEventListener('abort', item.abortHandler, { once: true })
      }

      this.queue.push(item)
      this._processNext()
    })
  }

  _createAbortError() {
    const error = new Error('Execução cancelada.')
    error.name = 'AbortError'
    return error
  }

  _cleanupItem(item) {
    if (item.signal && item.abortHandler) {
      item.signal.removeEventListener('abort', item.abortHandler)
      item.abortHandler = null
    }
  }

  _processNext() {
    if (this.activeWorkers >= this.maxConcurrency || this.queue.length === 0) {
      return
    }

    const item = this.queue.shift()
    if (!item) return

    if (item.signal?.aborted) {
      this._cleanupItem(item)
      this.totalCancelled += 1
      item.reject(this._createAbortError())
      this._processNext()
      return
    }

    item.started = true
    this._cleanupItem(item)
    this.activeWorkers += 1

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
          if (item.signal?.aborted || error?.name === 'AbortError') {
            this.totalCancelled += 1
          }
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
      totalCancelled: this.totalCancelled,
    }
  }
}
