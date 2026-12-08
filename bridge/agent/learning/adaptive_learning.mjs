/**
 * JARVIS 4.0 — Adaptive Learning & Multi-Type Memory Engine.
 *
 * Implements four structured memory layers with provenance, versioning,
 * deduplication, staleness detection, and periodic consolidation:
 *   1. Episodic   — timestamped task outcomes & error traces
 *   2. Semantic   — deduplicated domain knowledge with confidence & expiry
 *   3. Operational — authorized runtime/user workflow preferences
 *   4. Procedural — reusable strategies ranked by verified success rate
 *
 * Strict rule: Unverified candidates are NEVER automatically promoted to
 * trusted knowledge without verification evidence or explicit user confirmation.
 */

import fs from 'node:fs/promises'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { redactLogValue } from '../../logger.mjs'

const MAX_EPISODES = 200
const MAX_PROCEDURES = 100
const MAX_SEMANTIC = 200
const MAX_DOCUMENTS = 100
const MAX_SHORT_TERM_TURNS = 12
const SECRET_CHECK = /\b(?:sk-(?:proj-|live-|test-)?[a-zA-Z0-9_-]{16,}|AIza[0-9A-Za-z_-]{28,}|(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}|Bearer\s+[A-Za-z0-9._-]{12,}|(?:password|senha|api_key|access_token|secret)\s*[:=]\s*\S{4,}|-----BEGIN [A-Z ]*PRIVATE KEY-----)\b/i

function normalizeKey(text) {
  return String(text || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 80)
}

export class AdaptiveLearningEngine {
  constructor({
    storageDir = path.resolve(process.cwd(), 'data', 'learning'),
    staleAfterDays = 30,
  } = {}) {
    this.storageDir = path.resolve(storageDir)
    this.storeFile = path.join(this.storageDir, 'adaptive_memory.json')
    this.staleAfterDays = staleAfterDays
    this._loaded = false
    this._persistQueue = Promise.resolve()
    this.shortTermSessions = new Map()
    this.state = {
      version: 2,
      episodic: [],
      semantic: {},
      operational: {},
      procedural: {},
      documents: {},
      conversationSummaries: {},
      recurringErrors: {},
      lastConsolidatedAt: null,
    }
  }

