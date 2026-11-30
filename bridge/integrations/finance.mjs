import { mkdir } from 'node:fs/promises'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readBoundedResponseText } from './http.mjs'
import { dirname, join } from 'node:path'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DEFAULT_DATA_ROOT = join(ROOT, 'core', 'python', 'data', 'finance')
const MAX_RESPONSE_BYTES = 1_000_000
const MAX_DATE_RANGE_DAYS = 90

function isLoopbackHost(hostname) {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '')
  if (host === 'localhost' || host === '::1') return true
  const parts = host.split('.')
  return parts.length === 4 && parts[0] === '127' &&
    parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function validateLocalBaseUrl(value, label) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new TypeError(label + ' precisa ser uma URL válida.')
  }

  if (!['http:', 'https:'].includes(url.protocol) || !isLoopbackHost(url.hostname)) {
    throw new TypeError(label + ' deve apontar para localhost durante a fase de integração local.')
  }

  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError(label + ' não pode incluir usuário, senha, query ou fragmento.')
  }

  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  return url
}

function validateDate(value, label) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(label + ' deve usar o formato YYYY-MM-DD.')
  }

  const date = new Date(value + 'T00:00:00.000Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new TypeError(label + ' não é uma data válida.')
  }

  return date
}

function validateRange(startDate, endDate) {
  const start = validateDate(startDate, 'startDate')
  const end = validateDate(endDate, 'endDate')
  if (end < start) throw new RangeError('endDate não pode anteceder startDate.')

  const days = Math.floor((end - start) / 86_400_000) + 1
  if (days > MAX_DATE_RANGE_DAYS) {
    throw new RangeError('Consultas financeiras são limitadas a 90 dias por operação.')
  }
}

function validateLimit(value, fallback = 50) {
  if (value === undefined) return fallback
  if (!Number.isInteger(value) || value < 1 || value > 100) {
    throw new RangeError('limit deve ser um inteiro entre 1 e 100.')
  }
  return value
}

function validateDataDir(value, root = DEFAULT_DATA_ROOT) {
  if (typeof value !== 'string' || !isAbsolute(value)) {
    throw new TypeError('dataDir precisa ser um caminho absoluto.')
  }

  const resolvedRoot = resolve(root)
  const resolvedPath = resolve(value)
  const rel = relative(resolvedRoot, resolvedPath)
  if (!rel || rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) {
    throw new TypeError('dataDir deve ficar em um subdiretório dedicado de dados financeiros.')
  }

  return resolvedPath
}

function safeAccount(account) {
  return {
    id: String(account.id ?? ''),
    name: String(account.name ?? ''),
    type: String(account.type ?? ''),
    currencyCode: account.currency_code ? String(account.currency_code) : null,
    balance: account.current_balance ?? account.balance ?? null,
    active: account.active !== false,
    source: 'firefly-iii',
    untrusted: true,
  }
}

export class FireflyIIIProvider {
  constructor({
    baseUrl,
    token,
    fetchImpl = globalThis.fetch,
    timeoutMs = 7000,
    maxResponseBytes = MAX_RESPONSE_BYTES,
  } = {}) {
    this.baseUrl = validateLocalBaseUrl(baseUrl, 'JARVIS_FIREFLY_BASE_URL')
    if (typeof token !== 'string' || token.length < 16 || token.length > 4096) {
      throw new TypeError('Token do Firefly III ausente ou inválido.')
    }
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl inválido.')
    if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30_000) {
      throw new RangeError('timeoutMs deve ficar entre 500 e 30000.')
    }

