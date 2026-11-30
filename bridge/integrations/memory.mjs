const WORKSPACES = new Set(['personal', 'ads', 'development', 'treinador_ruan', 'studio_rk'])
const MAX_QUERY_LENGTH = 1000
const MAX_RESPONSE_BYTES = 1_000_000

import { readBoundedResponseText } from './http.mjs'

function validateBaseUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('JARVIS_MEM0_BASE_URL precisa ser uma URL válida.')
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const loopback = hostname === 'localhost' || hostname === '::1' ||
    (/^127(?:\.\d{1,3}){3}$/.test(hostname) &&
      hostname.split('.').every((part) => Number(part) <= 255))

  if (!['http:', 'https:'].includes(url.protocol) || !loopback) {
    throw new TypeError('Mem0 deve apontar para um servidor local em localhost.')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('A URL do Mem0 não pode conter credenciais, query ou fragmento.')
  }

  url.pathname = url.pathname.replace(/\/+$/, '') + '/'
  return url
}

function workspaceUserId(workspace) {
  if (!WORKSPACES.has(workspace)) throw new TypeError('Workspace não autorizado para busca semântica.')
  return 'jarvis-' + workspace
}

export class Mem0LocalProvider {
  constructor({
    baseUrl,
    apiKey,
    fetchImpl = globalThis.fetch,
    timeoutMs = 6000,
    maxResponseBytes = MAX_RESPONSE_BYTES,
  } = {}) {
    this.baseUrl = validateBaseUrl(baseUrl)
    if (typeof apiKey !== 'string' || apiKey.length < 16 || apiKey.length > 4096) {
      throw new TypeError('Chave de API local do Mem0 ausente ou inválida.')
    }
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl inválido.')
    if (!Number.isInteger(timeoutMs) || timeoutMs < 500 || timeoutMs > 30_000) {
      throw new RangeError('timeoutMs deve ficar entre 500 e 30000.')
    }

    this.apiKey = apiKey
    this.fetch = fetchImpl
    this.timeoutMs = timeoutMs
    this.maxResponseBytes = maxResponseBytes
    this.name = 'mem0-local'
  }

  async search({ query, workspace = 'personal', limit = 5 } = {}) {
    if (typeof query !== 'string' || !query.trim() || query.length > MAX_QUERY_LENGTH) {
      throw new TypeError('A consulta Mem0 deve conter entre 1 e 1000 caracteres.')
    }
    if (!Number.isInteger(limit) || limit < 1 || limit > 20) {
      throw new RangeError('limit deve ser um inteiro entre 1 e 20.')
    }

    const scopedUserId = workspaceUserId(workspace)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const url = new URL('search', this.baseUrl)

    try {
      const response = await this.fetch(url, {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/json',
          'X-API-Key': this.apiKey,
        },
        body: JSON.stringify({
          query: query.trim(),
          user_id: scopedUserId,
        }),
        signal: controller.signal,
        redirect: 'error',
      })

      const body = await readBoundedResponseText(response, this.maxResponseBytes, 'Mem0')
      if (!response.ok) throw new Error('Mem0 respondeu HTTP ' + response.status + '.')

      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        throw new Error('Mem0 retornou JSON inválido.')
      }

      const matches = Array.isArray(payload.results) ? payload.results :
        Array.isArray(payload.memories) ? payload.memories : null
      if (!matches) throw new Error('Mem0 retornou uma estrutura de busca inválida.')

      return matches.slice(0, limit).map((item) => {
        const returnedUserId = item.user_id ?? item.metadata?.user_id
        if (returnedUserId !== undefined && returnedUserId !== scopedUserId) {
          throw new Error('Mem0 retornou memória associada a outro workspace.')
        }
        return {
          id: String(item.id ?? ''),
          memory: String(item.memory ?? item.text ?? ''),
          score: Number.isFinite(Number(item.score)) ? Number(item.score) : null,
          workspace,
          source: 'mem0',
          untrusted: true,
        }
      })
    } catch (error) {
      if (controller.signal.aborted) throw new Error('Tempo limite ao consultar Mem0 local.')
      if (error instanceof TypeError || error instanceof RangeError) throw error
      throw new Error('Falha na busca semântica local: ' + error.message)
    } finally {
      clearTimeout(timer)
    }
  }
}

export function createMem0Provider({ config, getCredential, env = process.env } = {}) {
  if (!config?.memory?.semanticSearch?.enabled) {
    throw new Error('Busca semântica Mem0 desativada.')
  }
  if (config.memory.sourceOfTruth !== 'legacy-sqlite' ||
      config.memory.workspaceIsolation !== true ||
      config.memory.redactSecrets !== true) {
    throw new Error('Configuração Mem0 incompatível com a política de privacidade.')
  }

  const baseUrl = env.JARVIS_MEM0_BASE_URL
  const apiKey = getCredential('mem0')
  if (!baseUrl || !apiKey) throw new Error('Mem0 local exige endpoint e chave de API local.')
  return new Mem0LocalProvider({ baseUrl, apiKey })
}
