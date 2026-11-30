/**
 * JARVIS 3.0 — Multi-Agent Collaboration Engine
 * Orquestra cooperacao sequencial entre agentes especializados preservando limites de hardware.
 */

export class MultiAgentCollaborator {
  constructor(coordinator, options = {}) {
    this.coordinator = coordinator;
    this.maxSpecialists = options.maxSpecialists || 3;
  }

  /**
   * Determina os agentes necessarios para um objetivo multidisciplinar
   * @param {string} prompt 
   * @param {object} contextAwareness 
   * @returns {Array<string>} Nomes dos agentes requeridos em ordem de execucao
   */
  resolveRoster(prompt, _contextAwareness = {}) {
    const raw = String(prompt || '').toLowerCase();
    const roster = [];

    // Verificacao de necessidades de sistema / hardware
    if (/cpu|gpu|vram|ram|desempenho|hardware|recursos/i.test(raw)) {
      roster.push('Jarvis System');
    }

    // Verificacao de codigo / desenvolvimento
    if (/codigo|script|funcao|refator|python|javascript|typescript|bug/i.test(raw)) {
      roster.push('Jarvis Developer');
    }

    // Verificacao de calculo / analise
    if (/calcul|financeir|analis|estatistic|juros|tabela/i.test(raw)) {
      roster.push('Jarvis Analyst');
    }

    // Verificacao de automacao residencial
    if (/casa|luz|quarto|sala|temperatura.*ambiente|home assistant/i.test(raw)) {
      roster.push('Jarvis Home');
    }

    // Verificacao de memoria
    if (/lembr|historico|preferencia|guardad/i.test(raw)) {
      roster.push('Jarvis Memory');
    }

    // Se mais de um especialista foi acionado, ou se for planejamento
    if (roster.length > 1 || /planej|etapas|projeto/i.test(raw)) {
      if (!roster.includes('Jarvis Planner')) {
        roster.unshift('Jarvis Planner');
      }
    }

    // Se nenhum especifico, fica com o Geral
    if (roster.length === 0) {
      roster.push('Jarvis General');
    }

    return roster.slice(0, this.maxSpecialists);
  }

  /**
   * Conduz um pipeline colaborativo sequencial (sem saturacao de hardware)
   * @param {string} prompt 
   * @param {Array<string>} specialistNames 
   * @param {Function} executeAgentTurn - Callback para executar turno com o agente indicado
   * @returns {Promise<object>} Resultado consolidado
   */
  async collaborate(prompt, specialistNames, executeAgentTurn) {
    const contributions = [];

    for (const name of specialistNames) {
      const agent = this.coordinator?.getAgent(name);
      if (!agent) continue;

      const subPrompt = `[Papel: ${agent.name} - ${agent.roleDescription}]\nAnalise e contribua com sua especialidade para a solicitacao:\n"${prompt}"\nResponda apenas aos aspectos do seu dominio de forma concisa.`;
      
      try {
        const result = await executeAgentTurn(agent, subPrompt);
        contributions.push({
          agent: agent.name,
          role: agent.roleDescription,
          output: result.text || result.content || String(result)
        });
      } catch (err) {
        contributions.push({
          agent: agent.name,
          role: agent.roleDescription,
          error: err.message
        });
      }
    }

    // Sintese final
    const synthesis = contributions.map(c => `### Contribuição [${c.agent}]\n${c.output || `(Erro: ${c.error})`}`).join('\n\n');

    return {
      specialistsUsed: contributions.map(c => c.agent),
      contributionsCount: contributions.length,
      contributions,
      consolidatedSummary: synthesis
    };
  }
}
