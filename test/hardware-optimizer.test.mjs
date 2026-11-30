import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  evaluateResourcePressure,
  recommendContextSize,
  recommendKeepAlive,
  PRESSURE_LEVELS,
  HardwareResourceManager,
  ModelLifecycleManager,
} from '../bridge/agent/hardware_optimizer.mjs'

test('evaluateResourcePressure calcula níveis corretos com base em RAM e VRAM', () => {
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 50, vramUsedPercent: 60 }), PRESSURE_LEVELS.NORMAL)
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 70, vramUsedPercent: 65 }), PRESSURE_LEVELS.MODERATE)
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 82, vramUsedPercent: 70 }), PRESSURE_LEVELS.HIGH)
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 60, vramUsedPercent: 85 }), PRESSURE_LEVELS.HIGH)
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 95, vramUsedPercent: 50 }), PRESSURE_LEVELS.CRITICAL)
  assert.equal(evaluateResourcePressure({ memoryUsedPercent: 40, vramUsedPercent: 93 }), PRESSURE_LEVELS.CRITICAL)
})

test('recommendContextSize e recommendKeepAlive adaptam-se sob pressão de hardware', () => {
  assert.equal(recommendContextSize(PRESSURE_LEVELS.NORMAL), 4096)
  assert.equal(recommendContextSize(PRESSURE_LEVELS.MODERATE), 4096)
  assert.equal(recommendContextSize(PRESSURE_LEVELS.HIGH), 2048)
  assert.equal(recommendContextSize(PRESSURE_LEVELS.CRITICAL), 2048)

  assert.equal(recommendKeepAlive(PRESSURE_LEVELS.NORMAL), '10m')
  assert.equal(recommendKeepAlive(PRESSURE_LEVELS.MODERATE), '5m')
  assert.equal(recommendKeepAlive(PRESSURE_LEVELS.HIGH), '2m')
  assert.equal(recommendKeepAlive(PRESSURE_LEVELS.CRITICAL), '1m')
})

test('HardwareResourceManager constrói snapshot completo com probes mockados', async () => {
  const manager = new HardwareResourceManager({
    cwd: process.cwd(),
    memoryProbe: () => ({ totalBytes: 16 * 1024 * 1024 * 1024, freeBytes: 10 * 1024 * 1024 * 1024 }),
    gpuProbe: async () => ({
      available: true,
      devices: [{
        name: 'NVIDIA GeForce GTX 1650',
        memoryTotalMiB: 4096,
        memoryUsedMiB: 2048,
        memoryFreeMiB: 2048,
        utilizationPercent: 25,
        temperatureCelsius: 62,
      }],
    }),
    cpuProbe: async () => 14.5,
    ollamaProbe: async () => ({
      status: 'online',
      runningModels: [{ name: 'qwen3:1.7b', size_vram: 1359293444 }],
      installedModels: [{ name: 'qwen3:1.7b' }, { name: 'qwen2.5-coder:3b' }],
    }),
    pagefileProbe: async () => ({
      available: true,
      allocatedMB: 43100,
      currentUsageMB: 2460,
      peakUsageMB: 25465,
      files: [{ name: 'D:\\\\pagefile.sys', allocatedMB: 43100, currentUsageMB: 2460, peakUsageMB: 25465 }],
    }),
  })

  const snapshot = await manager.getSnapshot()
  assert.equal(snapshot.gpu.available, true)
  assert.equal(snapshot.gpu.vramTotalMiB, 4096)
  assert.equal(snapshot.gpu.vramUsedMiB, 2048)
  assert.equal(snapshot.gpu.vramUsedPercent, 50)
  assert.equal(snapshot.pressure, PRESSURE_LEVELS.NORMAL)
  assert.equal(snapshot.recommendedContextSize, 4096)
  assert.equal(snapshot.ollama.status, 'online')
  assert.equal(snapshot.ollama.runningModels.length, 1)
  assert.equal(snapshot.virtualMemory.currentUsageMB, 2460)
})

test('ModelLifecycleManager registra benchmarks e calcula métricas médias', () => {
  const manager = new ModelLifecycleManager()

  manager.recordBenchmark({
    model: 'qwen3:1.7b',
    durationMs: 1000,
    completionTokens: 30,
    ttfbMs: 200,
    vramUsedMiB: 1300,
  })

  manager.recordBenchmark({
    model: 'qwen3:1.7b',
    durationMs: 1500,
    completionTokens: 45,
    ttfbMs: 300,
    vramUsedMiB: 1350,
  })

  const benchmarks = manager.getBenchmarks()
  assert.equal(benchmarks.length, 1)
  const qwen3 = benchmarks[0]
  assert.equal(qwen3.model, 'qwen3:1.7b')
  assert.equal(qwen3.executions, 2)
  assert.equal(qwen3.totalCompletionTokens, 75)
  assert.equal(qwen3.averageTtfbMs, 250)
  assert.equal(qwen3.averageTokensPerSec, 30) // 75 tokens / 2.5s = 30 tokens/s
  assert.equal(qwen3.lastVramUsedMiB, 1350)
})

