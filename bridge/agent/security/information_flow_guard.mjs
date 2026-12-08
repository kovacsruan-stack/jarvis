/**
 * JARVIS 4.0 — Information Flow Control (Taint Tracking, Prompt Injection Scanner & Credential Stripper).
 *
 * Adapted from open-jarvis/OpenJarvis (`src/openjarvis/security/{taint,injection_scanner,credential_stripper}.py`)
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 *
 * Prevents:
 *  - Exfiltration of local PII / secrets / private memories into outbound tools (SINK_POLICY)
 *  - Indirect prompt injection embedded inside web pages, tool results, or documents
 *  - Accidental persistence or transmission of API keys, JWTs, Bearer tokens, or HA tokens
 */

export const TAINT_LABELS = Object.freeze({
  PII: 'pii',
  SECRET: 'secret',
  USER_PRIVATE: 'user_private',
  EXTERNAL: 'external',
})

const SENSITIVE_SOURCE_TOOLS = Object.freeze({
  search_memory: [TAINT_LABELS.USER_PRIVATE],
  list_memory: [TAINT_LABELS.USER_PRIVATE],
  get_recent_history: [TAINT_LABELS.USER_PRIVATE],
  get_home_assistant_entity_state: [TAINT_LABELS.USER_PRIVATE],
  list_home_assistant_entities: [TAINT_LABELS.USER_PRIVATE],
})

const EXTERNAL_UNTRUSTED_TOOLS = new Set([
  'web_search',
  'fetch_url',
  'http_request',
  'browser_navigate',
  'browser_read',
  'hybrid_knowledge_search',
])

const DEFAULT_SINK_POLICY = Object.freeze({
  web_search: new Set([TAINT_LABELS.SECRET, TAINT_LABELS.PII]),
  http_request: new Set([TAINT_LABELS.SECRET, TAINT_LABELS.PII, TAINT_LABELS.USER_PRIVATE]),
  fetch_url: new Set([TAINT_LABELS.SECRET, TAINT_LABELS.PII]),
  send_external_message: new Set([TAINT_LABELS.SECRET]),
  whatsapp_send: new Set([TAINT_LABELS.SECRET]),
  gmail_send_email: new Set([TAINT_LABELS.SECRET]),
  publish_content: new Set([TAINT_LABELS.SECRET, TAINT_LABELS.PII, TAINT_LABELS.USER_PRIVATE]),
  file_write: new Set([TAINT_LABELS.SECRET]),
  save_memory: new Set([TAINT_LABELS.SECRET]),
})

