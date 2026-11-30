import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import {
  BackendType,
  WindowControllerLock,
} from '../bridge/windows_automation_contract.mjs'
import {
  WindowsAutomationController,
  WindowsAutomationWorker,
} from '../bridge/integrations/windows-automation.mjs'

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function createFakeSpawn(onRequest = () => {}) {
  const children = []
  const spawnImpl = () => {
    const child = new EventEmitter()
    child.exitCode = null
    child.killed = false
    child.stdin = new PassThrough()
    child.stdout = new PassThrough()
    child.stderr = new PassThrough()
    child.requests = []
    child.respond = (response) => child.stdout.write(JSON.stringify(response) + '\n')
    child.kill = () => {
      if (child.killed) return false
      child.killed = true
      child.exitCode = 1
      child.emit('exit', 1, null)
      return true
    }

    let input = ''
    child.stdin.setEncoding('utf8')
    child.stdin.on('data', (chunk) => {
      input += chunk
      let newline
      while ((newline = input.indexOf('\n')) >= 0) {
        const line = input.slice(0, newline)
        input = input.slice(newline + 1)
        const request = JSON.parse(line)
        child.requests.push(request)
        onRequest(child, request)
      }
    })

    children.push(child)
    return child
  }
  return { spawnImpl, children }
}

test('lease expirado pode ser recuperado por outro controlador depois do prazo', () => {
  let now = 1000
  const lock = new WindowControllerLock({ now: () => now })
  lock.acquire(123, BackendType.WINDOWS_MCP_SERVER, 50)
  assert.equal(lock.getActiveController(123), BackendType.WINDOWS_MCP_SERVER)

  now += 51
  assert.equal(lock.getActiveController(123), null)
  assert.equal(lock.acquire(123, BackendType.PYWINAUTO, 50), true)
  assert.equal(lock.getActiveController(123), BackendType.PYWINAUTO)
})

test('controlador diferente não consegue liberar lock alheio', () => {
  const lock = new WindowControllerLock()
  lock.acquire('Notepad', BackendType.WINDOWS_MCP_SERVER)
  assert.equal(lock.release('Notepad', BackendType.PYWINAUTO), false)
  assert.equal(lock.getActiveController('Notepad'), BackendType.WINDOWS_MCP_SERVER)
})

test('lease inválido, identificador vazio e controlador desconhecido são rejeitados', () => {
  const lock = new WindowControllerLock()
  for (const lease of [0, -1, 1.5, Number.NaN, 600_001]) {
    assert.throws(() => lock.acquire('window', BackendType.PYWINAUTO, lease), /Lease/)
  }
  assert.throws(() => lock.acquire(' ', BackendType.PYWINAUTO), /Identificador/)
  assert.throws(() => lock.acquire('window', 'unknown-backend'), /Controlador/)
})

test('heartbeat mantém a janela reservada durante operação mais longa que o lease', async () => {
  const lock = new WindowControllerLock()
  let finished = false
  const first = lock.runExclusive(
    'window-1',
    BackendType.PYWINAUTO,
    async () => {
      await delay(90)
      finished = true
      return 'done'
    },
    { leaseTimeoutMs: 30 },
  )

  await delay(50)
  assert.equal(lock.getActiveController('window-1'), BackendType.PYWINAUTO)
  assert.throws(
    () => lock.acquire('window-1', BackendType.FLAUI_MCP, 30),
    /Conflito de automação/,
  )
  assert.equal(await first, 'done')
  assert.equal(finished, true)
  assert.equal(lock.getActiveController('window-1'), null)
})

test('duas requisições simultâneas do mesmo controlador na mesma janela são serializadas por negação segura', async () => {
  const lock = new WindowControllerLock()
  let resolveFirst
  const worker = {
    timeoutMs: 1000,
    request: () => new Promise((resolve) => { resolveFirst = resolve }),
  }
  const controller = new WindowsAutomationController({ worker, lock })
  const first = controller.inspectWindow({ handle: 77, depth: 2 })
  await Promise.resolve()

  await assert.rejects(
    controller.inspectWindow({ handle: 77, depth: 2 }),
    /operação de automação em andamento/,
  )
  resolveFirst({ handle: 77, controls: [], read_only: true })
  assert.equal((await first).handle, 77)
  assert.equal(lock.getActiveController(77), null)
})

