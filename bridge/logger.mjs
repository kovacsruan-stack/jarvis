/**
 * JARVIS 4.0 — Structured Logger with Correlation IDs and Secret Redaction.
 *
 * Emits clean structured logs (JSON when JARVIS_LOG_FORMAT=json, compact
 * key=value lines by default) while automatically scrubbing API keys and tokens.
 */

import { randomUUID } from 'node:crypto'

const SECRET_PATTERN = /\b(?:sk-(?:proj-|live-|test-)?[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{28,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|Bearer\s+[A-Za-z0-9._-]{16,})\b/g

export function redactLogValue(value) {
  if (typeof value === 'string') {
    return value.replace(SECRET_PATTERN, '[REDACTED]')
  }
  if (value instanceof Error) {
    return redactLogValue(value.message || String(value))
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => redactLogValue(item))
  }
  if (value && typeof value === 'object') {
    const out = {}
    for (const [k, v] of Object.entries(value)) {
      if (/(?:token|secret|password|apikey|api_key|authorization|cookie)/i.test(k)) {
        out[k] = '[REDACTED]'
      } else {
        out[k] = redactLogValue(v)
      }
    }
    return out
  }
  return value
}

export function createCorrelationId(prefix = 'turn') {
  return `${prefix}_${randomUUID().slice(0, 8)}`
}

export function createLogger(component = 'jarvis', baseContext = {}) {
  const jsonMode = process.env.JARVIS_LOG_FORMAT === 'json'

  function emit(level, event, fields = {}) {
    const record = {
      ts: new Date().toISOString(),
      level,
      component,
      event,
      ...redactLogValue(baseContext),
      ...redactLogValue(fields),
    }

    const line = jsonMode
      ? JSON.stringify(record)
      : `[${record.component}] ${level.toUpperCase()} ${event}` +
        Object.entries(record)
          .filter(([k]) => !['ts', 'level', 'component', 'event'].includes(k))
          .map(([k, v]) => ` ${k}=${typeof v === 'string' ? JSON.stringify(v) : JSON.stringify(v)}`)
          .join('')

    if (level === 'error') console.error(line)
    else if (level === 'warn') console.warn(line)
    else console.log(line)
    return record
  }

  return {
    info: (event, fields) => emit('info', event, fields),
    warn: (event, fields) => emit('warn', event, fields),
    error: (event, fields) => emit('error', event, fields),
    child: (extraContext = {}) => createLogger(component, { ...baseContext, ...extraContext }),
  }
}