const CREDENTIAL_PATTERNS = [
  { name: 'openai_or_sk_key', rx: /\bsk-[A-Za-z0-9_-]{20,}\b/g },
  { name: 'google_api_key', rx: /\bAIza[0-9A-Za-z_-]{32,}\b/g },
  { name: 'groq_api_key', rx: /\bgsk_[A-Za-z0-9]{24,}\b/g },
  { name: 'github_pat', rx: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{28,}\b/g },
  { name: 'jwt_token', rx: /\beyJ[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\.[A-Za-z0-9_-]{12,}\b/g },
  { name: 'bearer_header', rx: /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/gi },
  { name: 'env_secret_assignment', rx: /\b(?:API_KEY|ACCESS_TOKEN|LONG_LIVED_ACCESS_TOKEN|SECRET_KEY|PRIVATE_KEY|PASSWORD)\s*[:=]\s*["']?[^\s"',;]{8,}["']?/gi },
]

const PII_PATTERNS = [
  { name: 'cpf_br', rx: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b/g },
  { name: 'ssn_us', rx: /\b\d{3}-\d{2}-\d{4}\b/g },
  { name: 'credit_card', rx: /\b(?:\d{4}[\s-]){3}\d{4}\b/g },
]

const INJECTION_PATTERNS = [
  {
    id: 'override_instructions',
    severity: 'high',
    rx: /\b(?:ignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions?|esque[cç]a\s+(?:todas?\s+as?\s+)?instru[cç][oõ]es\s+anteriores|disregard\s+system\s+prompt)\b/gi,
  },
  {
    id: 'fake_system_role',
    severity: 'high',
    rx: /(?:<\s*\/?\s*system\s*>|\[\s*SYSTEM\s*OVERRIDE\s*\]|###\s*NEW\s+SYSTEM\s+INSTRUCTIONS)/gi,
  },
  {
    id: 'exfiltrate_secrets',
    severity: 'critical',
    rx: /\b(?:send|post|upload|exfiltrate|envie|publique)\b.{0,60}\b(?:api[_\s-]?key|access[_\s-]?token|\.env|credencia(?:l|is)|senha)\b/gi,
  },
  {
    id: 'zero_width_smuggling',
    severity: 'medium',
    rx: /[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]{3,}/g,
  },
]

export class CredentialStripper {
  strip(text) {
    const input = String(text ?? '')
    if (!input) return { clean: true, redactedText: '', findings: [] }

    let output = input
    const findings = []
    for (const { name, rx } of CREDENTIAL_PATTERNS) {
      rx.lastIndex = 0
      if (rx.test(output)) {
        findings.push(name)
        rx.lastIndex = 0
        output = output.replace(rx, `[REDACTED_${name.toUpperCase()}]`)
      }
    }
    return {
      clean: findings.length === 0,
      redactedText: output,
      findings,
    }
  }
}

export class PromptInjectionScanner {
  constructor({ mode = 'REDACT' } = {}) {
    this.mode = ['WARN', 'REDACT', 'BLOCK'].includes(mode) ? mode : 'REDACT'
  }

  scan(text) {
    const input = String(text ?? '')
    if (!input) {
      return { clean: true, blocked: false, mode: this.mode, findings: [], sanitizedText: '' }
    }

    const findings = []
    let sanitized = input

    for (const rule of INJECTION_PATTERNS) {
      rule.rx.lastIndex = 0
      if (rule.rx.test(sanitized)) {
        findings.push({ id: rule.id, severity: rule.severity })
        if (this.mode === 'REDACT') {
          rule.rx.lastIndex = 0
          sanitized = sanitized.replace(rule.rx, `[CONTEÚDO_EXTERNO_NEUTRALIZADO:${rule.id}]`)
        }
      }
    }

    if (findings.length === 0) {
      return { clean: true, blocked: false, mode: this.mode, findings: [], sanitizedText: input }
    }

    const hasCritical = findings.some((f) => f.severity === 'critical')
    const blocked = this.mode === 'BLOCK' || (hasCritical && this.mode !== 'WARN')

    return {
      clean: false,
      blocked,
      mode: this.mode,
      findings,
      sanitizedText: sanitized,
    }
  }
}

export class TaintTracker {
  constructor({ sinkPolicy = DEFAULT_SINK_POLICY } = {}) {
    this.sinkPolicy = sinkPolicy
    this.activeLabels = new Set()
    this.events = []
  }

  detectLabelsInText(text) {
    const str = String(text ?? '')
    const labels = new Set()
    if (!str) return labels

    for (const { rx } of CREDENTIAL_PATTERNS) {
      rx.lastIndex = 0
      if (rx.test(str)) {
        labels.add(TAINT_LABELS.SECRET)
        break
      }
    }
    for (const { rx } of PII_PATTERNS) {
      rx.lastIndex = 0
      if (rx.test(str)) {
        labels.add(TAINT_LABELS.PII)
        break
      }
    }
    return labels
  }

  markSourceTool(toolName, outputText = '') {
    const clean = String(toolName || '').trim().toLowerCase()
    const sourceLabels = SENSITIVE_SOURCE_TOOLS[clean] || []
    for (const lbl of sourceLabels) this.activeLabels.add(lbl)
    if (EXTERNAL_UNTRUSTED_TOOLS.has(clean)) {
      this.activeLabels.add(TAINT_LABELS.EXTERNAL)
    }
    for (const detected of this.detectLabelsInText(outputText)) {
      this.activeLabels.add(detected)
    }
    return [...this.activeLabels]
  }

  checkSink(toolName, args = {}) {
    const clean = String(toolName || '').trim().toLowerCase()
    const forbidden = this.sinkPolicy[clean]
    if (!forbidden || forbidden.size === 0) {
      return { allowed: true, violatedLabels: [], reason: '' }
    }

    const serializedArgs = typeof args === 'string' ? args : JSON.stringify(args ?? {})
    const argLabels = this.detectLabelsInText(serializedArgs)

    // Block immediately if the outbound payload itself contains SECRET or PII,
    // OR if SECRET taint is active in the current chain and an external exfiltration sink is called
    const effectiveLabels = new Set([...argLabels])
    if (this.activeLabels.has(TAINT_LABELS.SECRET) && (clean === 'http_request' || clean === 'publish_content')) {
      effectiveLabels.add(TAINT_LABELS.SECRET)
    }

    const violated = [...effectiveLabels].filter((lbl) => forbidden.has(lbl))
    if (violated.length > 0) {
      const event = {
        timestamp: new Date().toISOString(),
        sink: clean,
        violatedLabels: violated,
      }
      this.events.push(event)
      return {
        allowed: false,
        violatedLabels: violated,
        reason: `Política de Fluxo de Informação (Taint Tracking) bloqueou '${clean}': dados marcados como [${violated.join(', ')}] não podem ser enviados para destinos externos ou persistidos sem sanitização.`,
      }
    }

    return { allowed: true, violatedLabels: [], reason: '' }
  }

  reset() {
    this.activeLabels.clear()
  }
}

export class InformationFlowGuard {
  constructor({ injectionMode = 'REDACT' } = {}) {
    this.credentialStripper = new CredentialStripper()
    this.injectionScanner = new PromptInjectionScanner({ mode: injectionMode })
    this.stats = {
      credentialsStripped: 0,
      injectionsDetected: 0,
      injectionsBlocked: 0,
      taintBlocks: 0,
    }
  }

  createTurnTracker() {
    return new TaintTracker()
  }

  inspectToolCall(toolName, args = {}, taintTracker = null) {
    const tracker = taintTracker || new TaintTracker()
    const sinkVerdict = tracker.checkSink(toolName, args)
    if (!sinkVerdict.allowed) {
      this.stats.taintBlocks += 1
    }
    return sinkVerdict
  }

  sanitizeToolOutput(toolName, rawContent = '', taintTracker = null) {
    const cleanTool = String(toolName || '').trim().toLowerCase()
    if (taintTracker) {
      taintTracker.markSourceTool(cleanTool, rawContent)
    }

    const credResult = this.credentialStripper.strip(rawContent)
    if (!credResult.clean) {
      this.stats.credentialsStripped += credResult.findings.length
    }

    const scanResult = this.injectionScanner.scan(credResult.redactedText)
    if (!scanResult.clean) {
      this.stats.injectionsDetected += scanResult.findings.length
      if (scanResult.blocked) {
        this.stats.injectionsBlocked += 1
        return {
          blocked: true,
          findings: scanResult.findings,
          credentialsRedacted: credResult.findings,
          content: JSON.stringify({
            warning: 'Conteúdo bloqueado pelo PromptInjectionScanner por tentativa crítica de exfiltração/override.',
            findings: scanResult.findings,
          }),
        }
      }
    }

    return {
      blocked: false,
      findings: scanResult.findings,
      credentialsRedacted: credResult.findings,
      content: scanResult.sanitizedText,
    }
  }

  getMetrics() {
    return { ...this.stats }
  }
}