test('controladores diferentes não inspecionam simultaneamente a mesma janela', async () => {
  const lock = new WindowControllerLock()
  let resolveFirst
  const firstController = new WindowsAutomationController({
    worker: { timeoutMs: 1000, request: () => new Promise((resolve) => { resolveFirst = resolve }) },
    lock,
    backend: BackendType.WINDOWS_MCP_SERVER,
  })
  const secondController = new WindowsAutomationController({
    worker: { timeoutMs: 1000, request: async () => ({}) },
    lock,
    backend: BackendType.FLAUI_MCP,
  })
  const first = firstController.inspectWindow({ handle: 88 })
  await Promise.resolve()
  await assert.rejects(secondController.inspectWindow({ handle: 88 }), /Conflito de automação|operação de automação em andamento/)
  resolveFirst({ handle: 88 })
  await first
})

test('worker correlaciona respostas de requisições simultâneas mesmo fora de ordem', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  const first = worker.request('list_windows')
  const second = worker.request('inspect_window', { handle: 9, depth: 1 })
  await delay(0)
  const child = children[0]

  assert.equal(child.requests.length, 2)
  child.respond({ id: child.requests[1].id, ok: true, result: { sequence: 2 } })
  child.respond({ id: child.requests[0].id, ok: true, result: { sequence: 1 } })
  assert.deepEqual(await Promise.all([first, second]), [{ sequence: 1 }, { sequence: 2 }])
  await worker.close()
})

test('worker encerrado durante requisição rejeita pendências', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  const pending = worker.request('list_windows')
  await delay(0)
  children[0].kill()
  await assert.rejects(pending, /encerrou inesperadamente/)
  assert.equal(worker.pending.size, 0)
  await worker.close()
})

test('resposta tardia após timeout é descartada e não resolve uma chamada posterior', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 500 })
  const timedOut = worker.request('list_windows')
  await delay(0)
  const child = children[0]
  await assert.rejects(timedOut, /Tempo limite/)
  assert.equal(worker.pending.size, 0)

  child.respond({ id: child.requests[0].id, ok: true, result: { stale: true } })
  const next = worker.request('list_windows')
  await delay(0)
  child.respond({ id: child.requests[1].id, ok: true, result: { fresh: true } })
  assert.deepEqual(await next, { fresh: true })
  await worker.close()
})

test('worker rejeita JSON malformado e limpa as requisições pendentes', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  const pending = worker.request('list_windows')
  await delay(0)
  children[0].stdout.write('{not-json}\n')
  await assert.rejects(pending, /resposta inválida/)
  assert.equal(worker.pending.size, 0)
  await worker.close()
})

test('worker rejeita respostas maiores que 1 MB e encerra o processo comprometido', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  const pending = worker.request('list_windows')
  await delay(0)
  children[0].stdout.write('x'.repeat(1_000_001))
  await assert.rejects(pending, /maior que o limite/)
  assert.equal(children[0].killed, true)
  assert.equal(worker.pending.size, 0)
  await worker.close()
})

test('worker valida tamanho da solicitação antes de inicializar processo', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  await assert.rejects(worker.request('x'.repeat(17_000)), /excede o tamanho/)
  assert.equal(children.length, 0)
  await worker.close()
})

test('worker rejeita requisição não serializável sem iniciar processo', async () => {
  const { spawnImpl, children } = createFakeSpawn()
  const worker = new WindowsAutomationWorker({ spawnImpl, timeoutMs: 1000 })
  const params = {}
  params.self = params
  await assert.rejects(worker.request('inspect_window', params), /não serializável/)
  assert.equal(children.length, 0)
  await worker.close()
})
