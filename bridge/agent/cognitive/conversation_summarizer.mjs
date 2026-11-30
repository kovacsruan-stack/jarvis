/**
 * JARVIS 3.0 — Progressive Conversation Summarizer
 * Resumo progressivo e hierarquico com janela deslizante para otimizacao de contexto (2K / 4K tokens).
 */

export class ConversationSummarizer {
  constructor(options = {}) {
    this.maxVerbatimTurns = options.maxVerbatimTurns || 6;
    this.maxSummaryLength = options.maxSummaryLength || 600;
  }

  /**
   * Compacta o historico mantendo os turnos recentes e resumindo os antigos
   * @param {Array<object>} history - Lista completa de turnos [{ role, content, timestamp }]
   * @param {string} existingSummary - Resumo cumulativo anterior
   * @returns {object} { prunedHistory, runningSummary, compressionRatio }
   */
  compress(history = [], existingSummary = '') {
    if (!Array.isArray(history) || history.length <= this.maxVerbatimTurns) {
      return {
        prunedHistory: history,
        runningSummary: existingSummary,
        compressionRatio: 1.0,
        wasCompressed: false
      };
    }

    const turnsToKeep = history.slice(-this.maxVerbatimTurns);
    const turnsToSummarize = history.slice(0, -this.maxVerbatimTurns);

    const extractedPoints = [];

    for (const turn of turnsToSummarize) {
      const content = String(turn.content || '').trim();
      const role = turn.role === 'user' ? 'Usuário' : 'JARVIS';

      // Extrai decisoes ou fatos principais
      if (turn.role === 'user') {
        const querySummary = content.length > 80 ? `${content.slice(0, 80)}...` : content;
        extractedPoints.push(`${role} solicitou: "${querySummary}"`);
      } else {
        // Se a resposta do JARVIS tem calculo, resultado ou ferramenta
        if (content.includes('=')) {
          const match = content.match(/[^.\n]+=[^.\n]+/);
          if (match) extractedPoints.push(`Resultado: ${match[0].trim()}`);
        } else {
          const shortResp = content.length > 90 ? `${content.slice(0, 90)}...` : content;
          extractedPoints.push(`${role} informou: "${shortResp}"`);
        }
      }
    }

    const newSummaryPortion = extractedPoints.join(' | ');
    let combinedSummary = existingSummary 
      ? `${existingSummary} | [Anterior]: ${newSummaryPortion}`
      : `[Contexto resumido das interações anteriores]: ${newSummaryPortion}`;

    if (combinedSummary.length > this.maxSummaryLength) {
      combinedSummary = `${combinedSummary.slice(0, this.maxSummaryLength)}...`;
    }

    const originalCharCount = history.reduce((acc, t) => acc + (t.content?.length || 0), 0);
    const compressedCharCount = turnsToKeep.reduce((acc, t) => acc + (t.content?.length || 0), 0) + combinedSummary.length;
    const compressionRatio = originalCharCount > 0 
      ? Number((compressedCharCount / originalCharCount).toFixed(2)) 
      : 1.0;

    return {
      prunedHistory: turnsToKeep,
      runningSummary: combinedSummary,
      compressionRatio,
      wasCompressed: true,
      summarizedTurnsCount: turnsToSummarize.length
    };
  }

  /**
   * Formata as mensagens para injecao no prompt da LLM
   */
  formatForLLM(history = [], summary = '') {
    const formatted = [];

    if (summary && summary.trim().length > 0) {
      formatted.push({
        role: 'system',
        content: `[RESUMO PROGRESSIVO DA CONVERSA]: ${summary}`
      });
    }

    for (const turn of history) {
      formatted.push({
        role: turn.role,
        content: turn.content
      });
    }

    return formatted;
  }
}
