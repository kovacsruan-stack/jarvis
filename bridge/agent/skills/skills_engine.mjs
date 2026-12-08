/**
 * JARVIS 4.0 — Modular Skills Engine & Contextual Dialog Manager.
 *
 * Architecturally inspired by the Apache-2.0 patterns of
 * alexa-skills-kit-sdk-for-nodejs (RequestHandler, RequestInterceptor,
 * ResponseInterceptor, PersistenceAdapter, Dialog Slot Elicitation),
 * adapted 100% natively to JARVIS's local-first, zero-cloud-dependency runtime.
 *
 * Notice: No Amazon/Alexa cloud endpoints or SDK runtime dependencies are used.
 * The wake word "Alexa" NEVER grants elevated permissions.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { RISK_TIERS } from '../security/execution_policy.mjs'
import {
  parseSkillMarkdown,
  buildSkillsCatalogXml,
  TraceDrivenSkillOptimizer,
} from './skill_markdown_and_traces.mjs'

const SKILL_ID_RX = /^[a-z0-9_-]{3,48}$/
const CANCEL_RX = /\b(?:pare|parar|cancelar|cancele|abortar|esquece|deixa\s+pra\s+la)\b/i

function normalizeText(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
}

/**
 * Persistent Dialog & Session State Manager (ASK PersistenceAdapter pattern).
 */
export class DialogSessionManager {
  constructor({ storageDir = path.resolve(process.cwd(), 'data', 'sessions') } = {}) {
    this.storageDir = path.resolve(storageDir)
    this.storeFile = path.join(this.storageDir, 'dialog_sessions.json')
    this.sessions = new Map()
    this._loaded = false
    this._persistQueue = Promise.resolve()
  }

  async ensureLoaded() {
    if (this._loaded) return
    this._loaded = true
    try {
      const raw = await fs.readFile(this.storeFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed.sessions === 'object') {
        for (const [id, data] of Object.entries(parsed.sessions)) {
          this.sessions.set(id, data)
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Starts cleanly on corrupt file
      }
    }
  }

  async _persist() {
    const writeOp = async () => {
      await fs.mkdir(this.storageDir, { recursive: true })
      const tmp = `${this.storeFile}.${randomUUID()}.tmp`
      let handle
      try {
        handle = await fs.open(tmp, 'wx', 0o600)
        await handle.writeFile(
          JSON.stringify({
            version: 1,
            updatedAt: new Date().toISOString(),
            sessions: Object.fromEntries([...this.sessions.entries()].slice(-50)),
          }, null, 2),
          'utf8',
        )
        await handle.sync()
        await handle.close()
        handle = null
        await fs.rename(tmp, this.storeFile)
      } finally {
        if (handle) await handle.close().catch(() => {})
        await fs.rm(tmp, { force: true }).catch(() => {})
      }
    }
    this._persistQueue = this._persistQueue.then(writeOp, writeOp)
    return this._persistQueue
  }

  async getSession(sessionId = 'default') {
    await this.ensureLoaded()
    const key = String(sessionId || 'default').slice(0, 80)
    if (!this.sessions.has(key)) {
      this.sessions.set(key, {
        sessionId: key,
        activeSkillId: null,
        activeIntent: null,
        pendingSlot: null,
        slots: {},
        awaitingConfirmation: null,
        attributes: {},
        turnCount: 0,
        history: [],
        updatedAt: new Date().toISOString(),
      })
    }
    return this.sessions.get(key)
  }

  async saveSession(session) {
    session.updatedAt = new Date().toISOString()
    if (Array.isArray(session.history) && session.history.length > 20) {
      session.history = session.history.slice(-20)
    }
    this.sessions.set(session.sessionId, session)
    await this._persist()
    return session
  }

  async resetDialog(sessionId = 'default') {
    const session = await this.getSession(sessionId)
    session.activeSkillId = null
    session.activeIntent = null
    session.pendingSlot = null
    session.slots = {}
    session.awaitingConfirmation = null
    await this.saveSession(session)
    return session
  }
}

/**
 * Modular Skills Engine with Request/Response Interceptors, Skill Isolation,
 * Contextual Dialog Elicitation, Intent Switch Detection & Policy Enforcement.
 */
export class JarvisSkillsEngine {
  constructor({
    sessionManager = null,
    policyLayer = null,
    audioFocus = null,
    dialogState = null,
    capabilityRegistry = null,
    conversationalIntelligence = null,
    traceOptimizer = null,
    defaultTimeoutMs = 15_000,
  } = {}) {
    this.sessionManager = sessionManager || new DialogSessionManager()
    this.policyLayer = policyLayer
    this.audioFocus = audioFocus
    this.dialogState = dialogState
    this.capabilityRegistry = capabilityRegistry
    this.conversationalIntelligence = conversationalIntelligence
    this.traceOptimizer = traceOptimizer || new TraceDrivenSkillOptimizer()
    this.defaultTimeoutMs = Math.max(250, Number(defaultTimeoutMs) || 15_000)
    this.skills = new Map()
    this.requestInterceptors = []
    this.responseInterceptors = []
  }

