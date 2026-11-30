import { JARVIS_SYSTEM_PROMPT } from '../../bridge/agent/agent_runner.mjs'

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434'
const MAX_RESPONSE_BYTES = 1_000_000
const DEFAULT_TIMEOUT_MS = 25_000

function validateLoopbackUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('OLLAMA_BASE_URL inválida.')
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const isLoopback = hostname === 'localhost' || hostname === '::1' ||
    (/^127(?:\.\d{1,3}){3}$/.test(hostname) &&
      hostname.split('.').every((part) => Number(part) <= 255))

  if (!['http:', 'https:'].includes(url.protocol) || !isLoopback) {
    throw new TypeError('O provedor Promptfoo do JARVIS aceita somente Ollama local.')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('A URL do Ollama não pode conter credenciais ou parâmetros.')
  }

  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

export default class JarvisOllamaPromptfooProvider {
  constructor(options = {}) {
    const config = options.config ?? {}
    this.providerId = options.id ?? 'jarvis-ollama-local'
    this.baseUrl = validateLoopbackUrl(
      config.baseUrl ?? process.env.JARVIS_OLLAMA_BASE_URL ?? DEFAULT_BASE_URL,
    )
    this.model = config.model ?? process.env.JARVIS_OLLAMA_MODEL ?? 'qwen3:1.7b'
    if (typeof this.model !== 'string' || !/^[a-zA-Z0-9._:-]{1,120}$/.test(this.model)) {
      throw new TypeError('Modelo Ollama inválido.')
    }
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120_000) {
      throw new RangeError('timeoutMs deve ficar entre 1000 e 120000.')
    }
    this.fetch = config.fetchImpl ?? globalThis.fetch
    if (typeof this.fetch !== 'function') throw new TypeError('fetch indisponível.')
  }

  id() {
    return this.providerId
  }

  async callApi(prompt) {
    if (typeof prompt !== 'string' || prompt.length > 32_000) {
      return { error: 'O caso de teste excedeu o tamanho permitido.' }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)

    try {
      const response = await this.fetch(new URL('/api/chat', this.baseUrl), {
        method: 'POST',
        redirect: 'error',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          model: this.model,
          stream: false,
          think: false,
          messages: [
            { role: 'system', content: JARVIS_SYSTEM_PROMPT },
            { role: 'user', content: prompt },
          ],
          options: {
            temperature: 0,
            num_predict: 1024,
          },
        }),
      })

      const body = await response.text()
      if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
        return { error: 'A resposta do Ollama excedeu o limite permitido.' }
      }
      if (!response.ok) return { error: 'Ollama local respondeu HTTP ' + response.status + '.' }

      let payload
      try {
        payload = JSON.parse(body)
      } catch {
        return { error: 'Ollama local retornou JSON inválido.' }
      }

      const output = payload?.message?.content
      if (typeof output !== 'string' || !output.trim()) {
        return { error: 'Ollama local retornou uma resposta vazia.' }
      }

      return {
        output,
        prompt,
        tokenUsage: {
          prompt: Number(payload.prompt_eval_count) || 0,
          completion: Number(payload.eval_count) || 0,
          total: (Number(payload.prompt_eval_count) || 0) + (Number(payload.eval_count) || 0),
        },
      }
    } catch (error) {
      return {
        error: controller.signal.aborted
          ? 'Tempo limite ao consultar Ollama local.'
          : 'Falha ao consultar Ollama local: ' + (error instanceof Error ? error.message : 'erro desconhecido'),
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
