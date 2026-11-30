/**
 * JARVIS 3.0 — Fact Verification & Contradiction Detection Engine
 * Classificacao tri-state de fatos (CONFIRMED_FACT, HYPOTHESIS, UNKNOWN) e protecao contra contradicoes.
 */

export class FactVerifierEngine {
  constructor(_options = {}) {
    // Fatos de hardware e arquitetura imutaveis conhecidos
    this.immutableFacts = new Map([
      ['gpu_model', 'NVIDIA GeForce GTX 1650'],
      ['gpu_vram_mb', 4096],
      ['cpu_model', 'Intel Core i5-9300HF'],
      ['cpu_cores', 4],
      ['cpu_threads', 8],
      ['cost_policy', 'FREE_ONLY_MODE_ZERO_COST'],
      ['security_policy', 'R0_TO_R4_STRICT'],
      ['workspaces', ['personal', 'ads', 'development', 'treinador_ruan', 'studio_rk']]
    ]);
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

    // 1. Checagem contra fatos imutaveis do sistema JARVIS
    // Ex: VRAM da GTX 1650
    if (/gtx 1650.*(8gb|12gb|16gb|24gb)|(8|12|16|24)\s*gb.*vram/i.test(lower)) {
      conflicts.push({
        type: 'hardware_spec_contradiction',
        field: 'gpu_vram',
        expected: '4096 MB (4GB)',
        foundInText: 'Afirmou valor de VRAM incompativel com a GTX 1650',
        severity: 'HIGH'
      });
    }

    // Ex: Modelo de custos
    if (/assinatura paga|custo da api do gemini|comprar creditos openai/i.test(lower)) {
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
