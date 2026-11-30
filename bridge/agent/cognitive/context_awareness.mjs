/**
 * JARVIS 3.0 — Context Awareness & Intent Understanding Engine
 * Compreensao de contexto de conversa, extracao de intencoes, entidades, urgencia e resolucao anaphorica.
 */

export class ContextAwarenessEngine {
  constructor(options = {}) {
    const maxHistoryTurns = options.maxHistoryTurns ?? 10;
    if (!Number.isInteger(maxHistoryTurns) || maxHistoryTurns < 1 || maxHistoryTurns > 100) {
      throw new RangeError('maxHistoryTurns deve ser um inteiro entre 1 e 100.');
    }
    this.maxHistoryTurns = maxHistoryTurns;
  }

  /**
   * Extrai intencoes, entidades, urgencia e contexto relevante de uma entrada do usuario.
   * @param {string} text - Entrada do usuario
   * @param {Array<object>} history - Historico conversacional recente
   * @param {object} context - Contexto adicional (workspace, activeModel, etc)
   * @returns {object} Metadados contextuais e cognitivos
   */
  analyze(text = '', history = [], context = {}) {
    const rawText = String(text || '').trim();
    const normalized = rawText.toLowerCase();

    const intent = this.detectIntent(normalized, rawText);
    const entities = this.extractEntities(rawText);
    const urgency = this.calculateUrgency(normalized);
    const resolvedReferences = this.resolveAnaphora(rawText, history);
    const contextualKeywords = this.extractKeywords(rawText);

    return {
      rawText,
      intent: intent.type,
      intentConfidence: intent.confidence,
      secondaryIntents: intent.secondary,
      entities,
      urgency: urgency.score,
      urgencyReason: urgency.reason,
      isUrgent: urgency.score >= 0.7,
      resolvedReferences,
      contextualKeywords,
      workspace: context.workspace || 'personal',
      timestamp: new Date().toISOString()
    };
  }

