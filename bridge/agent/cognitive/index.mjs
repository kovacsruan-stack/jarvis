/**
 * JARVIS 3.0 — Cognitive Layer Index & Unified Manager
 */

import { ContextAwarenessEngine } from './context_awareness.mjs';
import { AdaptiveReasoningEngine } from './adaptive_reasoning.mjs';
import { FactVerifierEngine } from './fact_verifier.mjs';
import { ConversationSummarizer } from './conversation_summarizer.mjs';
import { ProactiveAssistantEngine } from './proactive_assistant.mjs';
import { MultiAgentCollaborator } from './multi_agent_collaborator.mjs';

export {
  ContextAwarenessEngine,
  AdaptiveReasoningEngine,
  FactVerifierEngine,
  ConversationSummarizer,
  ProactiveAssistantEngine,
  MultiAgentCollaborator
};

export class CognitiveLayer {
  constructor(options = {}) {
    this.contextAwareness = new ContextAwarenessEngine(options.contextAwareness);
    this.adaptiveReasoning = new AdaptiveReasoningEngine(options.adaptiveReasoning);
    this.factVerifier = new FactVerifierEngine(options.factVerifier);
    this.summarizer = new ConversationSummarizer(options.summarizer);
    this.proactive = new ProactiveAssistantEngine(options.proactive);
    this.multiAgent = new MultiAgentCollaborator(options.coordinator, options.multiAgent);
  }

  /**
   * Pipeline de pre-analise cognitiva antes da chamada do modelo / ferramentas
   * @param {string} prompt 
   * @param {Array<object>} history 
   * @param {object} hardwareStatus 
   * @returns {object} Analise cognitiva completa
   */
  preProcess(prompt, history = [], hardwareStatus = {}) {
    const context = this.contextAwareness.analyze(prompt, history);
    const strategy = this.adaptiveReasoning.selectStrategy(prompt, context, hardwareStatus);
    const dag = strategy.strategy === 'dag_multi_agent' || strategy.strategy === 'sequential_react'
      ? this.adaptiveReasoning.decomposeTask(prompt, context)
      : null;

    const compression = this.summarizer.compress(history);
    const specialistRoster = this.multiAgent.resolveRoster(prompt, context);

    return {
      context,
      strategy,
      dag,
      compression,
      specialistRoster
    };
  }

  /**
   * Pipeline de pos-analise cognitiva (validacao, auto-reflexao, confianca e sugestoes)
   * @param {string} prompt 
   * @param {string} response 
   * @param {object} metadata 
   * @returns {object} Metricas cognitivas finais
   */
  postProcess(prompt, response, metadata = {}) {
    const reflection = this.adaptiveReasoning.selfReflect(prompt, response);
    const contradiction = this.factVerifier.detectContradictions(response, metadata.knownMemories || []);
    const confidence = this.adaptiveReasoning.computeConfidence({
      provider: metadata.provider,
      toolUsed: metadata.toolUsed,
      selfReflectionScore: reflection.score,
      claimGuardResult: metadata.claimGuardResult,
      contradictionResult: contradiction,
      deterministic: metadata.deterministic
    });

    const suggestions = this.proactive.evaluate({
      intent: metadata.intent,
      lastAction: metadata.lastAction,
      hardwarePressure: metadata.hardwarePressure,
      entities: metadata.entities,
      error: metadata.error
    });

    return {
      reflection,
      confidence,
      contradiction,
      suggestions
    };
  }
}
