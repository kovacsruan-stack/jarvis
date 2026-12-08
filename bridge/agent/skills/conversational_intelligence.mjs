/**
 * JARVIS 4.0 — Conversational Intelligence Engine (Cycle 4)
 *
 * Inspired by Alexa Conversations & ASK Dialog Management patterns, adapted 100% locally:
 * - Multi-turn context retention per session (last entity, action, domain, skill, pending steps)
 * - Anaphora / coreference resolution ("ligue isso", "desligue ele", "faça novamente", "continue")
 * - Ambiguity detection with targeted clarifying questions
 * - Anti-repetition response selection
 */

const REPEAT_RX = /^(?:faca|faça|faz)\s+(?:novamente|de\s+novo)|^(?:repita|repetir|de\s+novo|novamente)$/i
const CONTINUE_RX = /^(?:continue|continuar|prossiga|prosseguir|proximo\s+passo|próximo\s+passo|pode\s+continuar)$/i
const ANAPHORA_ACTION_RX = /^(ligue|liga|acenda|acende|desligue|desliga|apague|apaga|aumente|aumenta|diminua|reduza|verifique|verifica|cheque|checa|abra|abre|feche|fecha)\s+(?:isso|isto|ele|ela|aquele|aquela|o\s+mesmo|a\s+mesma)$/i
const BARE_ACTION_RX = /^(ligue|liga|desligue|desliga|apague|apaga|abra|abre|feche|fecha)$/i

const ENTITY_PATTERNS = [
  /\b((?:luz|luzes|l[aâ]mpada|l[aâ]mpadas|interruptor|tomada|ar[- ]condicionado|ventilador|tv|cortina|persiana|fechadura|alarme|sensor|c[aâ]mera)\s+(?:da|do|de|na|no)\s+[a-z\u00C0-\u017F0-9_-]+(?:\s+[a-z\u00C0-\u017F0-9_-]+)?)/i,
  /\b(cpu|ram|gpu|vram|armazenamento|disco|ssd|processos|servi[cç]os|home\s+assistant|mem[oó]ria)\b/i,
]

function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

function extractEntityMention(text) {
  const clean = String(text || '').trim()
  for (const rx of ENTITY_PATTERNS) {
    const match = rx.exec(clean)
    if (match && match[1]) {
      return match[1].trim()
    }
  }
  return null
}

export class ConversationalIntelligence {
  constructor({ maxHistoryPerSession = 12, maxRecentResponses = 6 } = {}) {
    this.maxHistoryPerSession = Math.max(3, Number(maxHistoryPerSession) || 12)
    this.maxRecentResponses = Math.max(2, Number(maxRecentResponses) || 6)
    this.sessions = new Map()
  }

  getContext(sessionId = 'default') {
    const key = String(sessionId || 'default').slice(0, 80)
    if (!this.sessions.has(key)) {
      this.sessions.set(key, {
        sessionId: key,
        lastUtterance: null,
        lastEntity: null,
        lastAction: null,
        lastSkillId: null,
        pendingSteps: [],
        recentResponses: [],
        history: [],
        updatedAt: new Date().toISOString(),
      })
    }
    return this.sessions.get(key)
  }

  setPendingSteps(sessionId, steps = []) {
    const ctx = this.getContext(sessionId)
    ctx.pendingSteps = Array.isArray(steps) ? steps.map((s) => String(s)).filter(Boolean) : []
    ctx.updatedAt = new Date().toISOString()
    return ctx.pendingSteps
  }