test('ModelLifecycleManager descarrega modelo ocioso quando VRAM está sob alta pressão', async () => {
  let unloadedModel = null
  const mockFetch = async (url, opts) => {
    if (url.includes('/api/generate')) {
      const body = JSON.parse(opts.body)
      if (body.keep_alive === 0) {
        unloadedModel = body.model
      }
      return { ok: true }
    }
    return { ok: true }
  }

  const resourceManager = new HardwareResourceManager({
    gpuProbe: async () => ({
      available: true,
      devices: [{
        name: 'NVIDIA GeForce GTX 1650',
        memoryTotalMiB: 4096,
        memoryUsedMiB: 3500, // ~85.4% de uso de VRAM
        memoryFreeMiB: 596,
        utilizationPercent: 80,
      }],
    }),
    cpuProbe: async () => 20,
    ollamaProbe: async () => ({
      status: 'online',
      runningModels: [{ name: 'qwen3:1.7b', size_vram: 1359293444 }],
      installedModels: [{ name: 'qwen2.5-coder:3b', sizeBytes: 1_900_000_000 }],
    }),
  })

  const lifecycle = new ModelLifecycleManager({
    fetchImpl: mockFetch,
    resourceManager,
  })
  lifecycle.currentlyLoadedModel = 'qwen3:1.7b'

  // Solicitando carregar qwen2.5-coder:3b quando qwen3:1.7b está rodando e VRAM > 75%
  const prep = await lifecycle.prepareForModel('qwen2.5-coder:3b')
  assert.equal(prep.ready, false)
  assert.equal(prep.reason, 'cpu_fallback_memory_or_cpu_pressure')
  assert.equal(prep.blockedReason, 'target_model_vram_pressure')
  assert.equal(unloadedModel, 'qwen3:1.7b')
  assert.equal(prep.contextSize, 2048) // sob pressão alta
})

test('ModelLifecycleManager não descarrega modelos iniciados por outros aplicativos', async () => {
  let unloadedModel = null
  const resourceManager = new HardwareResourceManager({
    gpuProbe: async () => ({
      available: true,
      devices: [{
        name: 'NVIDIA GeForce GTX 1650',
        memoryTotalMiB: 4096,
        memoryUsedMiB: 1800,
        memoryFreeMiB: 2296,
        utilizationPercent: 40,
      }],
    }),
    cpuProbe: async () => 30,
    ollamaProbe: async () => ({
      status: 'online',
      runningModels: [{ name: 'qwen3:1.7b' }],
      installedModels: [{ name: 'qwen2.5-coder:3b', sizeBytes: 1_900_000_000 }],
    }),
  })
  const lifecycle = new ModelLifecycleManager({
    fetchImpl: async (_url, options) => {
      const body = JSON.parse(options.body)
      if (body.keep_alive === 0) unloadedModel = body.model
      return { ok: true }
    },
    resourceManager,
  })

  const preparation = await lifecycle.prepareForModel('qwen2.5-coder:3b')
  assert.equal(preparation.ready, false)
  assert.equal(preparation.reason, 'cpu_fallback_memory_or_cpu_pressure')
  assert.equal(preparation.blockedReason, 'unmanaged_model_vram_pressure')
  assert.equal(unloadedModel, null)
})

test('ModelLifecycleManager bloqueia troca local quando não consegue liberar VRAM com segurança', async () => {
  const resourceManager = new HardwareResourceManager({
    gpuProbe: async () => ({
      available: true,
      devices: [{
        name: 'NVIDIA GeForce GTX 1650',
        memoryTotalMiB: 4096,
        memoryUsedMiB: 3900,
        memoryFreeMiB: 196,
        utilizationPercent: 95,
      }],
    }),
    cpuProbe: async () => 30,
    ollamaProbe: async () => ({
      status: 'online',
      runningModels: [{ name: 'qwen3:1.7b' }],
      installedModels: [{ name: 'qwen2.5-coder:3b', sizeBytes: 1_900_000_000 }],
    }),
  })
  const lifecycle = new ModelLifecycleManager({
    fetchImpl: async () => ({ ok: false }),
    resourceManager,
  })
  lifecycle.currentlyLoadedModel = 'qwen3:1.7b'

  const preparation = await lifecycle.prepareForModel('qwen2.5-coder:3b')
  assert.equal(preparation.ready, false)
  assert.equal(preparation.reason, 'cpu_fallback_memory_or_cpu_pressure')
  assert.equal(preparation.blockedReason, 'managed_model_unload_failed')
  assert.equal(lifecycle.currentlyLoadedModel, 'qwen3:1.7b')
})