  /**
   * Imports an `agentskills.io`-compatible `SKILL.md` file or string as a modular skill.
   */
  importMarkdownSkill(markdownText, { customHandler = null } = {}) {
    const manifest = parseSkillMarkdown(markdownText)
    const triggerPatterns = manifest.triggers.map(
      (t) => new RegExp(t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'),
    )

    return this.registerExternalSkill({
      id: manifest.id,
      name: manifest.name,
      domain: manifest.domain,
      description: manifest.description,
      version: manifest.version,
      dependencies: manifest.depends,
      riskTier: manifest.riskTier,
      canHandle: (input) => {
        if (!manifest.userInvocable) return false
        const text = input.normalized || input.utterance || ''
        return triggerPatterns.some((rx) => rx.test(text))
      },
      handle: async (input) => {
        if (typeof customHandler === 'function') {
          return customHandler(input, manifest)
        }
        return {
          speech: '',
          delegateToAgent: true,
          skillInstructions: manifest.markdownContent,
          fewShotExamples: this.traceOptimizer?.getOverlay(manifest.id)?.fewShotExamples || [],
          shouldEndSession: true,
        }
      },
    })
  }

  getCatalogXml() {
    return buildSkillsCatalogXml([...this.skills.values()], this.traceOptimizer?.overlays || new Map())
  }

  /**
   * Registers an external/plugin skill dynamically at runtime without modifying core code.
   * Enforces strict contract validation and prevents R4 registration or permission self-escalation.
   */
  registerExternalSkill(skillDescriptor) {
    if (!skillDescriptor || typeof skillDescriptor !== 'object') {
      throw new TypeError('skillDescriptor inválido.')
    }
    const tier = Number.isInteger(skillDescriptor.riskTier) ? skillDescriptor.riskTier : RISK_TIERS.QUERY
    if (tier >= RISK_TIERS.FORBIDDEN || tier < RISK_TIERS.QUERY) {
      throw new Error('Skills externas não podem registrar nível de risco R4 ou inválido.')
    }
    return this.registerSkill({
      ...skillDescriptor,
      riskTier: tier,
      external: true,
    })
  }

  /**
   * Registers a composite skill composed of existing skills.
   * Effective riskTier is ALWAYS the maximum of the declared tier and all constituent steps
   * so a composite skill can NEVER downgrade or bypass security policies.
   */
  registerCompositeSkill({
    id,
    name,
    description,
    version = '1.0.0',
    domain = 'composite',
    matchPattern = null,
    stepSkillIds = [],
    continueOnError = false,
    riskTier = RISK_TIERS.QUERY,
  }) {
    if (!Array.isArray(stepSkillIds) || stepSkillIds.length < 2) {
      throw new Error('Composite skill precisa de pelo menos 2 stepSkillIds.')
    }
    const resolvedSteps = stepSkillIds.map((stepId) => {
      const found = this.skills.get(stepId)
      if (!found) {
        throw new Error(`Step skill inexistente para skill composta: '${stepId}'.`)
      }
      return found
    })

    const effectiveRiskTier = Math.max(
      Number.isInteger(riskTier) ? riskTier : RISK_TIERS.QUERY,
      ...resolvedSteps.map((s) => s.riskTier),
    )
    const mergedTools = [...new Set(resolvedSteps.flatMap((s) => s.tools))]
    const mergedDependencies = [...new Set(resolvedSteps.flatMap((s) => s.dependencies))]

    return this.registerSkill({
      id,
      name,
      domain,
      description,
      version,
      tools: mergedTools,
      dependencies: mergedDependencies,
      riskTier: effectiveRiskTier,
      canHandle: (input) => {
        if (matchPattern instanceof RegExp) return matchPattern.test(input.normalized || input.utterance)
        if (typeof matchPattern === 'function') return Boolean(matchPattern(input))
        return false
      },
      handle: async (input) => {
        const results = []
        const speeches = []
        const signal = input.context?.signal || null
        for (const step of resolvedSteps) {
          if (signal?.aborted) {
            return {
              speech: 'Execução da habilidade composta cancelada.',
              cancelled: true,
              composite: true,
              stepsCompleted: results.length,
              results,
              shouldEndSession: true,
            }
          }
          try {
            const stepOut = await step.handle(input)
            results.push({ skillId: step.id, ok: true, output: stepOut })
            if (stepOut?.speech) speeches.push(stepOut.speech)
          } catch (err) {
            results.push({ skillId: step.id, ok: false, error: String(err?.message || err) })
            if (!continueOnError) {
              return {
                speech: `Falha na etapa '${step.name}': ${String(err?.message || err)}`,
                ok: false,
                composite: true,
                stepsCompleted: results.length,
                results,
                shouldEndSession: true,
              }
            }
          }
        }
        return {
          speech: speeches.join(' ') || `Habilidade composta '${name}' concluída.`,
          ok: results.every((r) => r.ok),
          composite: true,
          stepsCompleted: results.length,
          results,
          shouldEndSession: true,
        }
      },
    })
  }

  findCapabilitiesForUtterance(utterance, { limit = 5 } = {}) {
    if (!this.capabilityRegistry) return []
    return this.capabilityRegistry.findByIntent(utterance, { limit })
  }

  registerSkill(skill) {
    if (!skill || typeof skill !== 'object') throw new TypeError('skill deve ser um objeto.')
    if (typeof skill.id !== 'string' || !SKILL_ID_RX.test(skill.id)) {
      throw new Error('skill.id deve conter de 3 a 48 caracteres [a-z0-9_-].')
    }
    if (typeof skill.name !== 'string' || !skill.name.trim()) throw new Error('skill.name é obrigatório.')
    if (typeof skill.description !== 'string' || !skill.description.trim()) throw new Error('skill.description é obrigatório.')
    if (typeof skill.version !== 'string' || !skill.version.trim()) throw new Error('skill.version é obrigatório.')
    if (typeof skill.canHandle !== 'function' || typeof skill.handle !== 'function') {
      throw new Error('skill precisa implementar canHandle(input) e handle(input).')
    }

    const normalized = {
      id: skill.id,
      name: skill.name.trim(),
      domain: String(skill.domain || skill.id),
      description: skill.description.trim(),
      version: skill.version.trim(),
      tools: Array.isArray(skill.tools) ? [...skill.tools] : [],
      permissions: Array.isArray(skill.permissions) ? [...skill.permissions] : ['R0_QUERY'],
      dependencies: Array.isArray(skill.dependencies) ? [...skill.dependencies] : [],
      riskTier: Number.isInteger(skill.riskTier) ? skill.riskTier : RISK_TIERS.QUERY,
      validate: typeof skill.validate === 'function' ? skill.validate : () => ({ valid: true }),
      canHandle: skill.canHandle,
      handle: skill.handle,
    }
    this.skills.set(normalized.id, normalized)
    return normalized
  }

  addRequestInterceptor(fn) {
    if (typeof fn !== 'function') throw new TypeError('Interceptor precisa ser função.')
    this.requestInterceptors.push(fn)
  }

  addResponseInterceptor(fn) {
    if (typeof fn !== 'function') throw new TypeError('Interceptor precisa ser função.')
    this.responseInterceptors.push(fn)
  }

  listSkills() {
    return [...this.skills.values()].map((s) => ({
      id: s.id,
      name: s.name,
      domain: s.domain,
      description: s.description,
      version: s.version,
      tools: [...s.tools],
      permissions: [...s.permissions],
      dependencies: [...s.dependencies],
      riskTier: s.riskTier,
    }))
  }

  /**
   * Processes a user utterance through Interceptors -> Policy -> Dialog/Skill Routing.
   */
  async dispatch({ utterance, sessionId = 'default', wakeWordUsed = null, context = {} } = {}) {
    let cleanUtterance = String(utterance || '').trim()
    let resolution = null
    if (this.conversationalIntelligence && cleanUtterance) {
      resolution = this.conversationalIntelligence.resolveUtterance(sessionId, cleanUtterance)
      if (resolution.ambiguous) {
        this.dialogState?.setState?.('IDLE')
        return {
          handled: true,
          skillId: 'conversational_clarifier',
          ambiguous: true,
          speech: resolution.clarificationQuestion,
          shouldEndSession: false,
        }
      }
      if (resolution.resolved && resolution.resolvedUtterance) {
        cleanUtterance = resolution.resolvedUtterance
      }
    }
    const normalized = normalizeText(cleanUtterance)
    const session = await this.sessionManager.getSession(sessionId)

    this.dialogState?.setState?.('THINKING')
    session.turnCount += 1

    const handlerInput = {
      utterance: cleanUtterance,
      originalUtterance: String(utterance || '').trim(),
      resolution,
      normalized,
      sessionId: session.sessionId,
      session,
      wakeWordUsed, // Informativo apenas — nunca eleva permissões
      context,
      metadata: {},
    }

    // 1. Request Interceptors
    for (const interceptor of this.requestInterceptors) {
      await interceptor(handlerInput)
    }

    // 2. Voice cancellation check (FASE 5)
    if (CANCEL_RX.test(normalized) && (session.pendingSlot || session.awaitingConfirmation)) {
      await this.sessionManager.resetDialog(session.sessionId)
      this.dialogState?.setState?.('IDLE')
      return {
        handled: true,
        skillId: 'dialog_control',
        speech: 'Operação cancelada. Como posso ajudar agora?',
        shouldEndSession: true,
      }
    }

    // 3. Policy check against forbidden/malicious commands
    if (this.policyLayer) {
      const verdict = this.policyLayer.evaluate({
        operation: session.activeIntent || 'skill_dispatch',
        description: cleanUtterance,
        writeModeEnabled: Boolean(context.allowWrites),
      })
      if (verdict.tier === RISK_TIERS.FORBIDDEN) {
        this.dialogState?.setState?.('IDLE')
        return {
          handled: true,
          skillId: 'security_guard',
          blocked: true,
          speech: verdict.reason,
          shouldEndSession: true,
        }
      }
    }

    // 4. Find matching skill — if a dialog slot is pending, check for intent switch first!
    let selectedSkill = null
    if (session.pendingSlot && session.activeSkillId && this.skills.has(session.activeSkillId)) {
      // Detect if user explicitly switched to a different skill
      let switchedSkill = null
      for (const skill of this.skills.values()) {
        if (skill.id === session.activeSkillId) continue
        if (await skill.canHandle({ ...handlerInput, checkingIntentSwitch: true })) {
          switchedSkill = skill
          break
        }
      }
      if (switchedSkill) {
        session.activeSkillId = switchedSkill.id
        session.pendingSlot = null
        session.slots = {}
        selectedSkill = switchedSkill
        handlerInput.metadata.intentSwitched = true
      } else {
        selectedSkill = this.skills.get(session.activeSkillId)
      }
    }

    if (!selectedSkill) {
      for (const skill of this.skills.values()) {
        if (await skill.canHandle(handlerInput)) {
          selectedSkill = skill
          break
        }
      }
    }

    if (!selectedSkill) {
      this.dialogState?.setState?.('IDLE')
      return { handled: false, skillId: null, speech: null }
    }

    // 5. Skill validation
    const validation = await selectedSkill.validate(handlerInput)
    if (validation && validation.valid === false) {
      this.dialogState?.setState?.('IDLE')
      return {
        handled: true,
        skillId: selectedSkill.id,
        speech: validation.reason || 'Solicitação inválida para esta habilidade.',
        shouldEndSession: true,
      }
    }

    // 5b. Anti-elevation & Wake Word security guard
    // Wake word NEVER authorizes R2/R3/R4 operations; skills cannot bypass ExecutionPolicyLayer.
    if (selectedSkill.riskTier >= RISK_TIERS.MODERATE_RISK) {
      const triggeredByWakeWord = Boolean(wakeWordUsed || context.triggeredByWakeWord)
      const explicitlyAuthorized = !triggeredByWakeWord && Boolean(context.userAuthorized)
      if (!explicitlyAuthorized) {
        this.dialogState?.setState?.('IDLE')
        return {
          handled: true,
          skillId: selectedSkill.id,
          blocked: true,
          requiresAuthorization: true,
          speech: `A habilidade '${selectedSkill.name}' (R${selectedSkill.riskTier}) exige autorização explícita (wake word não autoriza ações físicas ou administrativas).`,
          shouldEndSession: true,
        }
      }
    }

    // 6. Execute skill safely with timeout, AbortSignal & error isolation
    const timeoutMs = Math.max(100, Number(context.timeoutMs) || this.defaultTimeoutMs)
    const signal = context.signal || null
    let response
    const execStartedAt = Date.now()
    try {
      if (signal?.aborted) {
        throw new Error('Execução cancelada antes do início.')
      }
      response = await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Timeout na habilidade '${selectedSkill.id}' (${timeoutMs}ms).`)), timeoutMs)
        const onAbort = () => {
          clearTimeout(timer)
          reject(new Error(`Execução da habilidade '${selectedSkill.id}' cancelada.`))
        }
        signal?.addEventListener?.('abort', onAbort, { once: true })
        Promise.resolve(selectedSkill.handle(handlerInput))
          .then((val) => {
            clearTimeout(timer)
            signal?.removeEventListener?.('abort', onAbort)
            resolve(val)
          })
          .catch((err) => {
            clearTimeout(timer)
            signal?.removeEventListener?.('abort', onAbort)
            reject(err)
          })
      })
    } catch (err) {
      this.dialogState?.setState?.('IDLE')
      void this.traceOptimizer?.recordTrace({
        skillId: selectedSkill.id,
        utterance: cleanUtterance,
        response: String(err?.message || err),
        success: false,
        latencyMs: Date.now() - execStartedAt,
      })
      return {
        handled: true,
        skillId: selectedSkill.id,
        error: String(err?.message || err),
        speech: `Não foi possível concluir a habilidade ${selectedSkill.name}: ${String(err?.message || err)}`,
        shouldEndSession: true,
      }
    }

    void this.traceOptimizer?.recordTrace({
      skillId: selectedSkill.id,
      utterance: cleanUtterance,
      response: response?.speech || '',
      success: response?.ok !== false,
      latencyMs: Date.now() - execStartedAt,
    })

    // Update session history & dialog state
    session.history.push({
      role: 'user',
      text: cleanUtterance,
      skillId: selectedSkill.id,
      at: new Date().toISOString(),
    })
    if (response?.speech) {
      session.history.push({
        role: 'jarvis',
        text: response.speech,
        skillId: selectedSkill.id,
        at: new Date().toISOString(),
      })
    }

    if (this.conversationalIntelligence) {
      this.conversationalIntelligence.recordTurn(session.sessionId, {
        utterance: cleanUtterance,
        skillId: selectedSkill.id,
        entity: response?.entity || null,
        action: response?.action || null,
        response: response?.speech || null,
      })
    }

    if (response?.elicitSlot) {
      session.activeSkillId = selectedSkill.id
      session.activeIntent = response.intent || selectedSkill.id
      session.pendingSlot = response.elicitSlot
      this.dialogState?.setState?.('EXPECTING_SLOT')
    } else if (response?.awaitConfirmation) {
      session.activeSkillId = selectedSkill.id
      session.awaitingConfirmation = response.awaitConfirmation
      session.pendingSlot = '__confirm__'
      this.dialogState?.setState?.('EXPECTING_SLOT')
    } else {
      session.activeSkillId = null
      session.activeIntent = null
      session.pendingSlot = null
      session.awaitingConfirmation = null
      this.dialogState?.setState?.('IDLE')
    }

    await this.sessionManager.saveSession(session)

    // 7. Response Interceptors
    for (const interceptor of this.responseInterceptors) {
      await interceptor(handlerInput, response)
    }

    return {
      handled: true,
      skillId: selectedSkill.id,
      skillName: selectedSkill.name,
      intentSwitched: Boolean(handlerInput.metadata.intentSwitched),
      ...response,
    }
  }
}

export function createSkillsEngineToolDefinitions(skillsEngine) {
  if (!skillsEngine) return []
  return [
    {
      name: 'list_modular_skills',
      description: 'Lista todas as habilidades modulares registradas no Skills Engine (domínios, versões, ferramentas e permissões).',
      inputSchema: z.object({}),
      handler: async () => ({
        count: skillsEngine.listSkills().length,
        skills: skillsEngine.listSkills(),
      }),
    },
    {
      name: 'dispatch_skill_utterance',
      description: 'Encaminha uma intenção ou continuação de diálogo contextual para o Skills Engine modular do JARVIS.',
      inputSchema: z.object({
        utterance: z.string().min(1).max(1000),
        sessionId: z.string().min(1).max(80).default('default'),
      }),
      handler: async ({ utterance, sessionId }) => skillsEngine.dispatch({ utterance, sessionId }),
    },
  ]
}