  resolveUtterance(sessionId, rawUtterance) {
    const ctx = this.getContext(sessionId)
    const original = String(rawUtterance || '').trim()
    const normalized = normalizeText(original)

    if (!original) {
      return {
        resolvedUtterance: '',
        resolved: false,
        ambiguous: true,
        clarificationQuestion: 'Não recebi nenhum comando. O que você gostaria que eu fizesse?',
        reason: 'empty_utterance',
      }
    }

    // 1. "faça novamente" / "repita"
    if (REPEAT_RX.test(normalized)) {
      if (ctx.lastUtterance) {
        return {
          resolvedUtterance: ctx.lastUtterance,
          resolved: true,
          ambiguous: false,
          reason: 'repeat_last_action',
          referencedEntity: ctx.lastEntity,
        }
      }
      return {
        resolvedUtterance: original,
        resolved: false,
        ambiguous: true,
        clarificationQuestion: 'Ainda não há uma ação anterior nesta conversa para repetir. Qual comando deseja executar?',
        reason: 'no_previous_action',
      }
    }

    // 2. "continue" / "próximo passo"
    if (CONTINUE_RX.test(normalized)) {
      if (ctx.pendingSteps.length > 0) {
        const nextStep = ctx.pendingSteps.shift()
        ctx.updatedAt = new Date().toISOString()
        return {
          resolvedUtterance: nextStep,
          resolved: true,
          ambiguous: false,
          reason: 'continue_pending_step',
          remainingSteps: ctx.pendingSteps.length,
        }
      }
      if (ctx.lastUtterance) {
        return {
          resolvedUtterance: `continuar ${ctx.lastUtterance}`,
          resolved: true,
          ambiguous: false,
          reason: 'continue_last_topic',
          referencedEntity: ctx.lastEntity,
        }
      }
      return {
        resolvedUtterance: original,
        resolved: false,
        ambiguous: true,
        clarificationQuestion: 'Não há nenhuma tarefa ou sequência em andamento para continuar. Qual objetivo deseja iniciar?',
        reason: 'no_pending_task',
      }
    }

    // 3. Anaphora: "ligue isso", "desligue ele", "verifique isso"
    const anaphoraMatch = ANAPHORA_ACTION_RX.exec(normalized)
    if (anaphoraMatch) {
      const verb = anaphoraMatch[1]
      if (ctx.lastEntity) {
        return {
          resolvedUtterance: `${verb} ${ctx.lastEntity}`,
          resolved: true,
          ambiguous: false,
          reason: 'anaphora_substitution',
          referencedEntity: ctx.lastEntity,
        }
      }
      return {
        resolvedUtterance: original,
        resolved: false,
        ambiguous: true,
        clarificationQuestion: `Qual dispositivo ou recurso você deseja que eu ${verb}?`,
        reason: 'missing_anaphora_target',
      }
    }

    // 4. Bare verb without target: "ligue", "desligue", "abra"
    const bareMatch = BARE_ACTION_RX.exec(normalized)
    if (bareMatch) {
      const verb = bareMatch[1]
      if (ctx.lastEntity) {
        return {
          resolvedUtterance: `${verb} ${ctx.lastEntity}`,
          resolved: true,
          ambiguous: false,
          reason: 'implicit_entity_substitution',
          referencedEntity: ctx.lastEntity,
        }
      }
      return {
        resolvedUtterance: original,
        resolved: false,
        ambiguous: true,
        clarificationQuestion: `O que exatamente você gostaria que eu ${verb}?`,
        reason: 'ambiguous_bare_verb',
      }
    }

    return {
      resolvedUtterance: original,
      resolved: false,
      ambiguous: false,
      reason: 'direct_utterance',
    }
  }

  recordTurn(sessionId, { utterance, skillId = null, entity = null, action = null, response = null } = {}) {
    const ctx = this.getContext(sessionId)
    const cleanUtterance = String(utterance || '').trim()
    if (cleanUtterance && !REPEAT_RX.test(normalizeText(cleanUtterance)) && !CONTINUE_RX.test(normalizeText(cleanUtterance))) {
      ctx.lastUtterance = cleanUtterance
    }
    const inferredEntity = entity || extractEntityMention(cleanUtterance)
    if (inferredEntity) ctx.lastEntity = inferredEntity
    if (action) ctx.lastAction = String(action)
    if (skillId) ctx.lastSkillId = String(skillId)
    if (response) {
      ctx.recentResponses.push(String(response))
      if (ctx.recentResponses.length > this.maxRecentResponses) {
        ctx.recentResponses.shift()
      }
    }
    ctx.history.push({
      utterance: cleanUtterance,
      entity: ctx.lastEntity,
      skillId: ctx.lastSkillId,
      at: new Date().toISOString(),
    })
    if (ctx.history.length > this.maxHistoryPerSession) {
      ctx.history.shift()
    }
    ctx.updatedAt = new Date().toISOString()
    return ctx
  }

  selectNonRepetitiveResponse(sessionId, candidates = []) {
    if (!Array.isArray(candidates) || candidates.length === 0) return ''
    const ctx = this.getContext(sessionId)
    const recent = new Set(ctx.recentResponses.slice(-2))
    const fresh = candidates.find((c) => !recent.has(String(c)))
    const chosen = String(fresh ?? candidates[0])
    ctx.recentResponses.push(chosen)
    if (ctx.recentResponses.length > this.maxRecentResponses) {
      ctx.recentResponses.shift()
    }
    return chosen
  }

  resetSession(sessionId = 'default') {
    this.sessions.delete(String(sessionId || 'default').slice(0, 80))
  }
}