  async ensureLoaded() {
    if (this._loaded) return
    this._loaded = true
    try {
      const raw = await fs.readFile(this.storeFile, 'utf8')
      const parsed = JSON.parse(raw)
      if (parsed && typeof parsed === 'object') {
        this.state = {
          version: parsed.version || 2,
          episodic: Array.isArray(parsed.episodic) ? parsed.episodic.slice(-MAX_EPISODES) : [],
          semantic: parsed.semantic && typeof parsed.semantic === 'object' ? parsed.semantic : {},
          operational: parsed.operational && typeof parsed.operational === 'object' ? parsed.operational : {},
          procedural: parsed.procedural && typeof parsed.procedural === 'object' ? parsed.procedural : {},
          documents: parsed.documents && typeof parsed.documents === 'object' ? parsed.documents : {},
          conversationSummaries: parsed.conversationSummaries && typeof parsed.conversationSummaries === 'object' ? parsed.conversationSummaries : {},
          recurringErrors: parsed.recurringErrors && typeof parsed.recurringErrors === 'object' ? parsed.recurringErrors : {},
          lastConsolidatedAt: parsed.lastConsolidatedAt || null,
        }
      }
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Starts cleanly if file is corrupted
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
        await handle.writeFile(JSON.stringify(this.state, null, 2), 'utf8')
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

  /**
   * Evaluates expected vs actual outcome and produces a quality score (0..1).
   */
  evaluateOutcome({ expected = '', actual = '', toolSuccessRate = 1.0, errors = [] } = {}) {
    const cleanActual = String(actual || '').trim()
    const cleanExpected = String(expected || '').trim()
    const errorPenalty = Math.min(0.6, (Array.isArray(errors) ? errors.length : 0) * 0.2)
    let alignment = cleanActual.length > 0 ? 0.75 : 0.0
    if (cleanExpected && cleanActual) {
      const expectedTokens = new Set(normalizeKey(cleanExpected).split('_').filter((t) => t.length > 2))
      const actualTokens = new Set(normalizeKey(cleanActual).split('_').filter((t) => t.length > 2))
      if (expectedTokens.size > 0) {
        let hits = 0
        for (const tok of expectedTokens) if (actualTokens.has(tok)) hits += 1
        alignment = Math.min(1, 0.4 + 0.6 * (hits / expectedTokens.size))
      }
    }
    const clampedTool = Math.max(0, Math.min(1, Number(toolSuccessRate) || 0))
    const score = Math.max(0, Math.min(1, Number((alignment * 0.6 + clampedTool * 0.4 - errorPenalty).toFixed(3))))
    return {
      score,
      passed: score >= 0.7 && (!Array.isArray(errors) || errors.length === 0),
      alignment: Number(alignment.toFixed(3)),
      errorCount: Array.isArray(errors) ? errors.length : 0,
    }
  }

  /**
   * Records a task episode, updates recurring error counters, and updates procedural memory.
   */
  async recordEpisode({ goal, strategy = [], success = false, verified = false, errors = [], expected = '', actual = '' } = {}) {
    await this.ensureLoaded()
    const rawGoal = String(goal || '').trim()
    if (!rawGoal) throw new TypeError('goal é obrigatório para registrar episódio.')
    if (SECRET_CHECK.test(rawGoal) || SECRET_CHECK.test(String(actual || ''))) {
      return { recorded: false, reason: 'SENSITIVE_DATA_BLOCKED' }
    }

    const evaluation = this.evaluateOutcome({ expected, actual: actual || rawGoal, toolSuccessRate: success ? 1 : 0, errors })
    const now = new Date().toISOString()
    const episode = {
      episodeId: 'ep_' + randomUUID().slice(0, 10),
      goal: redactLogValue(rawGoal.slice(0, 300)),
      strategy: Array.isArray(strategy) ? strategy.slice(0, 20).map(String) : [],
      success: Boolean(success),
      verified: Boolean(verified),
      qualityScore: evaluation.score,
      errors: Array.isArray(errors) ? errors.slice(0, 10).map((e) => redactLogValue(String(e).slice(0, 200))) : [],
      timestamp: now,
    }
    this.state.episodic.push(episode)
    if (this.state.episodic.length > MAX_EPISODES) this.state.episodic.shift()

    // Track recurring errors
    for (const errText of episode.errors) {
      const errKey = normalizeKey(errText).slice(0, 60)
      if (!errKey) continue
      const existing = this.state.recurringErrors[errKey] || { pattern: errText, count: 0, lastSeenAt: now }
      existing.count += 1
      existing.lastSeenAt = now
      this.state.recurringErrors[errKey] = existing
    }

    // Update procedural memory ONLY as candidate unless verified===true
    const procKey = normalizeKey(rawGoal).slice(0, 60)
    if (procKey && episode.strategy.length > 0) {
      const proc = this.state.procedural[procKey] || {
        key: procKey,
        goalSample: episode.goal,
        steps: episode.strategy,
        successes: 0,
        failures: 0,
        verified: false,
        version: 1,
        source: 'execution_episode',
        createdAt: now,
        updatedAt: now,
      }
      if (episode.success) proc.successes += 1
      else proc.failures += 1
      // Strict promotion rule: only verified outcomes can mark a procedure verified
      if (episode.verified && episode.success) {
        proc.verified = true
        proc.steps = episode.strategy
        proc.version += 1
      }
      proc.updatedAt = now
      this.state.procedural[procKey] = proc
    }

    await this._persist()
    return { recorded: true, episode }
  }

  /**
   * Stores or updates semantic knowledge with deduplication, contradiction tracking,
   * configurable TTL expiration, versioning and provenance.
   * Never promotes unverified entries automatically to trusted=true.
   */
  async upsertSemanticKnowledge({ key, value, source = 'assistant', verified = false, confidence = 0.7, ttlSeconds = null } = {}) {
    await this.ensureLoaded()
    const cleanKey = normalizeKey(key)
    const cleanVal = String(value || '').trim()
    if (!cleanKey || !cleanVal) throw new TypeError('key e value são obrigatórios.')
    if (SECRET_CHECK.test(cleanVal)) return { saved: false, reason: 'SENSITIVE_DATA_BLOCKED' }

    const nowMs = Date.now()
    const now = new Date(nowMs).toISOString()
    const expiresAt = Number.isFinite(Number(ttlSeconds)) && Number(ttlSeconds) > 0
      ? new Date(nowMs + Number(ttlSeconds) * 1000).toISOString()
      : null
    const existing = this.state.semantic[cleanKey]
    if (existing && existing.value === cleanVal) {
      existing.verified = existing.verified || Boolean(verified)
      existing.confidence = Math.max(existing.confidence, Number(confidence) || 0.5)
      if (expiresAt) existing.expiresAt = expiresAt
      existing.updatedAt = now
      await this._persist()
      return { saved: true, deduplicated: true, contradictionDetected: false, entry: existing }
    }

    const contradictionDetected = Boolean(existing && existing.value !== cleanVal)
    const previousValues = Array.isArray(existing?.previousValues) ? [...existing.previousValues] : []
    if (contradictionDetected) {
      previousValues.push({
        value: existing.value,
        source: existing.source,
        replacedAt: now,
      })
      if (previousValues.length > 5) previousValues.shift()
    }

    const entry = {
      key: cleanKey,
      value: redactLogValue(cleanVal.slice(0, 1000)),
      source: String(source || 'assistant').slice(0, 64),
      verified: Boolean(verified),
      trusted: Boolean(verified),
      confidence: Math.max(0, Math.min(1, Number(confidence) || 0.5)),
      version: existing ? existing.version + 1 : 1,
      contradictionCount: (existing?.contradictionCount || 0) + (contradictionDetected ? 1 : 0),
      previousValues,
      expiresAt,
      createdAt: existing ? existing.createdAt : now,
      updatedAt: now,
    }
    this.state.semantic[cleanKey] = entry
    await this._persist()
    return { saved: true, deduplicated: false, contradictionDetected, entry }
  }

  /**
   * Deletes a semantic memory entry upon explicit user request.
   */
  async deleteSemanticKnowledge(key, { userAuthorized = false } = {}) {
    await this.ensureLoaded()
    if (userAuthorized !== true) {
      throw new Error('[ApprovalRequired] Exclusão de memória exige confirmação explícita do usuário.')
    }
    const cleanKey = normalizeKey(key)
    if (!cleanKey || !this.state.semantic[cleanKey]) {
      return { deleted: false, reason: 'NOT_FOUND' }
    }
    delete this.state.semantic[cleanKey]
    await this._persist()
    return { deleted: true, key: cleanKey }
  }

  /**
   * Corrects an existing semantic memory entry with explicit user authority.
   */
  async correctSemanticKnowledge(key, newValue, { userAuthorized = false, reason = 'user_correction' } = {}) {
    if (userAuthorized !== true) {
      throw new Error('[ApprovalRequired] Correção de memória exige confirmação explícita do usuário.')
    }
    return this.upsertSemanticKnowledge({
      key,
      value: newValue,
      source: reason,
      verified: true,
      confidence: 1.0,
    })
  }

  /**
   * Purges expired temporary semantic entries based on expiresAt.
   */
  async purgeExpired(nowMs = Date.now()) {
    await this.ensureLoaded()
    let removed = 0
    for (const [k, entry] of Object.entries(this.state.semantic)) {
      if (entry?.expiresAt && Date.parse(entry.expiresAt) <= nowMs) {
        delete this.state.semantic[k]
        removed += 1
      }
    }
    if (removed > 0) await this._persist()
    return { removed }
  }

  /**
   * Short-term conversation memory with automatic rolling summarization of older turns.
   */
  async addShortTermTurn(sessionId = 'default', { role = 'user', text = '' } = {}) {
    await this.ensureLoaded()
    const cleanText = String(text || '').trim()
    if (!cleanText) return { recorded: false, reason: 'EMPTY' }
    if (SECRET_CHECK.test(cleanText)) return { recorded: false, reason: 'SENSITIVE_DATA_BLOCKED' }

    const key = String(sessionId || 'default').slice(0, 80)
    const list = this.shortTermSessions.get(key) || []
    list.push({
      role: role === 'assistant' ? 'assistant' : 'user',
      text: redactLogValue(cleanText.slice(0, 600)),
      at: new Date().toISOString(),
    })

    let summarizedCount = 0
    if (list.length > MAX_SHORT_TERM_TURNS) {
      const overflow = list.splice(0, list.length - MAX_SHORT_TERM_TURNS)
      summarizedCount = overflow.length
      const snippet = overflow.map((t) => `${t.role}: ${t.text.slice(0, 80)}`).join(' | ')
      const prev = this.state.conversationSummaries[key]?.summary || ''
      this.state.conversationSummaries[key] = {
        sessionId: key,
        summary: `${prev ? `${prev} || ` : ''}${snippet}`.slice(-1200),
        turnsSummarized: (this.state.conversationSummaries[key]?.turnsSummarized || 0) + summarizedCount,
        updatedAt: new Date().toISOString(),
      }
      await this._persist()
    }

    this.shortTermSessions.set(key, list)
    return { recorded: true, activeTurns: list.length, summarizedCount }
  }

  getShortTermContext(sessionId = 'default') {
    const key = String(sessionId || 'default').slice(0, 80)
    return {
      sessionId: key,
      turns: [...(this.shortTermSessions.get(key) || [])],
      summary: this.state.conversationSummaries[key]?.summary || null,
    }
  }

  /**
   * Indexes a local document for contextual retrieval (secret-filtered & deduplicated).
   */
  async indexLocalDocument({ docId, title = '', content = '', tags = [] } = {}) {
    await this.ensureLoaded()
    const cleanId = normalizeKey(docId || title)
    const cleanContent = String(content || '').trim()
    if (!cleanId || !cleanContent) throw new TypeError('docId e content são obrigatórios.')
    if (SECRET_CHECK.test(cleanContent)) return { indexed: false, reason: 'SENSITIVE_DATA_BLOCKED' }

    const tokens = [...new Set(normalizeKey(`${title} ${cleanContent} ${tags.join(' ')}`).split('_').filter((t) => t.length > 2))].slice(0, 120)
    const now = new Date().toISOString()
    const existing = this.state.documents[cleanId]
    if (existing && existing.excerpt === cleanContent.slice(0, 1500)) {
      return { indexed: true, deduplicated: true, doc: existing }
    }

    const doc = {
      docId: cleanId,
      title: String(title || cleanId).slice(0, 140),
      excerpt: redactLogValue(cleanContent.slice(0, 1500)),
      tags: Array.isArray(tags) ? tags.slice(0, 12).map(String) : [],
      tokens,
      updatedAt: now,
    }
    this.state.documents[cleanId] = doc
    const docKeys = Object.keys(this.state.documents)
    if (docKeys.length > MAX_DOCUMENTS) {
      delete this.state.documents[docKeys[0]]
    }
    await this._persist()
    return { indexed: true, deduplicated: false, doc }
  }

  /**
   * Unified contextual search across semantic memory (non-expired), indexed local
   * documents, and recent verified episodes.
   */
  async searchContextualMemory(query = '', { limit = 8, nowMs = Date.now() } = {}) {
    await this.ensureLoaded()
    const qTokens = normalizeKey(query).split('_').filter((t) => t.length > 2)
    const results = []

    for (const entry of Object.values(this.state.semantic)) {
      if (entry?.expiresAt && Date.parse(entry.expiresAt) <= nowMs) continue
      const hay = normalizeKey(`${entry.key} ${entry.value}`)
      const hits = qTokens.length === 0 ? 1 : qTokens.filter((t) => hay.includes(t)).length
      if (hits > 0) {
        results.push({
          layer: 'semantic',
          key: entry.key,
          text: entry.value,
          verified: Boolean(entry.verified),
          score: hits + (entry.verified ? 0.5 : 0),
        })
      }
    }

    for (const doc of Object.values(this.state.documents || {})) {
      const hay = normalizeKey(`${doc.title} ${doc.excerpt} ${(doc.tags || []).join(' ')}`)
      const hits = qTokens.length === 0 ? 1 : qTokens.filter((t) => hay.includes(t)).length
      if (hits > 0) {
        results.push({
          layer: 'document',
          key: doc.docId,
          title: doc.title,
          text: doc.excerpt.slice(0, 240),
          score: hits + 0.25,
        })
      }
    }

    for (const ep of this.state.episodic.slice(-40)) {
      const hay = normalizeKey(ep.goal)
      const hits = qTokens.length === 0 ? 1 : qTokens.filter((t) => hay.includes(t)).length
      if (hits > 0) {
        results.push({
          layer: 'episodic',
          key: ep.episodeId,
          text: ep.goal,
          success: ep.success,
          score: hits,
        })
      }
    }

    return results
      .sort((a, b) => b.score - a.score)
      .slice(0, Math.max(1, Math.min(limit, 30)))
  }

  /**
   * Stores an authorized operational preference (requires explicit authorization flag).
   */
  async setOperationalPreference({ key, value, authorized = false } = {}) {
    await this.ensureLoaded()
    if (authorized !== true) {
      throw new Error('[ApprovalRequired] Preferências operacionais exigem autorização explícita.')
    }
    const cleanKey = normalizeKey(key)
    if (!cleanKey) throw new TypeError('key inválida.')
    const cleanVal = redactLogValue(String(value ?? '').slice(0, 500))
    const now = new Date().toISOString()
    const prev = this.state.operational[cleanKey]
    this.state.operational[cleanKey] = {
      key: cleanKey,
      value: cleanVal,
      authorized: true,
      version: prev ? prev.version + 1 : 1,
      updatedAt: now,
    }
    await this._persist()
    return { saved: true, preference: this.state.operational[cleanKey] }
  }

  async findVerifiedProcedures(query = '', limit = 5) {
    await this.ensureLoaded()
    const tokens = normalizeKey(query).split('_').filter((t) => t.length > 2)
    const verified = Object.values(this.state.procedural).filter((p) => p.verified === true)
    const scored = verified.map((p) => {
      const hay = normalizeKey(`${p.key} ${p.goalSample}`)
      const matches = tokens.length === 0 ? 1 : tokens.filter((t) => hay.includes(t)).length
      const rate = p.successes / Math.max(1, p.successes + p.failures)
      return { ...p, successRate: Number(rate.toFixed(3)), relevance: matches }
    })
    return scored
      .filter((p) => tokens.length === 0 || p.relevance > 0)
      .sort((a, b) => (b.relevance - a.relevance) || (b.successRate - a.successRate))
      .slice(0, Math.max(1, Math.min(limit, 20)))
  }

  async findStaleKnowledge(maxAgeDays = this.staleAfterDays) {
    await this.ensureLoaded()
    const cutoff = Date.now() - Math.max(1, Number(maxAgeDays) || 30) * 86_400_000
    return Object.values(this.state.semantic).filter((item) => Date.parse(item.updatedAt) < cutoff)
  }

  async consolidate() {
    await this.ensureLoaded()
    const now = new Date().toISOString()
    // Prune excess unverified semantic items if above cap
    const semanticKeys = Object.keys(this.state.semantic)
    let pruned = 0
    if (semanticKeys.length > MAX_SEMANTIC) {
      const unverified = semanticKeys
        .map((k) => this.state.semantic[k])
        .filter((e) => !e.verified)
        .sort((a, b) => Date.parse(a.updatedAt) - Date.parse(b.updatedAt))
      for (const item of unverified.slice(0, semanticKeys.length - MAX_SEMANTIC)) {
        delete this.state.semantic[item.key]
        pruned += 1
      }
    }

    // Prune failed-only unverified procedures if above cap
    const procKeys = Object.keys(this.state.procedural)
    if (procKeys.length > MAX_PROCEDURES) {
      const candidates = procKeys
        .map((k) => this.state.procedural[k])
        .filter((p) => !p.verified && p.successes === 0)
      for (const item of candidates.slice(0, procKeys.length - MAX_PROCEDURES)) {
        delete this.state.procedural[item.key]
        pruned += 1
      }
    }

    this.state.lastConsolidatedAt = now
    await this._persist()
    return {
      consolidatedAt: now,
      pruned,
      counts: {
        episodic: this.state.episodic.length,
        semantic: Object.keys(this.state.semantic).length,
        operational: Object.keys(this.state.operational).length,
        procedural: Object.keys(this.state.procedural).length,
        verifiedProcedures: Object.values(this.state.procedural).filter((p) => p.verified).length,
        recurringErrors: Object.keys(this.state.recurringErrors).length,
      },
    }
  }

  async getSummary() {
    await this.ensureLoaded()
    const stale = await this.findStaleKnowledge()
    const topErrors = Object.values(this.state.recurringErrors)
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
    return {
      counts: {
        episodic: this.state.episodic.length,
        semantic: Object.keys(this.state.semantic).length,
        operational: Object.keys(this.state.operational).length,
        procedural: Object.keys(this.state.procedural).length,
        verifiedProcedures: Object.values(this.state.procedural).filter((p) => p.verified).length,
        staleSemanticCount: stale.length,
      },
      topRecurringErrors: topErrors,
      lastConsolidatedAt: this.state.lastConsolidatedAt,
    }
  }
}

export function createAdaptiveLearningToolDefinitions(learningEngine) {
  if (!learningEngine) return []
  return [
    {
      name: 'get_adaptive_learning_summary',
      description: 'Retorna o resumo do sistema de aprendizagem adaptativa (memórias episódica, semântica, operacional, procedimental, erros recorrentes e itens desatualizados).',
      inputSchema: z.object({}),
      handler: async () => learningEngine.getSummary(),
    },
    {
      name: 'find_verified_procedures',
      description: 'Busca estratégias e procedimentos previamente verificados para reutilização em tarefas semelhantes.',
      inputSchema: z.object({
        query: z.string().max(200).default(''),
        limit: z.number().int().min(1).max(20).default(5),
      }),
      handler: async ({ query, limit }) => ({
        procedures: await learningEngine.findVerifiedProcedures(query, limit),
      }),
    },
    {
      name: 'record_execution_feedback',
      description: 'Registra feedback de execução e compara resultado esperado vs obtido. Informações não verificadas não são promovidas automaticamente.',
      inputSchema: z.object({
        goal: z.string().min(3).max(300),
        expected: z.string().max(500).default(''),
        actual: z.string().max(500).default(''),
        success: z.boolean(),
        verified: z.boolean().default(false),
        strategy: z.array(z.string().max(100)).max(20).default([]),
      }),
      handler: async (args) => learningEngine.recordEpisode(args),
    },
    {
      name: 'consolidate_adaptive_memory',
      description: 'Consolida a memória adaptativa, removendo ruído não verificado excedente e atualizando métricas.',
      inputSchema: z.object({}),
      handler: async () => learningEngine.consolidate(),
    },
  ]
}
