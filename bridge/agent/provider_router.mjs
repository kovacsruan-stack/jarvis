// bridge/agent/provider_router.mjs
// Roteador inteligente multiprovedor com fallback automático, circuit breaker e custo $0.00 garantido

import { CircuitBreaker } from './circuit_breaker.mjs';
import { usageTracker } from './usage_tracker.mjs';
import { assertFreeOnly, FREE_MODELS } from './model_registry.mjs';

export class ProviderRouter {
  /**
   * @param {Object} [options]
   * @param {CircuitBreaker} [options.circuitBreaker]
   * @param {Array<import('./providers/llm_provider.mjs').LLMProvider>} [options.providers]
   * @param {string[]} [options.fallbackOrder]
   */
  constructor(options = {}) {
    this.circuitBreaker = options.circuitBreaker || new CircuitBreaker();
    this.usageTracker = options.usageTracker || usageTracker;
    this.providers = new Map();

    // Ordem padrão de prioridade de provedores gratuitos
    this.fallbackOrder = options.fallbackOrder || ['gemini', 'groq', 'openrouter', 'ollama'];

    if (options.providers) {
      for (const p of options.providers) {
        this.registerProvider(p);
      }
    }
  }

  /**
   * Registra um provedor
   * @param {import('./providers/llm_provider.mjs').LLMProvider} provider
   */
  registerProvider(provider) {
    this.providers.set(provider.name, provider);
  }

  /**
   * Obtém provedor por nome
   * @param {string} name
   */
  getProvider(name) {
    return this.providers.get(name);
  }

  /**
   * Obtém status detalhado de todos os provedores e circuitos
   */
  getStatus() {
    const status = {};
    for (const [name, provider] of this.providers.entries()) {
      const circuit = this.circuitBreaker.getState(name);
      status[name] = {
        name,
        available: provider.isAvailable(),
        defaultModel: provider.defaultModel,
        circuitState: circuit.state,
        failures: circuit.failures,
        isThrottled: circuit.state === 'OPEN'
      };
    }
    return {
      providers: status,
      fallbackOrder: this.fallbackOrder,
      usage: this.usageTracker.getSummary()
    };
  }

  /**
   * Executa streaming com fallback automático entre provedores gratuitos
   * @param {Object} params
   * @param {Array} params.messages
   * @param {Array} [params.tools]
   * @param {string} [params.systemPrompt]
   * @param {string} [params.preferredProvider]
   * @param {string} [params.model]
   * @param {AbortSignal} [params.signal]
   * @returns {AsyncGenerator<Object>}
   */
  async *chatStream(params) {
    const { preferredProvider, model, signal } = params;

    // Constrói ordem de tentativa
    let candidateOrder = [...this.fallbackOrder];
    if (preferredProvider && candidateOrder.includes(preferredProvider)) {
      candidateOrder = [preferredProvider, ...candidateOrder.filter(p => p !== preferredProvider)];
    }

    let lastError = null;
    let successfulProvider = null;

    for (const providerName of candidateOrder) {
      if (signal?.aborted) {
        throw new Error('Operação cancelada pelo usuário.');
      }

      const provider = this.providers.get(providerName);
      if (!provider) continue;

      // Se for Ollama, pode ser assíncrono checar disponibilidade
      const isAvail = typeof provider.isAvailable === 'function' ? await provider.isAvailable() : false;
      if (!isAvail) {
        continue;
      }

      // Verifica se o circuito permite tentar este provedor
      if (!this.circuitBreaker.canAttempt(providerName)) {
        console.warn(`[ProviderRouter] Provedor ${providerName} está com circuito ABERTO (cooldown). Pulando para próximo fallback...`);
        continue;
      }

      // Validação Free-Only para o modelo
      const targetModel = (providerName === preferredProvider && model) ? model : provider.defaultModel;
      try {
        assertFreeOnly(providerName, targetModel);
      } catch (policyErr) {
        console.error(`[ProviderRouter] Violação de política Free-Only para ${providerName}/${targetModel}: ${policyErr.message}`);
        continue;
      }

      const startTime = Date.now();
      let tokenEst = 0;

      try {
        let hasYielded = false;
        const stream = provider.chatStream({
          messages: params.messages,
          tools: params.tools,
          systemPrompt: params.systemPrompt,
          model: targetModel,
          signal
        });

        for await (const chunk of stream) {
          if (!hasYielded) {
            hasYielded = true;
            successfulProvider = providerName;
            // Primeira resposta recebida com sucesso
            this.circuitBreaker.recordSuccess(providerName);
          }

          if (chunk.type === 'text_delta') {
            tokenEst += Math.ceil((chunk.content?.length || 0) / 4);
          }

          yield {
            ...chunk,
            provider: providerName,
            model: targetModel
          };
        }

        const durationMs = Date.now() - startTime;
        this.usageTracker.recordSuccess({
          provider: providerName,
          model: targetModel,
          tokens: tokenEst,
          durationMs
        });

        // Sucesso completo nesta requisição
        return;
      } catch (err) {
        lastError = err;
        const durationMs = Date.now() - startTime;
        this.circuitBreaker.recordFailure(providerName, err);

        this.usageTracker.recordFailure({
          provider: providerName,
          model: targetModel,
          error: err.message,
          isRateLimit: err.status === 429,
          durationMs
        });

        console.warn(`[ProviderRouter] Falha no provedor ${providerName}: ${err.message}. Tentando próximo provedor de fallback...`);
      }
    }

    // Se nenhum provedor respondeu
    const errSummary = lastError ? lastError.message : 'Nenhum provedor gratuito disponível no momento.';
    throw new Error(`[ProviderRouter] Todos os provedores falharam. Último erro: ${errSummary}`);
  }
}
