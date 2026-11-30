import { spawn } from 'node:child_process'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { BackendType, windowControllerLock } from '../windows_automation_contract.mjs'

const ROOT = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const PYTHON_ROOT = join(ROOT, 'core', 'python')
const AUTOMATION_PYTHON = join(ROOT, 'core', 'python', '.runtime', 'windows-automation', 'Scripts', 'python.exe')
const WORKER_PATH = join(PYTHON_ROOT, 'worker_windows_automation.py')
const MAX_LINE_BYTES = 1_000_000
const DEFAULT_TIMEOUT_MS = 7000

export class WindowsAutomationWorker {
  constructor({
    spawnImpl = spawn,
    pythonPath = AUTOMATION_PYTHON,
    workerPath = WORKER_PATH,
    cwd = PYTHON_ROOT,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {}) {
    if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30_000) {
      throw new RangeError('timeoutMs deve ficar entre 500 e 30000.')
    }
    this.spawnImpl = spawnImpl
    this.pythonPath = pythonPath
    this.workerPath = workerPath
    this.cwd = cwd
    this.timeoutMs = timeoutMs
    this.child = null
    this.nextId = 0
    this.pending = new Map()
    this.stdoutBuffer = ''
    this.closed = false
  }

  ensureStarted() {
    if (this.closed) throw new Error('Worker de automação encerrado.')
    if (this.child && this.child.exitCode === null && !this.child.killed) return

    const child = this.spawnImpl(this.pythonPath, ['-u', this.workerPath], {
      cwd: this.cwd,
      windowsHide: true,
      shell: false,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        PYTHONUTF8: '1',
        PYTHONIOENCODING: 'utf-8',
      },
    })

    this.child = child
    this.stdoutBuffer = ''

    child.stdout.setEncoding('utf8')
    child.stdout.on('data', (chunk) => this.onStdout(chunk))
    child.stderr.on('data', () => {
      // Worker diagnostics are intentionally not forwarded to logs or the model.
    })
    child.on('error', () => this.failAll('Worker de automação indisponível.'))
    child.on('exit', () => {
      if (this.child === child) this.child = null
      this.failAll('Worker de automação encerrou inesperadamente.')
    })
  }

  onStdout(chunk) {
    this.stdoutBuffer += chunk
    if (Buffer.byteLength(this.stdoutBuffer, 'utf8') > MAX_LINE_BYTES) {
      this.failAll('O worker retornou uma resposta maior que o limite permitido.')
      this.child?.kill()
      return
    }

    let delimiter
    while ((delimiter = this.stdoutBuffer.indexOf('\n')) >= 0) {
      const line = this.stdoutBuffer.slice(0, delimiter)
      this.stdoutBuffer = this.stdoutBuffer.slice(delimiter + 1)
      if (!line.trim()) continue

      let response
      try {
        response = JSON.parse(line)
      } catch {
        this.failAll('O worker retornou uma resposta inválida.')
        continue
      }

      const pending = this.pending.get(response.id)
      if (!pending) continue
      this.pending.delete(response.id)
      clearTimeout(pending.timer)

      if (response.ok === true) {
        pending.resolve(response.result)
      } else {
        const message = typeof response.error?.message === 'string'
          ? response.error.message
          : 'Falha na consulta de automação.'
        pending.reject(new Error(message))
      }
    }
  }

  failAll(message) {
    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer)
      pending.reject(new Error(message))
    }
    this.pending.clear()
  }

  request(action, params = {}) {
    if (typeof action !== 'string' || !action.trim()) {
      return Promise.reject(new TypeError('Ação de automação inválida.'))
    }

    const id = String(++this.nextId)
    let payload
    try {
      payload = JSON.stringify({ id, action, params })
    } catch {
      return Promise.reject(new TypeError('Solicitação de automação não serializável.'))
    }
    if (Buffer.byteLength(payload, 'utf8') > 16_384) {
      return Promise.reject(new Error('Solicitação excede o tamanho permitido.'))
    }

    this.ensureStarted()
    const child = this.child
    if (!child?.stdin?.writable) {
      return Promise.reject(new Error('Canal do worker de automação indisponível.'))
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('Tempo limite na consulta de automação Windows.'))
      }, this.timeoutMs)

      this.pending.set(id, { resolve, reject, timer })
      child.stdin.write(payload + '\n', 'utf8', (error) => {
        if (!error) return
        const pending = this.pending.get(id)
        if (!pending) return
        this.pending.delete(id)
        clearTimeout(timer)
        reject(new Error('Não foi possível enviar a solicitação ao worker.'))
      })
    })
  }

  async close() {
    this.closed = true
    this.failAll('Worker de automação encerrado.')
    const child = this.child
    this.child = null
    if (!child || child.exitCode !== null || child.killed) return

    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        child.kill()
        resolve()
      }, 1000)
      child.once('exit', () => {
        clearTimeout(timer)
        resolve()
      })
      child.kill()
    })
  }
}

export class WindowsAutomationController {
  constructor({ worker, lock = windowControllerLock, backend = BackendType.PYWINAUTO } = {}) {
    if (!worker || typeof worker.request !== 'function') {
      throw new TypeError('worker de automação inválido.')
    }
    this.worker = worker
    this.lock = lock
    this.backend = backend
  }

  listWindows() {
    return this.worker.request('list_windows')
  }

  inspectWindow({ handle, depth = 3 } = {}) {
    if (!Number.isSafeInteger(handle) || handle <= 0) {
      return Promise.reject(new TypeError('handle deve ser um inteiro positivo.'))
    }
    if (!Number.isInteger(depth) || depth < 0 || depth > 5) {
      return Promise.reject(new RangeError('depth deve ficar entre 0 e 5.'))
    }

    const leaseTimeoutMs = Math.min(600_000, Math.max(30_000, (this.worker.timeoutMs || 7_000) + 5_000))
    return this.lock.runExclusive(
      String(handle),
      this.backend,
      () => this.worker.request('inspect_window', { handle, depth }),
      { leaseTimeoutMs },
    )
  }
}

export function createWindowsAutomationServer({ worker = new WindowsAutomationWorker() } = {}) {
  const controller = new WindowsAutomationController({ worker })
  return createSdkMcpServer({
    name: 'jarvis_pywinauto',
    version: '1.0.0',
    instructions:
      'Inspeção somente leitura da interface Windows. Não há clique, digitação, envio de teclas, shell, registro, serviço ou filesystem. Retornos de UI contêm metadados locais e só devem ser usados em uma sessão com roteamento local garantido.',
    alwaysLoad: true,
    tools: [
      tool(
        'list_windows',
        'Lista janelas visíveis com título e metadados limitados. Consulta somente leitura.',
        z.object({}).strict(),
        async () => ({
          content: [{ type: 'text', text: JSON.stringify(await controller.listWindows()) }],
        }),
      ),
      tool(
        'inspect_window',
        'Inspeciona a árvore de acessibilidade de uma janela. Não lê campos editáveis nem executa ações.',
        z.object({
          handle: z.number().int().positive(),
          depth: z.number().int().min(0).max(5).optional(),
        }).strict(),
        async ({ handle, depth = 3 }) => ({
          content: [{
            type: 'text',
            text: JSON.stringify(await controller.inspectWindow({ handle, depth })),
          }],
        }),
      ),
    ],
  })
}