    this.token = token
    this.fetch = fetchImpl
    this.timeoutMs = timeoutMs
    this.maxResponseBytes = maxResponseBytes
    this.name = 'firefly-iii'
  }

  async request(path, query = {}) {
    const url = new URL(path, this.baseUrl)
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== null) url.searchParams.set(key, String(value))
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(new Error('Request timeout')), this.timeoutMs)

    try {
      const response = await this.fetch(url, {
        method: 'GET',
        headers: {
          Accept: 'application/vnd.api+json',
          Authorization: 'Bearer ' + this.token,
        },
        signal: controller.signal,
        redirect: 'error',
      })

      const body = await readBoundedResponseText(response, this.maxResponseBytes, 'Firefly III')
      if (!response.ok) {
        throw new Error('Firefly III respondeu HTTP ' + response.status + '.')
      }

      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        throw new Error('Firefly III retornou JSON inválido.')
      }

      return payload
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Tempo limite ao consultar Firefly III.')
      if (error instanceof TypeError || error instanceof RangeError) throw error
      throw new Error('Falha na consulta ao Firefly III: ' + error.message)
    } finally {
      clearTimeout(timer)
    }
  }

  async getAccounts({ limit } = {}) {
    const payload = await this.request('api/v1/accounts', {
      type: 'all',
      limit: validateLimit(limit),
    })

    if (!Array.isArray(payload.data)) throw new Error('Resposta de contas do Firefly III inválida.')
    return payload.data.map((item) => safeAccount({
      id: item.id,
      ...item.attributes,
    }))
  }

  async getTransactions({ startDate, endDate, limit } = {}) {
    validateRange(startDate, endDate)
    const payload = await this.request('api/v1/transactions', {
      start: startDate,
      end: endDate,
      limit: validateLimit(limit),
    })

    if (!Array.isArray(payload.data)) throw new Error('Resposta de transações do Firefly III inválida.')
    return payload.data.map((item) => ({
      id: String(item.id ?? ''),
      groupTitle: String(item.attributes?.group_title ?? ''),
      date: String(item.attributes?.created_at ?? item.attributes?.date ?? ''),
      transactions: Array.isArray(item.attributes?.transactions)
        ? item.attributes.transactions.map((transaction) => ({
            type: String(transaction.type ?? ''),
            amount: String(transaction.amount ?? ''),
            currencyCode: String(transaction.currency_code ?? ''),
            description: String(transaction.description ?? ''),
            source: 'firefly-iii',
            untrusted: true,
          }))
        : [],
      source: 'firefly-iii',
      untrusted: true,
    }))
  }
}

export class ActualBudgetProvider {
  constructor({
    serverUrl,
    password,
    syncId,
    dataDir = join(DEFAULT_DATA_ROOT, 'actual-budget'),
    dataRoot = DEFAULT_DATA_ROOT,
    apiLoader = () => import('@actual-app/api'),
  } = {}) {
    this.serverUrl = validateLocalBaseUrl(serverUrl, 'JARVIS_ACTUAL_SERVER_URL')
    if (typeof password !== 'string' || password.length < 1 || password.length > 4096) {
      throw new TypeError('Senha do servidor Actual Budget ausente ou inválida.')
    }
    if (typeof syncId !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(syncId)) {
      throw new TypeError('JARVIS_ACTUAL_SYNC_ID precisa ser um UUID válido.')
    }

    this.password = password
    this.syncId = syncId
    this.dataDir = validateDataDir(dataDir, dataRoot)
    this.apiLoader = apiLoader
    this.api = null
    this.initialized = false
    this.initializing = null
    this.closing = false
    this.closed = false
    this.name = 'actual-budget'
  }

  async initialize() {
    if (this.closed || this.closing) throw new Error('Sessão do Actual Budget está encerrando ou encerrada.')
    if (this.initialized) return
    if (this.initializing) return this.initializing

    this.initializing = (async () => {
      await mkdir(this.dataDir, { recursive: true })
      const imported = await this.apiLoader()
      const api = imported.default ?? imported
      if (typeof api.init !== 'function' ||
          typeof api.downloadBudget !== 'function' ||
          typeof api.getAccounts !== 'function' ||
          typeof api.shutdown !== 'function') {
        throw new Error('O cliente @actual-app/api não oferece os métodos necessários.')
      }

      try {
        await api.init({
          serverURL: this.serverUrl.href.replace(/\/$/, ''),
          password: this.password,
          dataDir: this.dataDir,
          verbose: false,
        })
        await api.downloadBudget(this.syncId)
      } catch {
        try {
          await api.shutdown()
        } catch {
          // A falha de shutdown não deve mascarar a causa da inicialização.
        }
        throw new Error('Não foi possível inicializar o orçamento do Actual Budget.')
      }

      this.api = api
      this.initialized = true
    })()

    try {
      await this.initializing
    } finally {
      this.initializing = null
    }
  }

