/**
 * JARVIS 4.0 — Query Complexity Analyzer & Hybrid Local+Free-Cloud Paradigms.
 *
 * Adapted from open-jarvis/OpenJarvis:
 *  - `src/openjarvis/learning/routing/complexity.py`
 *  - `src/openjarvis/agents/hybrid/{advisors,archon,skillorchestra}.py`
 * Copyright 2026 OpenJarvis Contributors (Stanford Hazy Research / Scaling Intelligence Lab)
 * Licensed under the Apache License, Version 2.0 (Apache-2.0).
 *
 * Strictly enforces FREE_ONLY_MODE ($0.00) and privacy-local routing.
 */

const CODE_SIGNALS = /```|`[^`]+`|\b(?:def|class|import|function|const|let|async|await|interface|type|SELECT|INSERT|CREATE\s+TABLE)\b|=>|->|\b(?:c[oó]digo|refatore|depure|bug|typescript|python|dockerfile|sql|teste\s+unit[aá]rio)\b/i
const MATH_SIGNALS = /\b(?:solve|integral|equation|proof|derivative|matrix|theorem|calculate|compute|probability|equa[cç][aã]o|derivada|integral|matriz|probabilidade|juros\s+compostos|amortiza[cç][aã]o|proje[cç][aã]o)\b/i
const REASONING_SIGNALS = /\b(?:explain|analyze|compare|why|step[- ]by[- ]step|trade-?\s*offs?|evaluate|pros\s+and\s+cons|explique|analise|compare|por\s+que|passo\s+a\s+passo|vantagens\s+e\s+desvantagens|arquitetura)\b/i
const MULTI_STEP_SIGNALS = /\b(?:step\s*\d|etapa\s*\d|primeiro\b.*\bdepois\b|first\b.*\b(?:next|then)\b|al[eé]m\s+disso|em\s+seguida|posteriormente)\b|\b\d+\.\s+/is
const CREATIVE_SIGNALS = /\b(?:create|design|draft|compose|redija|elabore|projete|escreva\s+um\s+(?:relat[oó]rio|documento|plano|artigo))\b/i
const THINKING_MODEL_RX = /\b(?:qwen3|qwq|deepseek-r1|r1)\b/i

/**
 * Scores query complexity in [0.0, 1.0], recommends token budget and selects
 * the optimal OpenJarvis hybrid paradigm (`local_direct`, `skillorchestra`, `advisors`, `archon_rank_fuse`).
 */
export function analyzeQueryComplexity(query = '', history = [], { targetModel = 'qwen3:1.7b', privacySensitive = false } = {}) {
  const clean = String(query || '').trim()
  if (!clean) {
    return {
      score: 0.05,
      tier: 'trivial',
      signals: [],
      isThinkingModel: THINKING_MODEL_RX.test(targetModel),
      suggestedMaxTokens: 256,
      hybridParadigm: 'local_direct',
    }
  }

  let score = 0.08
  const signals = []

  const wordCount = clean.split(/\s+/).filter(Boolean).length
  if (wordCount > 15) score += 0.10
  if (wordCount > 40) score += 0.14
  if (wordCount > 90) score += 0.12

  if (CODE_SIGNALS.test(clean)) {
    score += 0.24
    signals.push('code')
  }
  if (MATH_SIGNALS.test(clean)) {
    score += 0.20
    signals.push('math')
  }
  if (REASONING_SIGNALS.test(clean)) {
    score += 0.20
    signals.push('reasoning')
  }
  if (MULTI_STEP_SIGNALS.test(clean)) {
    score += 0.22
    signals.push('multi_step')
  }
  if (CREATIVE_SIGNALS.test(clean)) {
    score += 0.14
    signals.push('creative')
  }
  if (Array.isArray(history) && history.length >= 6) {
    score += 0.08
    signals.push('deep_context')
  }

  const clampedScore = Number(Math.min(1.0, Math.max(0.05, score)).toFixed(3))
  const tier = clampedScore < 0.30
    ? 'simple'
    : clampedScore < 0.62
      ? 'moderate'
      : clampedScore < 0.82
        ? 'complex'
        : 'frontier'

  const isThinkingModel = THINKING_MODEL_RX.test(String(targetModel || ''))
  const baseBudget = tier === 'simple'
    ? 384
    : tier === 'moderate'
      ? 768
      : tier === 'complex'
        ? 1536
        : 2304
  const suggestedMaxTokens = isThinkingModel ? Math.round(baseBudget * 1.6) : baseBudget

  let hybridParadigm = 'local_direct'
  if (!privacySensitive) {
    if (clampedScore >= 0.82) {
      hybridParadigm = 'archon_rank_fuse'
    } else if (clampedScore >= 0.62) {
      hybridParadigm = 'advisors'
    } else if (clampedScore >= 0.32) {
      hybridParadigm = 'skillorchestra'
    }
  }

  return {
    score: clampedScore,
    tier,
    signals,
    isThinkingModel,
    suggestedMaxTokens,
    hybridParadigm,
  }
}

/**
 * Inference-only Hybrid Local+Free-Cloud Paradigm Executor (OpenJarvis `agents/hybrid` port).
 * Uses ONLY local Ollama + zero-cost free providers (Gemini / Groq / OpenRouter free).
 */
export class HybridParadigmExecutor {
  constructor({ router } = {}) {
    this.router = router
  }

  async _collectCompletion({ messages, systemPrompt, preferredProvider, model, allowExternalProviders, signal, maxChars = 1800 }) {
    let text = ''
    let usedProvider = preferredProvider
    let usedModel = model
    const stream = this.router.chatStream({
      messages,
      systemPrompt,
      preferredProvider,
      model,
      allowExternalProviders,
      signal,
    })
    for await (const chunk of stream) {
      if (signal?.aborted) throw new Error('Execução cancelada.')
      if (chunk.provider) usedProvider = chunk.provider
      if (chunk.model) usedModel = chunk.model
      if (chunk.type === 'text_delta') {
        text += chunk.content
        if (text.length >= maxChars) break
      }
    }
    return { text: text.trim().slice(0, maxChars), provider: usedProvider, model: usedModel }
  }

  /**
   * Advisors paradigm (`advisors.py`):
   *  1. Free-cloud Advisor outlines concise strategic guidance / pitfalls.
   *  2. Local Executor synthesizes final PT-BR response grounded on that plan.
   */
  async runAdvisors({ prompt, systemPrompt = '', privacySensitive = false, signal } = {}) {
    if (privacySensitive || !this.router) {
      return { paradigm: 'local_direct', advisorGuidance: null }
    }

    const advisor = await this._collectCompletion({
      messages: [{
        role: 'user',
        content: `Forneça em até 4 tópicos curtos um plano técnico objetivo e armadilhas a evitar para responder à seguinte questão:\n\n${prompt}`,
      }],
      systemPrompt: 'Você é um Advisor estratégico conciso em PT-BR. Responda apenas com diretrizes técnicas verificáveis.',
      preferredProvider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      allowExternalProviders: true,
      signal,
      maxChars: 900,
    })

    const executor = await this._collectCompletion({
      messages: [
        {
          role: 'assistant',
          content: `[DIRETRIZES DO ADVISOR — validar antes de usar]:\n${advisor.text}`,
        },
        { role: 'user', content: prompt },
      ],
      systemPrompt: systemPrompt || 'Você é o executor principal do JARVIS em PT-BR.',
      preferredProvider: 'ollama',
      model: 'qwen3:1.7b',
      allowExternalProviders: true,
      signal,
      maxChars: 2000,
    })

    return {
      paradigm: 'advisors',
      advisorProvider: advisor.provider,
      advisorModel: advisor.model,
      executorProvider: executor.provider,
      executorModel: executor.model,
      advisorGuidance: advisor.text,
      answer: executor.text,
      costUsd: 0,
    }
  }

  /**
   * Archon paradigm (`archon.py`):
   *  Generates K=2 diverse candidate drafts and fuses/ranks them into a single verified answer.
   */
  async runArchon({ prompt, systemPrompt = '', privacySensitive = false, signal } = {}) {
    if (privacySensitive || !this.router) {
      return { paradigm: 'local_direct', candidatesCount: 0, answer: '' }
    }

    const [candLocal, candFree] = await Promise.allSettled([
      this._collectCompletion({
        messages: [{ role: 'user', content: prompt }],
        systemPrompt,
        preferredProvider: 'ollama',
        model: 'qwen3:1.7b',
        allowExternalProviders: false,
        signal,
        maxChars: 1200,
      }),
      this._collectCompletion({
        messages: [{ role: 'user', content: prompt }],
        systemPrompt,
        preferredProvider: 'groq',
        model: 'qwen/qwen3.8-27b',
        allowExternalProviders: true,
        signal,
        maxChars: 1200,
      }),
    ])

    const drafts = [candLocal, candFree]
      .filter((r) => r.status === 'fulfilled' && r.value?.text)
      .map((r) => r.value)

    if (drafts.length === 0) {
      return { paradigm: 'archon_rank_fuse', candidatesCount: 0, answer: '', costUsd: 0 }
    }
    if (drafts.length === 1) {
      return {
        paradigm: 'archon_rank_fuse',
        candidatesCount: 1,
        answer: drafts[0].text,
        providers: [drafts[0].provider],
        costUsd: 0,
      }
    }

    const fused = await this._collectCompletion({
      messages: [{
        role: 'user',
        content:
          `Pergunta original: ${prompt}\n\n` +
          `Candidato A (${drafts[0].provider}):\n${drafts[0].text}\n\n` +
          `Candidato B (${drafts[1].provider}):\n${drafts[1].text}\n\n` +
          'Sintetize a melhor resposta final em português do Brasil (PT-BR), mantendo apenas fatos consistentes e descartando contradições.',
      }],
      systemPrompt: systemPrompt || 'Você é o Fuser Archon do JARVIS em PT-BR.',
      preferredProvider: 'gemini',
      model: 'gemini-3.1-flash-lite',
      allowExternalProviders: true,
      signal,
      maxChars: 2000,
    })

    return {
      paradigm: 'archon_rank_fuse',
      candidatesCount: drafts.length,
      providers: [...new Set([...drafts.map((d) => d.provider), fused.provider])],
      answer: fused.text,
      costUsd: 0,
    }
  }
}
