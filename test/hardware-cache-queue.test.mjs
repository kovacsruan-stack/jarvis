import test from 'node:test'
import assert from 'node:assert/strict'
import { ResponseCache, TaskQueue, HardwareResourceManager } from '../bridge/agent/hardware_optimizer.mjs'

test('ResponseCache: armazena, recupera e respeita eviction LRU', () => {
  const cache = new ResponseCache({ maxEntries: 2, defaultTtlMs: 5000 })

  cache.set('key1', 'valor1')
  cache.set('key2', 'valor2')

  assert.equal(cache.get('key1'), 'valor1')
  assert.equal(cache.has('key2'), true)

  // Inserir terceira chave deve descartar key2 (pois key1 foi acessada recentemente)
  cache.set('key3', 'valor3')

  assert.equal(cache.has('key1'), true)
  assert.equal(cache.has('key3'), true)
  assert.equal(cache.has('key2'), false) // key2 foi evictada

  const stats = cache.getStats()
  assert.equal(stats.size, 2)
  assert.equal(stats.hits >= 1, true)
})

test('ResponseCache: expira itens com base no TTL', async () => {
  const cache = new ResponseCache({ maxEntries: 10, defaultTtlMs: 40 })

  cache.set('temp', 'vai expirar', 40)
  assert.equal(cache.get('temp'), 'vai expirar')

  await new Promise((r) => setTimeout(r, 60))

  assert.equal(cache.get('temp'), null)
  assert.equal(cache.has('temp'), false)
})

test('TaskQueue: executa tarefas sequencialmente respeitando maxConcurrency=1', async () => {
  const queue = new TaskQueue({ maxConcurrency: 1 })
  const executionOrder = []

  const t1 = queue.enqueue(async () => {
    await new Promise((r) => setTimeout(r, 40))
    executionOrder.push('t1')
    return 1
  }, 'task1')

  const t2 = queue.enqueue(async () => {
    await new Promise((r) => setTimeout(r, 20))
    executionOrder.push('t2')
    return 2
  }, 'task2')

  const [res1, res2] = await Promise.all([t1, t2])

  assert.equal(res1, 1)
  assert.equal(res2, 2)
  assert.deepEqual(executionOrder, ['t1', 't2'])

  const stats = queue.getStats()
  assert.equal(stats.totalProcessed, 2)
  assert.equal(stats.activeWorkers, 0)
})

test('HardwareResourceManager: suporta probe de pagefile/memoria virtual', async () => {
  const mockPagefileProbe = async () => ({
    allocatedBaseSizeMB: 43000,
    currentUsageMB: 2300,
    peakUsageMB: 25000,
  })

  const manager = new HardwareResourceManager({
    memoryProbe: () => ({ totalBytes: 16 * 1024 * 1024 * 1024, freeBytes: 8 * 1024 * 1024 * 1024 }),
    gpuProbe: async () => ({ available: true, devices: [{ name: 'GTX 1650', memoryTotalMiB: 4096, memoryUsedMiB: 1200 }] }),
    cpuProbe: async () => 15,
    ollamaProbe: async () => ({ status: 'available', runningModels: [] }),
    pagefileProbe: mockPagefileProbe,
  })

  const snapshot = await manager.getSnapshot()
  assert.ok(snapshot.virtualMemory)
  assert.equal(snapshot.virtualMemory.allocatedBaseSizeMB, 43000)
  assert.equal(snapshot.virtualMemory.currentUsageMB, 2300)
})

test('TaskQueue: rejeita tarefas excedentes sem crescimento ilimitado da fila', async () => {
  const queue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 1 })
  let releaseActive
  const activeGate = new Promise((resolve) => { releaseActive = resolve })

  const active = queue.enqueue(() => activeGate, 'active')
  const waiting = queue.enqueue(async () => 'waiting', 'waiting')

  await assert.rejects(
    queue.enqueue(async () => 'overflow', 'overflow'),
    /Fila de execução cheia/,
  )

  releaseActive('active')
  const results = await Promise.all([active, waiting])
  assert.deepEqual(results, ['active', 'waiting'])
  assert.equal(queue.getStats().totalRejected, 1)
  assert.equal(queue.getStats().queueLength, 0)
})