test('ModelLifecycleManager fornece perfil de GPU somente quando a detecção foi confirmada', async () => {
  const snapshot = {
    gpu: {
      available: true,
      name: 'NVIDIA GeForce RTX 4060',
      vramTotalMiB: 8192,
      vramFreeMiB: 7000,
    },
    ollama: {
      status: 'offline',
      runningModels: [],
      installedModels: [],
    },
    recommendedContextSize: 4096,
    recommendedKeepAlive: '10m',
  }
  const manager = new ModelLifecycleManager({
    resourceManager: { getSnapshot: async () => snapshot },
  })
  const result = await manager.prepareForModel('qwen3:1.7b')
  assert.deepEqual(result.hardwareProfile, {
    gpu_model: 'NVIDIA GeForce RTX 4060',
    gpu_vram_mb: 8192,
  })

  const unavailable = new ModelLifecycleManager({
    resourceManager: {
      getSnapshot: async () => ({
        ...snapshot,
        gpu: { ...snapshot.gpu, available: false },
      }),
    },
  })
  const withoutGpu = await unavailable.prepareForModel('qwen3:1.7b')
  assert.equal(withoutGpu.hardwareProfile, null)
})

test('ModelLifecycleManager não carrega modelo local quando a medição de VRAM falha', async () => {
  const manager = new ModelLifecycleManager({
    resourceManager: {
      getSnapshot: async () => ({
        gpu: {
          available: false,
          name: 'GPU não confirmada',
          vramTotalMiB: 4096,
          vramUsedMiB: 0,
          vramFreeMiB: 4096,
          vramUsedPercent: 0,
        },
        ollama: {
          status: 'online',
          runningModels: [],
          installedModels: [{ name: 'qwen3:1.7b', sizeBytes: 1_200_000_000 }],
        },
        recommendedContextSize: 2048,
        recommendedKeepAlive: '2m',
      }),
    },
  })

  const preparation = await manager.prepareForModel('qwen3:1.7b')
  assert.equal(preparation.ready, false)
  assert.equal(preparation.reason, 'cpu_fallback_memory_or_cpu_pressure')
  assert.equal(preparation.blockedReason, 'gpu_probe_unavailable')
  assert.equal(preparation.hardwareProfile, null)
})

test('ModelLifecycleManager usa fallback CPU-only apenas com RAM e CPU suficientes', async () => {
  const makeManager = ({ freeBytes, cpuUsagePercent }) => new ModelLifecycleManager({
    resourceManager: {
      getSnapshot: async () => ({
        gpu: { available: false, name: 'GPU não confirmada', vramTotalMiB: 4096, vramUsedMiB: 0, vramFreeMiB: 4096, vramUsedPercent: 0 },
        ram: { freeBytes },
        cpu: { usagePercent: cpuUsagePercent, logicalCores: 8 },
        ollama: {
          status: 'online',
          runningModels: [],
          installedModels: [{ name: 'qwen3:1.7b', sizeBytes: 1_200_000_000 }],
        },
        recommendedContextSize: 4096,
        recommendedKeepAlive: '10m',
      }),
    },
  })

  const safe = await makeManager({
    freeBytes: 8 * 1024 * 1024 * 1024,
    cpuUsagePercent: 35,
  }).prepareForModel('qwen3:1.7b')
  assert.equal(safe.ready, true)
  assert.equal(safe.cpuOnly, true)
  assert.equal(safe.numGpu, 0)
  assert.equal(safe.numThread, 4)
  assert.equal(safe.contextSize, 2048)
  assert.equal(safe.keepAlive, '1m')

  const lowMemory = await makeManager({
    freeBytes: 2 * 1024 * 1024 * 1024,
    cpuUsagePercent: 35,
  }).prepareForModel('qwen3:1.7b')
  assert.equal(lowMemory.ready, false)
  assert.equal(lowMemory.reason, 'cpu_fallback_memory_or_cpu_pressure')

  const busyCpu = await makeManager({
    freeBytes: 8 * 1024 * 1024 * 1024,
    cpuUsagePercent: 96,
  }).prepareForModel('qwen3:1.7b')
  assert.equal(busyCpu.ready, false)
  assert.equal(busyCpu.reason, 'cpu_fallback_memory_or_cpu_pressure')
})
