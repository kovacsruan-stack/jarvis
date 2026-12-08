/**
 * JARVIS 4.0 — Multimodal Presentation Engine (Cycle 4)
 *
 * Architecturally inspired by Alexa Presentation Language (apl-core-library /
 * apl-viewhost-web, Apache-2.0), adapted 100% natively to JARVIS's local
 * Bridge -> React HUD pipeline.
 *
 * Security guarantees:
 * - Strictly declarative JSON cards (zero executable scripts/HTML).
 * - Server-side text sanitization & length bounding.
 * - Never embeds credentials or trusts arbitrary frontend action payloads.
 */

import { randomUUID } from 'node:crypto'
import { z } from 'zod'

export const CARD_TYPES = Object.freeze({
  STATUS: 'status_card',
  DEVICE_GRID: 'device_grid',
  DIAGNOSTIC: 'diagnostic_panel',
  CONFIRMATION: 'confirmation_prompt',
  ERROR_RECOVERY: 'error_recovery',
  LIST: 'list_card',
})

const CARD_SEVERITIES = ['info', 'success', 'warning', 'error']

const CardItemSchema = z.object({
  label: z.string().min(1).max(120),
  value: z.string().max(240).default(''),
  badge: z.string().max(40).optional(),
  status: z.enum(['ok', 'warn', 'error', 'neutral']).default('neutral'),
})

const CardActionSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(60),
  riskTier: z.enum(['R0', 'R1', 'R2', 'R3']).default('R0'),
  requiresConfirmation: z.boolean().default(false),
})

const MultimodalCardSchema = z.object({
  cardId: z.string(),
  type: z.enum(Object.values(CARD_TYPES)),
  title: z.string().min(1).max(140),
  subtitle: z.string().max(260).optional(),
  severity: z.enum(CARD_SEVERITIES).default('info'),
  skillId: z.string().max(64).optional(),
  spokenSummary: z.string().max(400).optional(),
  items: z.array(CardItemSchema).max(24).default([]),
  actions: z.array(CardActionSchema).max(6).default([]),
  createdAt: z.string(),
})

function sanitizeText(raw, maxLen = 240) {
  return String(raw ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/javascript:/gi, '')
    .replace(/(?:Bearer|token|sk-[a-zA-Z0-9_-]{8,}|AIza[0-9A-Za-z_-]{16,})/gi, '[REDACTED]')
    .trim()
    .slice(0, maxLen)
}

export class MultimodalPresentationEngine {
  constructor({ maxCards = 30 } = {}) {
    this.maxCards = Math.max(5, Number(maxCards) || 30)
    this.cards = []
    this.listeners = new Set()
  }

  subscribe(listener) {
    if (typeof listener !== 'function') throw new TypeError('listener deve ser função.')
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  createCard({
    type = CARD_TYPES.STATUS,
    title,
    subtitle = undefined,
    severity = 'info',
    skillId = undefined,
    spokenSummary = undefined,
    items = [],
    actions = [],
  } = {}) {
    const cleanItems = (Array.isArray(items) ? items : []).slice(0, 24).map((it) => ({
      label: sanitizeText(it?.label || 'Item', 120) || 'Item',
      value: sanitizeText(it?.value ?? '', 240),
      ...(it?.badge ? { badge: sanitizeText(it.badge, 40) } : {}),
      status: ['ok', 'warn', 'error', 'neutral'].includes(it?.status) ? it.status : 'neutral',
    }))

    const cleanActions = (Array.isArray(actions) ? actions : []).slice(0, 6).map((act) => ({
      id: sanitizeText(act?.id || 'action', 64) || 'action',
      label: sanitizeText(act?.label || 'Ação', 60) || 'Ação',
      riskTier: ['R0', 'R1', 'R2', 'R3'].includes(act?.riskTier) ? act.riskTier : 'R0',
      requiresConfirmation: Boolean(act?.requiresConfirmation || act?.riskTier === 'R2' || act?.riskTier === 'R3'),
    }))

    const candidate = {
      cardId: `card_${randomUUID().slice(0, 12)}`,
      type,
      title: sanitizeText(title || 'JARVIS 4.0', 140) || 'JARVIS 4.0',
      ...(subtitle ? { subtitle: sanitizeText(subtitle, 260) } : {}),
      severity: CARD_SEVERITIES.includes(severity) ? severity : 'info',
      ...(skillId ? { skillId: sanitizeText(skillId, 64) } : {}),
      ...(spokenSummary ? { spokenSummary: sanitizeText(spokenSummary, 400) } : {}),
      items: cleanItems,
      actions: cleanActions,
      createdAt: new Date().toISOString(),
    }

    const validated = MultimodalCardSchema.parse(candidate)
    this.cards.push(validated)
    if (this.cards.length > this.maxCards) {
      this.cards.shift()
    }

    for (const listener of this.listeners) {
      try {
        listener(validated)
      } catch {
        // External listeners must never break card emission
      }
    }
    return validated
  }

  buildDiagnosticCard({ title, metrics = [], skillId = 'diagnostics' } = {}) {
    return this.createCard({
      type: CARD_TYPES.DIAGNOSTIC,
      title: title || 'Diagnóstico do Sistema',
      severity: metrics.some((m) => m.status === 'error')
        ? 'error'
        : metrics.some((m) => m.status === 'warn')
          ? 'warning'
          : 'success',
      skillId,
      items: metrics,
    })
  }

  buildDeviceGridCard({ title = 'Dispositivos Residenciais', entities = [], skillId = 'home_assistant' } = {}) {
    return this.createCard({
      type: CARD_TYPES.DEVICE_GRID,
      title,
      severity: 'info',
      skillId,
      items: entities.slice(0, 24).map((e) => ({
        label: e.friendly_name || e.entity_id || 'Dispositivo',
        value: String(e.state ?? 'unknown'),
        badge: String(e.domain || ''),
        status: e.state === 'unavailable' ? 'error' : e.state === 'unknown' ? 'warn' : 'ok',
      })),
    })
  }

  buildErrorRecoveryCard({ title = 'Falha na Execução', errorMessage, suggestions = [], skillId = 'runtime' } = {}) {
    return this.createCard({
      type: CARD_TYPES.ERROR_RECOVERY,
      title,
      subtitle: errorMessage,
      severity: 'error',
      skillId,
      items: suggestions.map((s, idx) => ({
        label: `Sugestão ${idx + 1}`,
        value: String(s),
        status: 'warn',
      })),
    })
  }

  getRecentCards({ limit = 15 } = {}) {
    const safeLimit = Math.max(1, Math.min(this.maxCards, Number(limit) || 15))
    return this.cards.slice(-safeLimit).reverse()
  }

  clearCards() {
    this.cards = []
  }
}
