/**
 * JARVIS — Local web diagnostic.
 * Reads bounded responses from loopback only; redirects and external hosts are blocked.
 */

import { z } from 'zod'

const MAX_RESPONSE_BYTES = 2 * 1024 * 1024
const MIN_TIMEOUT_MS = 500
const MAX_TIMEOUT_MS = 10_000

function isLoopbackUrl(url) {
  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1'
}

async function readBoundedBody(response) {
  const contentLengthHeader = response.headers?.get?.('content-length')
  const declaredLength = contentLengthHeader ? Number(contentLengthHeader) : null
  if (Number.isFinite(declaredLength) && declaredLength > MAX_RESPONSE_BYTES) {
    const error = new RangeError('response_too_large')
    error.code = 'RESPONSE_TOO_LARGE'
    throw error
  }

  if (response.body?.getReader) {
    const reader = response.body.getReader()
    const chunks = []
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        totalBytes += value.byteLength
        if (totalBytes > MAX_RESPONSE_BYTES) {
          await reader.cancel().catch(() => {})
          const error = new RangeError('response_too_large')
          error.code = 'RESPONSE_TOO_LARGE'
          throw error
        }
        chunks.push(value)
      }
    } finally {
      reader.releaseLock?.()
    }

    const combined = new Uint8Array(totalBytes)
    let offset = 0
    for (const chunk of chunks) {
      combined.set(chunk, offset)
      offset += chunk.byteLength
    }
    return {
      text: new TextDecoder('utf-8', { fatal: false }).decode(combined),
      bytes: totalBytes,
    }
  }

  if (typeof response.text !== 'function') {
    throw new TypeError('response_body_unavailable')
  }
  const text = await response.text()
  const bytes = Buffer.byteLength(text, 'utf8')
  if (bytes > MAX_RESPONSE_BYTES) {
    const error = new RangeError('response_too_large')
    error.code = 'RESPONSE_TOO_LARGE'
    throw error
  }
  return { text, bytes }
}

export class LocalWebDiagnostic {
  constructor({ fetchImpl = globalThis.fetch } = {}) {
    if (typeof fetchImpl !== 'function') throw new TypeError('fetchImpl precisa ser uma função.')
    this.fetchImpl = fetchImpl
  }

  async inspectLocalWebApp({ url = 'http://127.0.0.1:5173', timeoutMs = 3000 } = {}) {
    if (typeof url !== 'string' || !url.trim() || url.length > 2048) {
      throw new TypeError('URL precisa conter de 1 a 2.048 caracteres.')
    }
    if (!Number.isInteger(timeoutMs) || timeoutMs < MIN_TIMEOUT_MS || timeoutMs > MAX_TIMEOUT_MS) {
      throw new RangeError(`timeoutMs deve estar entre ${MIN_TIMEOUT_MS} e ${MAX_TIMEOUT_MS}.`)
    }

    let parsedUrl
    try {
      parsedUrl = new URL(url)
    } catch {
      throw new Error('URL inválida.')
    }

    if (
      !['http:', 'https:'].includes(parsedUrl.protocol) ||
      parsedUrl.username ||
      parsedUrl.password ||
      !isLoopbackUrl(parsedUrl)
    ) {
      throw new Error('[SecurityViolation] Apenas HTTP(S) em localhost, 127.0.0.1 ou ::1 é permitido.')
    }

    const displayUrl = parsedUrl.origin + parsedUrl.pathname
    const start = Date.now()

    try {
      const response = await this.fetchImpl(parsedUrl.toString(), {
        signal: AbortSignal.timeout(timeoutMs),
        redirect: 'error',
        headers: { accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.1' },
      })

      const responseTimeMs = Date.now() - start
      const contentType = response.headers?.get?.('content-type') || ''
      const issues = []

      if (response.status >= 300 && response.status < 400) {
        issues.push('redirect_blocked')
        return {
          url: displayUrl,
          status: response.status,
          ok: false,
          responseTimeMs,
          contentType,
          contentLength: 0,
          hasErrorOverlay: true,
          issues,
          diagnosedAt: new Date().toISOString(),
        }
      }

      if (response.url) {
        let finalUrl
        try {
          finalUrl = new URL(response.url)
        } catch {
          issues.push('invalid_final_url')
        }
        if (finalUrl && !isLoopbackUrl(finalUrl)) issues.push('external_redirect_blocked')
      }

      if (response.ok !== true) issues.push(`HTTP_STATUS_${response.status}`)

      let body
      try {
        body = await readBoundedBody(response)
      } catch (error) {
        if (error.code === 'RESPONSE_TOO_LARGE') {
          issues.push('response_too_large')
          return {
            url: displayUrl,
            status: response.status,
            ok: false,
            responseTimeMs,
            contentType,
            contentLength: MAX_RESPONSE_BYTES,
            hasErrorOverlay: true,
            issues,
            diagnosedAt: new Date().toISOString(),
          }
        }
        throw error
      }

      if (issues.includes('external_redirect_blocked')) {
        return {
          url: displayUrl,
          status: response.status,
          ok: false,
          responseTimeMs,
          contentType,
          contentLength: body.bytes,
          hasErrorOverlay: true,
          issues,
          diagnosedAt: new Date().toISOString(),
        }
      }

      if (body.text.includes('[vite] connecting...') && body.text.includes('Error:')) {
        issues.push('vite_runtime_overlay_error')
      }
      if (
        body.text.includes('Uncaught Error:') ||
        body.text.includes('ReferenceError:') ||
        body.text.includes('SyntaxError:')
      ) {
        issues.push('javascript_unhandled_exception')
      }
      if (body.text.trim().length < 50 && response.ok === true) {
        issues.push('blank_or_truncated_html')
      }

      return {
        url: displayUrl,
        status: response.status,
        ok: response.ok === true && issues.length === 0,
        responseTimeMs,
        contentType,
        contentLength: body.bytes,
        hasErrorOverlay: issues.length > 0,
        issues,
        diagnosedAt: new Date().toISOString(),
      }
    } catch (error) {
      return {
        url: displayUrl,
        status: null,
        ok: false,
        error: error?.name === 'TimeoutError' ? 'timeout' : 'connection_failed',
        hasErrorOverlay: false,
        issues: ['server_unreachable_or_offline'],
        diagnosedAt: new Date().toISOString(),
      }
    }
  }
}

export function createVisualVerificationToolDefinitions(options = {}) {
  const diagnostic = new LocalWebDiagnostic(options)
  return [
    {
      name: 'inspect_local_web_app',
      description: 'Inspeciona uma aplicação HTTP local em loopback, bloqueia redirects e limita a resposta a 2 MB.',
      inputSchema: z.object({
        url: z.string().min(1).max(2048).default('http://127.0.0.1:5173'),
        timeoutMs: z.number().int().min(MIN_TIMEOUT_MS).max(MAX_TIMEOUT_MS).default(3000),
      }),
      handler: async (args) => diagnostic.inspectLocalWebApp(args),
    },
  ]
}
