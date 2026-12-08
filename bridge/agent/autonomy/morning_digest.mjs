/**
 * JARVIS 4.0 — Spoken Morning Digest & Daily Operational Briefing.
 *
 * Adapted from open-jarvis/OpenJarvis (`src/openjarvis/agents/morning_digest.py`)
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 *
 * Aggregates read-only local signals (date/time, hardware RAM/GPU, Home Assistant status,
 * active workflows, and Intelligence-Per-Watt savings) into a concise spoken PT-BR summary
 * and multimodal HUD card.
 */

import os from 'node:os'
import { RISK_TIERS } from '../security/execution_policy.mjs'
import { CARD_TYPES } from '../multimodal/presentation_engine.mjs'

export class MorningDigestService {
  constructor({
    homeAssistantAdapter = null,
    plannerEngine = null,
    ipwTelemetry = null,
    presentationEngine = null,
    learningEngine = null,
  } = {}) {
    this.homeAssistantAdapter = homeAssistantAdapter
    this.plannerEngine = plannerEngine
    this.ipwTelemetry = ipwTelemetry
    this.presentationEngine = presentationEngine
    this.learningEngine = learningEngine
    this.lastDigest = null
  }

  _greetingForHour(hour) {
    if (hour >= 5 && hour < 12) return 'Bom dia, senhor'
    if (hour >= 12 && hour < 18) return 'Boa tarde, senhor'
    return 'Boa noite, senhor'
  }

  async generateDigest({ timeZone = 'America/Sao_Paulo' } = {}) {
    const now = new Date()
    const hourStr = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', hour12: false }).format(now)
    const hour = Number.parseInt(hourStr, 10) || now.getHours()
    const hhmm = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(now)
    const dateFull = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      weekday: 'long',
      day: '2-digit',
      month: 'long',
    }).format(now)

    const freeRamGb = (os.freemem() / (1024 ** 3)).toFixed(1)
    const totalRamGb = (os.totalmem() / (1024 ** 3)).toFixed(1)

    let haLine = 'Home Assistant não verificado.'
    let haBadge = 'OFFLINE'
    if (this.homeAssistantAdapter) {
      try {
        const diag = await this.homeAssistantAdapter.getDiagnostics()
        if (diag?.reachable) {
          const entitiesCount = diag.cache?.entitiesCached ?? 0
          haLine = `Home Assistant conectado (${entitiesCount} entidades monitoradas).`
          haBadge = 'ONLINE'
        } else if (diag?.configured) {
          haLine = 'Home Assistant configurado, aguardando resposta da rede local.'
          haBadge = 'STANDBY'
        }
      } catch {
        haLine = 'Home Assistant indisponível no momento.'
      }
    }

    const activePlans = this.plannerEngine
      ? this.plannerEngine.listPlans({ limit: 20 }).filter((p) => p.status === 'IN_PROGRESS' || p.status === 'AWAITING_AUTHORIZATION').length
      : 0

    const ipw = this.ipwTelemetry ? await this.ipwTelemetry.getSnapshot() : null
    const savedUsd = ipw?.totals?.savingsUsd ?? 0

    const speech =
      `${this._greetingForHour(hour)}. São ${hhmm} de ${dateFull}. ` +
      `Sistema operando com ${freeRamGb} gigabytes de memória livre de ${totalRamGb}. ` +
      `${haLine} ` +
      (activePlans > 0
        ? `Há ${activePlans} workflow${activePlans > 1 ? 's' : ''} aguardando acompanhamento.`
        : 'Nenhum workflow pendente.')

    const items = [
      { label: 'Horário Local', value: `${hhmm} · ${dateFull}`, badge: 'PT-BR', status: 'ok' },
      { label: 'Memória RAM Livre', value: `${freeRamGb} GB / ${totalRamGb} GB`, badge: 'SISTEMA', status: 'ok' },
      { label: 'Residência (Home Assistant)', value: haLine, badge: haBadge, status: haBadge === 'ONLINE' ? 'ok' : 'neutral' },
      { label: 'Workflows Ativos', value: String(activePlans), badge: 'PLANNER', status: 'ok' },
      { label: 'Economia Local ($0.00)', value: `US$ ${savedUsd.toFixed(4)} economizados`, badge: 'IPW', status: 'ok' },
    ]

    let card = null
    if (this.presentationEngine?.createCard) {
      card = this.presentationEngine.createCard({
        type: CARD_TYPES.LIST,
        title: 'Briefing Operacional do JARVIS',
        subtitle: `Resumo consolidado · ${hhmm}`,
        severity: 'info',
        skillId: 'morning_digest_briefing',
        spokenSummary: speech,
        items,
      })
    }

    const digest = {
      generatedAt: now.toISOString(),
      speech,
      items,
      card,
    }
    this.lastDigest = digest
    return digest
  }
}

export function registerMorningDigestSkill(skillsEngine, morningDigestService) {
  if (!skillsEngine || !morningDigestService) return
  if (skillsEngine.skills.has('morning_digest_briefing')) return

  skillsEngine.registerSkill({
    id: 'morning_digest_briefing',
    name: 'Briefing Diário (Morning Digest)',
    domain: 'productivity',
    description: 'Gera e narra o resumo operacional matinal/diário com horário, recursos, Home Assistant e workflows.',
    version: '1.0.0',
    riskTier: RISK_TIERS.QUERY,
    canHandle: (input) => {
      const text = input.normalized || ''
      return /\b(?:resumo\s+(?:matinal|do\s+dia|diario)|briefing\s+(?:matinal|do\s+dia|diario|operacional)|morning\s+digest)\b/i.test(text)
    },
    handle: async () => {
      const digest = await morningDigestService.generateDigest()
      return {
        speech: digest.speech,
        card: digest.card,
        ok: true,
        shouldEndSession: true,
      }
    },
  })
}