test('TaskQueue: valida limites de concorrência e tipo de tarefa', async () => {
  assert.throws(() => new TaskQueue({ maxConcurrency: 0 }), /maxConcurrency/)
  assert.throws(() => new TaskQueue({ maxQueueLength: 101 }), /maxQueueLength/)
  const queue = new TaskQueue()
  await assert.rejects(queue.enqueue('not-a-function'), /taskFn/)
})

test('TaskQueue: cancela tarefas pendentes sem executar nem bloquear a fila', async () => {
  const queue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 3 })
  let releaseActive
  const activeGate = new Promise((resolve) => { releaseActive = resolve })
  const controller = new AbortController()
  let cancelledTaskExecuted = false

  const active = queue.enqueue(() => activeGate, 'active')
  const cancelled = queue.enqueue(
    async () => {
      cancelledTaskExecuted = true
      return 'should-not-run'
    },
    'cancelled',
    { signal: controller.signal },
  )
  const waiting = queue.enqueue(async () => 'waiting', 'waiting')

  controller.abort()
  await assert.rejects(cancelled, (error) => error.name === 'AbortError')
  assert.equal(queue.getQueueLength(), 1)
  assert.equal(cancelledTaskExecuted, false)

  releaseActive('active')
  assert.deepEqual(await Promise.all([active, waiting]), ['active', 'waiting'])
  assert.equal(queue.getStats().totalCancelled, 1)
  assert.equal(queue.getStats().totalProcessed, 2)
  assert.equal(queue.getStats().activeWorkers, 0)
})

test('TaskQueue: rejeita imediatamente sinais já abortados e contabiliza cancelamentos', async () => {
  const queue = new TaskQueue()
  const controller = new AbortController()
  controller.abort()

  await assert.rejects(
    queue.enqueue(async () => 'never', 'already-cancelled', { signal: controller.signal }),
    (error) => error.name === 'AbortError',
  )

  assert.equal(queue.getQueueLength(), 0)
  assert.equal(queue.getStats().totalCancelled, 1)
  assert.equal(queue.getStats().totalProcessed, 0)
})

test('TaskQueue: propaga cancelamento de tarefa ativa e mantém a fila saudável', async () => {
  const queue = new TaskQueue({ maxConcurrency: 1, maxQueueLength: 2 })
  const controller = new AbortController()
  const active = queue.enqueue(
    async () => {
      await new Promise((resolve) => setTimeout(resolve, 10))
      if (controller.signal.aborted) {
        const error = new Error('Execução cancelada.')
        error.name = 'AbortError'
        throw error
      }
      return 'unexpected'
    },
    'active-cancellable',
    { signal: controller.signal },
  )
  const next = queue.enqueue(async () => 'next', 'next')

  controller.abort()
  await assert.rejects(active, (error) => error.name === 'AbortError')
  assert.equal(await next, 'next')
  assert.equal(queue.getStats().totalCancelled, 1)
  assert.equal(queue.getStats().activeWorkers, 0)
})

test('ResponseCache valida limites e recusa entradas excessivas ou não serializáveis', () => {
  assert.throws(() => new ResponseCache({ maxEntries: 0 }), /maxEntries/)
  assert.throws(() => new ResponseCache({ defaultTtlMs: Number.NaN }), /defaultTtlMs/)
  const cache = new ResponseCache({ maxEntries: 2, maxValueBytes: 128 })
  assert.throws(() => cache.set('invalid-ttl', 'x', 0), /ttlMs/)
  assert.equal(cache.set('oversized', 'x'.repeat(256)), false)
  const cyclic = {}
  cyclic.self = cyclic
  assert.equal(cache.set('cyclic', cyclic), false)
})
