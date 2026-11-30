/**
 * JARVIS 3.0 — Adaptive Reasoning & Task Decomposition Engine
 * Decomposicao em DAG de subtarefas, auto-reflexao (Self-Reflection) e pontuacao de confianca (Confidence Scoring).
 */

export class AdaptiveReasoningEngine {
  constructor(options = {}) {
    const threshold = options.minConfidenceThreshold ?? 0.65;
    if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold < 0 || threshold > 1) {
      throw new RangeError('minConfidenceThreshold deve ser um número entre 0 e 1.');
    }
    this.minConfidenceThreshold = threshold;
  }

  /**
   * Avalia a complexidade e decide a estrategia de raciocinio
   * @param {string} prompt 
   * @param {object} contextAwareness
   * @param {object} hardwareStatus
   * @returns {object} Estrategia selecionada
   */
  selectStrategy(prompt, contextAwareness = {}, hardwareStatus = {}) {
    const isMath = contextAwareness.intent === 'math';
    const isHardwareHeavy = hardwareStatus.pressure === 'CRITICAL' || hardwareStatus.pressure === 'HIGH';

    // Determina complexidade
    let complexity = 'simple';
    const wordCount = prompt.split(/\s+/).length;
    const stepsKeywords = /passo a passo|etapas|primeiro.*depois|em seguida|decomponha|planeje|pipeline/i.test(prompt);

    if (stepsKeywords || wordCount > 40 || (contextAwareness.entities?.filePaths?.length > 1)) {
      complexity = 'complex';
    } else if (wordCount > 15 || contextAwareness.intent === 'code' || contextAwareness.intent === 'planning') {
      complexity = 'moderate';
    }

    let strategy = 'direct';
    if (isMath) {
      strategy = 'deterministic_direct';
    } else if (complexity === 'complex') {
      strategy = isHardwareHeavy ? 'sequential_react' : 'dag_multi_agent';
    } else if (complexity === 'moderate') {
      strategy = 'react';
    }

    return {
      strategy,
      complexity,
      reason: `Complexity '${complexity}', hardware pressure '${hardwareStatus.pressure || 'LOW'}', intent '${contextAwareness.intent}'`,
      maxSteps: complexity === 'complex' ? 5 : (complexity === 'moderate' ? 3 : 1)
    };
  }

  /**
   * Decompoe uma solicitacao complexa em um DAG de subtarefas
   * @param {string} prompt 
   * @param {object} contextAwareness 
   * @returns {object} DAG com nos e arestas de dependencia
   */
  decomposeTask(prompt, contextAwareness = {}) {
    const nodes = [];
    const edges = [];

    const intent = contextAwareness.intent || 'conversation';

    if (intent === 'code') {
      nodes.push(
        { id: 'step_1_inspect', title: 'Inspecionar codigo e estrutura do arquivo', agent: 'Jarvis Developer', status: 'pending' },
        { id: 'step_2_diagnose', title: 'Diagnosticar problemas ou propor solucao', agent: 'Jarvis Developer', status: 'pending' },
        { id: 'step_3_verify', title: 'Verificar seguranca R0-R4 e conformidade de testes', agent: 'Jarvis Developer', status: 'pending' }
      );
      edges.push({ from: 'step_1_inspect', to: 'step_2_diagnose' });
      edges.push({ from: 'step_2_diagnose', to: 'step_3_verify' });
    } else if (intent === 'planning') {
      nodes.push(
        { id: 'step_1_goals', title: 'Definir objetivos e restricoes de hardware', agent: 'Jarvis Planner', status: 'pending' },
        { id: 'step_2_dag', title: 'Estruturar DAG de execucao sequencial', agent: 'Jarvis Planner', status: 'pending' },
        { id: 'step_3_review', title: 'Validar viabilidade com especialista do dominio', agent: 'Jarvis General', status: 'pending' }
      );
      edges.push({ from: 'step_1_goals', to: 'step_2_dag' });
      edges.push({ from: 'step_2_dag', to: 'step_3_review' });
    } else if (intent === 'system') {
      nodes.push(
        { id: 'step_1_hardware', title: 'Coletar metricas reais de CPU, GPU, VRAM e RAM', agent: 'Jarvis System', status: 'pending' },
        { id: 'step_2_diagnose', title: 'Avaliar gargalos e pressao termica/memoria', agent: 'Jarvis System', status: 'pending' },
        { id: 'step_3_remedy', title: 'Propor otimizacao ou liberacao de recursos', agent: 'Jarvis System', status: 'pending' }
      );
      edges.push({ from: 'step_1_hardware', to: 'step_2_diagnose' });
      edges.push({ from: 'step_2_diagnose', to: 'step_3_remedy' });
    } else {
      // Decomposicao generica
      nodes.push(
        { id: 'step_1_analyze', title: 'Compreender contexto e requisitos', agent: 'Jarvis General', status: 'pending' },
        { id: 'step_2_execute', title: 'Executar raciocinio ou chamada de ferramenta', agent: 'Jarvis General', status: 'pending' }
      );
      edges.push({ from: 'step_1_analyze', to: 'step_2_execute' });
    }

    return {
      taskCount: nodes.length,
      nodes,
      edges,
      isDag: true,
      readyNodes: [nodes[0].id]
    };
  }

  /**
   * Avalia a qualidade e completude da resposta gerada (Self-Reflection)
   * @param {string} prompt - Pergunta original
   * @param {string} response - Resposta proposta
   * @param {object} options
   * @returns {object} Metricas de auto-reflexao
   */
  selfReflect(prompt, response, _options = {}) {
    const issues = [];
    let score = 1.0;

    const trimmedResp = String(response || '').trim();
    if (trimmedResp.length === 0) {
      return {
        passed: false,
        score: 0.0,
        issues: ['empty_response'],
        recommendation: 'regenerate'
      };
    }

    // Verifica completude de blocos de codigo
    const codeBlockOpenings = (trimmedResp.match(/```[a-zA-Z0-9_-]*/g) || []).length;
    if (codeBlockOpenings > 0 && codeBlockOpenings % 2 !== 0) {
      issues.push('unclosed_code_block');
      score -= 0.4;
    }

    // Verifica se pergunta continha calculo e resposta possui numero
    if (/[0-9]+\s*[+\-*/]/.test(prompt) && !/\d+([.,]\d+)?/.test(trimmedResp)) {
      issues.push('missing_numeric_result');
      score -= 0.4;
    }

    // Uma limitação honesta não é defeito: não penalize respostas que admitem
    // ausência de ferramenta, acesso ou evidência verificável.

    // Penalidade por respostas excessivamente truncadas
    if (trimmedResp.length < 15 && prompt.length > 50) {
      issues.push('response_too_terse');
      score -= 0.3;
    }

    const finalScore = Math.max(0.0, Math.min(1.0, score));
    const passed = issues.length === 0 && finalScore >= this.minConfidenceThreshold;
    return {
      passed,
      score: Number(finalScore.toFixed(2)),
      issues,
      recommendation: passed ? 'accept' : 'refine'
    };
  }

  /**
   * Calcula pontuacao de confianca da resposta (Confidence Score)
   * @param {object} params
   * @returns {object}
   */
  computeConfidence({ provider, toolUsed, selfReflectionScore, claimGuardResult, contradictionResult, deterministic = false }) {
    const conflicts = Array.isArray(contradictionResult?.conflicts)
      ? contradictionResult.conflicts
      : []
    const hasContradiction = contradictionResult?.hasContradiction === true || conflicts.length > 0
    const severities = conflicts.map((conflict) => conflict?.severity)
    const contradictionPenalty = !hasContradiction
      ? 0
      : severities.includes('CRITICAL')
        ? 0.5
        : severities.includes('HIGH')
          ? 0.3
          : severities.includes('MEDIUM')
            ? 0.15
            : 0.2

    if (deterministic && !hasContradiction) {
      return {
        score: 1.0,
        level: 'CERTAIN',
        explanation: 'Resultado obtido por cálculo ou fonte determinística verificada.'
      }
    }

    const baseScore = Number.isFinite(selfReflectionScore) ? selfReflectionScore : 0.85;
    let score = Math.max(0, Math.min(1, baseScore));

    // Evidência de ferramenta só melhora a pontuação quando houve sucesso.
    if (toolUsed === true) {
      score += 0.1;
    }

    if (claimGuardResult && claimGuardResult.safe === false) {
      score -= 0.4;
    }

    if (provider === 'ollama') {
      score -= 0.05;
    }

    score -= contradictionPenalty
    score = Math.max(0.1, Math.min(1, score));
    let level = 'HIGH';
    if (score < 0.5) level = 'LOW';
    else if (score < 0.75) level = 'MEDIUM';

    return {
      score: Number(score.toFixed(2)),
      level,
      explanation: hasContradiction
        ? 'Confianca ' + level + ' (score: ' + score.toFixed(2) + '); resposta contém ' + (conflicts.length || 1) + ' conflito(s) com evidências conhecidas.'
        : 'Confianca ' + level + ' (score: ' + score.toFixed(2) + ') com base em reflexao e validacao de ferramentas.'
    };
  }
}
