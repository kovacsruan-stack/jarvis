/**
 * JARVIS 3.0 — Fact Verification & Contradiction Detection Engine
 * Classificacao tri-state de fatos (CONFIRMED_FACT, HYPOTHESIS, UNKNOWN) e protecao contra contradicoes.
 */

export class FactVerifierEngine {
  constructor(options = {}) {
    const stableFacts = {
      cost_policy: 'FREE_ONLY_MODE_ZERO_COST',
      security_policy: 'R0_TO_R4_STRICT',
      workspaces: ['personal', 'ads', 'development', 'treinador_ruan', 'studio_rk'],
      ...(options.hardwareProfile || {}),
      ...(options.immutableFacts || {}),
    }
    this.immutableFacts = new Map(Object.entries(stableFacts))
  }

  setHardwareProfile(profile = {}) {
    if (!profile || typeof profile !== 'object' || Array.isArray(profile)) {
      throw new TypeError('hardwareProfile deve ser um objeto.')
    }
    for (const [key, value] of Object.entries(profile)) {
      if (value === null) this.immutableFacts.delete(key)
      else if (value !== undefined) this.immutableFacts.set(key, value)
    }
  }

  /**
   * Classifica uma afirmacao no modelo tri-state
   * @param {string} statement - Afirmacao a ser avaliada
   * @param {object} evidence - Evidencias (ferramentas, memoria, determinismo)
   * @returns {object} Classificacao e fundamentacao
   */
  classifyStatement(statement = '', evidence = {}) {
    const text = String(statement || '').trim();
    if (!text) {
      return { status: 'UNKNOWN', confidence: 0.0, evidence: 'empty_statement' };
    }

    if (evidence.isDeterministic || evidence.toolVerified) {
      return {
        status: 'CONFIRMED_FACT',
        confidence: 1.0,
        evidence: evidence.source || 'deterministic_tool_execution'
      };
    }

    if (evidence.memoryMatch && evidence.memoryConfidence >= 0.8) {
      return {
        status: 'CONFIRMED_FACT',
        confidence: evidence.memoryConfidence,
        evidence: `persistent_memory_id_${evidence.memoryId || 'fts5'}`
      };
    }

    // Heuristica para hipotese vs desconhecido
    const isHypothetical = /\b(pode ser|talvez|provavelmente|possivelmente|estimado|em tese|supostamente)\b/i.test(text);
    if (isHypothetical) {
      return {
        status: 'HYPOTHESIS',
        confidence: 0.5,
        evidence: 'explicit_probabilistic_language'
      };
    }

    // Se afirma algo categórico sem evidencias
    const isCategorical = /\b(com certeza|definitivamente|sem duvida|sempre|nunca|garantido)\b/i.test(text);
    if (isCategorical && !evidence.memoryMatch && !evidence.toolVerified) {
      return {
        status: 'HYPOTHESIS',
        confidence: 0.4,
        evidence: 'unverified_categorical_claim'
      };
    }

    return {
      status: 'UNKNOWN',
      confidence: 0.3,
      evidence: 'lacks_empirical_verification'
    };
  }

  /**
   * Detecta contradicoes entre a resposta proposta e fatos conhecidos ou memorias
   * @param {string} proposedText 
   * @param {Array<object>} knownMemories 
   * @returns {object} Resultado da verificacao de contradicao
   */
  detectContradictions(proposedText = '', knownMemories = []) {
    const conflicts = [];
    const lower = proposedText.toLowerCase();

    // Hardware só é considerado fato quando veio de um perfil de máquina atual.
    const gpuModel = this.immutableFacts.get('gpu_model')
    const gpuVramMiB = Number(this.immutableFacts.get('gpu_vram_mb'))
    if (gpuModel && Number.isFinite(gpuVramMiB) && gpuVramMiB > 0) {
      const modelText = String(gpuModel).toLowerCase()
      const modelAlias = modelText.split(/\s+/).slice(-2).join(' ')
      const mentionsConfiguredGpu = lower.includes(modelText) || (modelAlias && lower.includes(modelAlias))
      const vramMatch = lower.match(/(\d+(?:[.,]\d+)?)\s*gb\s*(?:de\s*)?vram|vram\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*gb/i)
      const claimedVramGb = vramMatch
        ? Number((vramMatch[1] || vramMatch[2]).replace(',', '.'))
        : Number.NaN
      const expectedVramGb = gpuVramMiB / 1024

      if (mentionsConfiguredGpu && Number.isFinite(claimedVramGb) &&
          Math.abs(claimedVramGb - expectedVramGb) > 0.5) {
        conflicts.push({
          type: 'hardware_spec_contradiction',
          field: 'gpu_vram',
          expected: `${gpuVramMiB} MiB (${expectedVramGb.toFixed(1)} GB)`,
          foundInText: 'Afirmou valor de VRAM incompatível com o perfil de GPU configurado',
          severity: 'HIGH'
        })
      }
    }

    // Ex: Modelo de custos
    if (/(?:recomendo|sugiro|compre|contrate|assine|pague|ative)\b.{0,60}\b(?:assinatura paga|creditos?\s+(?:da\s+)?api|api\s+paga)/i.test(lower)) {
      conflicts.push({
        type: 'policy_contradiction',
        field: 'cost_policy',
        expected: '100% Gratuito / Zero Custo ($0.00)',
        foundInText: 'Menciona custos ou compra de creditos, violando diretriz gratuita',
        severity: 'CRITICAL'
      });
    }

    // 2. Checagem contra memorias persistentes passadas
    if (Array.isArray(knownMemories)) {
      for (const mem of knownMemories) {
        if (!mem.content) continue;
        const memLower = String(mem.content).toLowerCase();

        // Checagem basica de contradicao por antonimos / negacoes chave
        // Ex: usuario diz "gosto de cafe" vs modelo diz "voce odeia cafe"
        if (memLower.includes('gosto de') && lower.includes('nao gosta de')) {
          const item = memLower.split('gosto de')[1]?.trim().slice(0, 30);
          if (item && lower.includes(item)) {
            conflicts.push({
              type: 'memory_contradiction',
              field: 'preference',
              memorySnippet: mem.content,
              foundInText: `Contradiz a preferencia memorizada sobre ${item}`,
              severity: 'MEDIUM'
            });
          }
        }
      }
    }

    return {
      hasContradiction: conflicts.length > 0,
      conflictCount: conflicts.length,
      conflicts,
      verdict: conflicts.length === 0 ? 'CONSISTENT' : (conflicts.some(c => c.severity === 'CRITICAL') ? 'REJECT' : 'WARN')
    };
  }
}
