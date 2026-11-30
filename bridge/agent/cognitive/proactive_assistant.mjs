/**
 * JARVIS 3.0 — Proactive Assistant Engine
 * Gera sugestoes inteligentes e contextuais sem executar acoes destrutivas ou nao autorizadas.
 */

export class ProactiveAssistantEngine {
  constructor(options = {}) {
    const maxSuggestions = options.maxSuggestions ?? 2;
    if (!Number.isInteger(maxSuggestions) || maxSuggestions < 0 || maxSuggestions > 10) {
      throw new RangeError('maxSuggestions deve ser um inteiro entre 0 e 10.');
    }
    this.maxSuggestions = maxSuggestions;
  }

  /**
   * Avalia a situacao atual e propoe sugestoes uteis
   * @param {object} params
   * @returns {Array<object>} Lista de sugestoes proativas recomendadas
   */
  evaluate({ intent, lastAction, hardwarePressure, entities = {}, error = null } = {}) {
    const suggestions = [];

    // 1. Sugestao de recuperacao caso tenha ocorrido erro
    if (error) {
      suggestions.push({
        type: 'error_recovery',
        message: 'Identifiquei uma falha na operação. Deseja que eu analise o log de diagnóstico detalhado?',
        suggestedCommand: 'analisar_erro',
        confidence: 0.95
      });
      return suggestions;
    }

    // 2. Sugestao de Hardware se sob pressao
    if (hardwarePressure === 'HIGH' || hardwarePressure === 'CRITICAL') {
      suggestions.push({
        type: 'hardware_relief',
        message: 'A memória de vídeo (VRAM) ou RAM está com pressão elevada. Deseja descarregar modelos ociosos do Ollama?',
        suggestedCommand: 'unload_idle_models',
        confidence: 0.9
      });
    }

    // 3. Sugestao de codigo / testes
    if (intent === 'code' || lastAction === 'code_analysis') {
      suggestions.push({
        type: 'test_automation',
        message: 'Alterações de código detectadas. Deseja que eu execute a verificação de lint e testes de unidade?',
        suggestedCommand: 'npm test',
        confidence: 0.85
      });
    }

    // 4. Lembretes se datas foram identificadas
    if (entities?.dates && entities.dates.length > 0) {
      const date = entities.dates[0];
      suggestions.push({
        type: 'task_reminder',
        message: `Detectei menção à data "${date}". Deseja criar uma tarefa com lembrete no seu workspace?`,
        suggestedCommand: `criar_tarefa_data_${date}`,
        confidence: 0.8
      });
    }

    // 5. Sugestao de exportacao de relatorio se for sessao longa ou conclusao
    if (intent === 'planning' || intent === 'system') {
      suggestions.push({
        type: 'export_summary',
        message: 'Deseja exportar o resumo estruturado deste diagnóstico para Markdown?',
        suggestedCommand: 'exportar_relatorio_md',
        confidence: 0.75
      });
    }

    return suggestions.slice(0, this.maxSuggestions);
  }
}