  /**
   * Detecta intencao primaria e confianca
   */
  detectIntent(normalized, raw) {
    const scores = {
      math: 0,
      code: 0,
      system: 0,
      home_automation: 0,
      memory: 0,
      planning: 0,
      query: 0,
      conversation: 0
    };

    // Math patterns
    if (/[0-9]+\s*[+\-*/^%]\s*[0-9]+|quanto é|calcul|raiz quadrada|hipotenusa|porcento|juros/i.test(raw)) {
      scores.math += 0.85;
    }

    // Code patterns
    if (/```|def |function |const |let |class |git |npm |python|javascript|typescript|debug|bug|erro de compilacao|refator/i.test(raw)) {
      scores.code += 0.8;
    }

    // System patterns
    if (/cpu|gpu|ram|vram|temperatura|disco|processo|hardware|memoria do windows|pagefile|status do pc/i.test(normalized)) {
      scores.system += 0.85;
    }

    // Home automation
    const homeDeviceMention = /\b(luz|lampada|ar condicionado|temperatura da sala|portao|interruptor|home assistant)\b/i.test(normalized);
    const homeActionMention = /\b(ligue|ligar|liga|acenda|acender|desligue|desligar|desliga|apague|apagar)\b.{0,40}\b(luz|lampada|ar condicionado|portao|interruptor)\b/i.test(normalized);
    if (homeDeviceMention || homeActionMention) {
      scores.home_automation += 0.85;
    }

    // Memory patterns
    if (/lembre-se|guarde isso|salve na memoria|o que voce sabe sobre|lembra de|minha memoria|esqueça/i.test(normalized)) {
      scores.memory += 0.9;
    }

    // Planning / DAG
    if (/plano|passo a passo|etapas|decomponha|planeje|roteiro|cronograma|tarefas/i.test(normalized)) {
      scores.planning += 0.8;
    }

    // Queries
    if (/como|por que|o que e|qual|quando|onde|quem|explique|pesquise/i.test(normalized)) {
      scores.query += 0.6;
    }

    // Default conversation
    scores.conversation += 0.3;

    // Pick top intent
    const sorted = Object.entries(scores).sort((a, b) => b[1] - a[1]);
    const top = sorted[0];
    const secondary = sorted.filter(([k, v]) => v > 0.4 && k !== top[0]).map(([k]) => k);

    return {
      type: top[1] >= 0.5 ? top[0] : 'conversation',
      confidence: Math.min(1.0, Math.max(0.4, top[1])),
      secondary
    };
  }

  /**
   * Extrai entidades estruturadas
   */
  extractEntities(text) {
    const entities = {
      numbers: [],
      dates: [],
      filePaths: [],
      codeIdentifiers: [],
      hardwareTerms: []
    };

    // Numbers
    const numberMatches = text.match(/-?\b\d+([.,]\d+)?\b/g);
    if (numberMatches) {
      entities.numbers = [...new Set(numberMatches.map(n => Number(n.replace(',', '.'))).filter(n => !Number.isNaN(n)))];
    }

    // File paths Windows/Unix
    const pathMatches = text.match(/(?:[a-zA-Z]:\\[a-zA-Z0-9_\-.\\]+|[a-zA-Z0-9_\-./\\]+\.(?:mjs|js|ts|py|json|md|txt|html|css))/gi);
    if (pathMatches) {
      entities.filePaths = [...new Set(pathMatches)];
    }

    // Dates / Time terms
    const dateMatches = text.match(/\b\d{1,2}[/-]\d{1,2}[/-]\d{2,4}\b|\b(hoje|amanha|ontem|segunda|terca|quarta|quinta|sexta|sabado|domingo)\b/gi);
    if (dateMatches) {
      entities.dates = [...new Set(dateMatches.map(d => d.toLowerCase()))];
    }

    // Hardware terms
    const hwMatches = text.match(/\b(?:gtx\s*\d{3,4}|rtx\s*\d{3,4}(?:\s*ti|\s*super)?|radeon\s*(?:rx\s*)?\d{3,4}|geforce|intel\s*core|core\s*i[3579]|ryzen\s*[3579]|xeon|threadripper|arc\s*a?\d{3,4}|vram|cpu|gpu|ram|ddr[345]|pagefile|swap|ollama|cuda|rocm|ssd|nvme|hdd)\b/gi);
    if (hwMatches) {
      entities.hardwareTerms = [...new Set(hwMatches.map(h => h.toLowerCase()))];
    }

    return entities;
  }

  /**
   * Calcula pontuacao de urgencia (0.0 a 1.0)
   */
  calculateUrgency(normalized) {
    let score = 0.1;
    const reasons = [];

    if (/urgente|emergencia|imediatamente|asap|socorro|rapido/i.test(normalized)) {
      score += 0.6;
      reasons.push('explicit_urgency_words');
    }

    if (/travou|quebrou|erro fatal|crash|falhou|nao funciona|parou tudo/i.test(normalized)) {
      score += 0.5;
      reasons.push('critical_failure_detected');
    }

    if (/superaquec|temperatura alta|vram cheia|memoria esgotada/i.test(normalized)) {
      score += 0.4;
      reasons.push('hardware_pressure_alert');
    }

    if (/!{2,}|\?{2,}/.test(normalized)) {
      score += 0.15;
      reasons.push('strong_punctuation');
    }

    return {
      score: Math.min(1.0, score),
      reason: reasons.length > 0 ? reasons.join('; ') : 'standard_priority'
    };
  }

  /**
   * Resolve anaphora (pronomes e referencias a turnos anteriores)
   */
  resolveAnaphora(text, history = []) {
    const references = [];
    const normalized = text.toLowerCase();

    const hasAnaphora = /\b(isso|esse|essa|aquele|aquela|o mesmo|a mesma|o anterior|dele|dela)\b/i.test(normalized);
    if (!hasAnaphora || !Array.isArray(history) || history.length === 0) {
      return references;
    }

    // Ignora respostas de ferramentas e mensagens vazias ao resolver referencias.
    const startIndex = Math.max(0, history.length - this.maxHistoryTurns);
    for (let index = history.length - 1; index >= startIndex; index -= 1) {
      const turn = history[index];
      if (!turn || !['user', 'assistant'].includes(turn.role)) continue;
      const content = String(turn.content ?? '').trim();
      if (!content) continue;
      references.push({
        referenceFound: true,
        sourceTurn: index,
        sourceRole: turn.role,
        snippet: content.slice(0, 100)
      });
      break;
    }

    return references;
  }

  /**
   * Extrai palavras-chave contextuais para busca FTS5
   */
  extractKeywords(text) {
    const stopwords = new Set([
      'o', 'a', 'os', 'as', 'um', 'uma', 'uns', 'umas', 'de', 'do', 'da', 'dos', 'das',
      'em', 'no', 'na', 'nos', 'nas', 'por', 'pelo', 'pela', 'pelos', 'pelas', 'para', 'pra',
      'com', 'como', 'que', 'se', 'mas', 'ou', 'e', 'eu', 'voce', 'ele', 'ela', 'jarvis',
      'fazer', 'pode', 'qual', 'quando', 'onde', 'como'
    ]);

    const words = text
      .toLowerCase()
      .replace(/[^\w\sáéíóúâêîôûãõç]/g, ' ')
      .split(/\s+/)
      .filter(w => w.length > 2 && !stopwords.has(w));

    return [...new Set(words)].slice(0, 8);
  }
}