  async getAccounts() {
    await this.initialize()
    const accounts = await this.api.getAccounts()
    if (!Array.isArray(accounts)) throw new Error('Actual Budget retornou uma lista de contas inválida.')
    return accounts.map((account) => ({
      id: String(account.id ?? ''),
      name: String(account.name ?? ''),
      type: String(account.type ?? ''),
      offBudget: Boolean(account.offbudget),
      closed: Boolean(account.closed),
      balance: account.balance ?? null,
      source: 'actual-budget',
      untrusted: true,
    }))
  }

  async getTransactions({ accountId, startDate, endDate } = {}) {
    if (typeof accountId !== 'string' || accountId.length < 1 || accountId.length > 100) {
      throw new TypeError('accountId inválido.')
    }
    validateRange(startDate, endDate)
    await this.initialize()

    if (typeof this.api.getTransactions !== 'function') {
      throw new Error('A versão do Actual Budget não oferece consulta de transações.')
    }

    const items = await this.api.getTransactions(accountId, startDate, endDate)
    if (!Array.isArray(items)) throw new Error('Actual Budget retornou transações inválidas.')
    return items.map((transaction) => ({
      id: String(transaction.id ?? ''),
      date: String(transaction.date ?? ''),
      amount: transaction.amount ?? null,
      payee: String(transaction.payee ?? ''),
      category: String(transaction.category ?? ''),
      notes: String(transaction.notes ?? ''),
      cleared: Boolean(transaction.cleared),
      source: 'actual-budget',
      untrusted: true,
    }))
  }

  async close() {
    if (this.closed) return
    this.closing = true

    const initialization = this.initializing
    if (initialization) {
      try {
        await initialization
      } catch {
        // Uma falha de inicialização já foi reportada ao chamador original.
      }
    }

    if (this.closed) return
    if (!this.api || !this.initialized) {
      this.closed = true
      return
    }

    const api = this.api
    this.api = null
    this.initialized = false
    this.closed = true
    try {
      await api.shutdown()
    } catch {
      throw new Error('Falha ao encerrar a sessão do Actual Budget.')
    }
  }
}

export function createFinanceProvider({ config, getCredential, env = process.env, apiLoader } = {}) {
  if (!config?.finance?.enabled) throw new Error('Integração financeira desativada.')
  if (config.finance.accessMode !== 'read-only' ||
      config.finance.allowTransactionCreation !== false ||
      config.finance.allowTransfers !== false ||
      config.finance.autoSync !== false) {
    throw new Error('Configuração financeira insegura: somente leitura é permitido.')
  }

  if (config.finance.primary === 'actual-budget') {
    if (!env.JARVIS_ACTUAL_SERVER_URL || !env.JARVIS_ACTUAL_SYNC_ID) {
      throw new Error('Actual Budget exige JARVIS_ACTUAL_SERVER_URL e JARVIS_ACTUAL_SYNC_ID.')
    }
    const password = getCredential('actual')
    if (!password) throw new Error('Credencial do servidor Actual Budget ausente.')
    return new ActualBudgetProvider({
      serverUrl: env.JARVIS_ACTUAL_SERVER_URL,
      syncId: env.JARVIS_ACTUAL_SYNC_ID,
      password,
      apiLoader,
    })
  }

  if (config.finance.primary === 'firefly-iii') {
    const token = getCredential('firefly')
    if (!token) throw new Error('Token Firefly III ausente.')
    return new FireflyIIIProvider({
      baseUrl: env.JARVIS_FIREFLY_BASE_URL,
      token,
    })
  }

  throw new Error('Provedor financeiro não suportado.')
}
