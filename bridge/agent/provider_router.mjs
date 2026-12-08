// Roteador de provedores gratuitos com fallback, circuit breaker e timeout inteligente por modelo.

import { CircuitBreaker } from './circuit_breaker.mjs';
import { usageTracker } from './usage_tracker.mjs';
import { assertFreeOnly } from './model_registry.mjs';

const MODEL_SPECIFIC_TIMEOUTS = Object.freeze({
  'qwen2.5-coder:3b': 60_000,
  'qwen3:1.7b': 35_000,
  'openrouter/free': 20_000,
  'gemini-3.1-flash-lite': 20_000,
  'qwen/qwen3.8-27b': 20_000,
  'gpt-6-luna': 30_000,
});

const EXTERNAL_FREE_PROVIDERS = new Set(['gemini', 'groq', 'openrouter']);

const PROVIDER_DEFAULT_TIMEOUTS = Object.freeze({
  ollama: 35_000,
  openrouter: 20_000,
  gemini: 15_000,
  groq: 15_000,
  openai: 30_000,
});

export class ProviderRouter {
  constructor(options = {}) {
    this.circuitBreaker = options.circuitBreaker || new CircuitBreaker();
    this.usageTracker = options.usageTracker || usageTracker;
    this.providers = new Map();
    this.fallbackOrder = options.fallbackOrder || ['ollama'];
    this.customTimeouts = options.timeouts || {};
    this.explicitFirstChunkTimeoutMs = options.firstChunkTimeoutMs;
    this.firstChunkTimeoutMs = Number.isInteger(options.firstChunkTimeoutMs) && options.firstChunkTimeoutMs >= 25
      ? options.firstChunkTimeoutMs
      : 12000;

    for (const provider of options.providers || []) {
      this.registerProvider(provider);
    }
  }

  registerProvider(provider) {
    if (!provider || typeof provider.name !== 'string' || !provider.name.trim()) {
      throw new TypeError('Provider must have a non-empty name.');
    }
    if (typeof provider.chatStream !== 'function') {
      throw new TypeError('Provider must implement chatStream().');
    }
    this.providers.set(provider.name, provider);
  }

  getProvider(name) {
    return this.providers.get(name);
  }

  getTimeoutFor(providerName, modelName) {
    if (Number.isInteger(this.explicitFirstChunkTimeoutMs) && this.explicitFirstChunkTimeoutMs >= 25) {
      return this.explicitFirstChunkTimeoutMs;
    }
    if (modelName && this.customTimeouts[modelName]) {
      return this.customTimeouts[modelName];
    }
    if (providerName && this.customTimeouts[providerName]) {
      return this.customTimeouts[providerName];
    }
    if (modelName && MODEL_SPECIFIC_TIMEOUTS[modelName]) {
      return MODEL_SPECIFIC_TIMEOUTS[modelName];
    }
    const provider = this.providers.get(providerName);
    if (provider && Number.isInteger(provider.firstChunkTimeoutMs) && provider.firstChunkTimeoutMs >= 25) {
      return provider.firstChunkTimeoutMs;
    }
    if (providerName && PROVIDER_DEFAULT_TIMEOUTS[providerName]) {
      return PROVIDER_DEFAULT_TIMEOUTS[providerName];
    }
    return 15_000;
  }

  async getStatus() {
    const status = {};
    for (const [name, provider] of this.providers.entries()) {
      const circuit = this.circuitBreaker.getState(name);
      let isAvail = false;
      try {
        isAvail = typeof provider.isAvailable === 'function'
          ? await provider.isAvailable()
          : false;
      } catch {
        isAvail = false;
      }

      let modelAllowed = false;
      try {
        if (typeof provider.assertModelAllowed === 'function') provider.assertModelAllowed(provider.defaultModel);
        else assertFreeOnly(name, provider.defaultModel);
        modelAllowed = true;
      } catch {
        modelAllowed = false;
      }

      let configured = Boolean(isAvail);
      try {
        if (typeof provider.isConfigured === 'function') configured = Boolean(await provider.isConfigured());
      } catch {
        configured = false;
      }

      status[name] = {
        name,
        configured,
        modelAllowed,
        available: Boolean(isAvail && modelAllowed),
        defaultModel: provider.defaultModel,
        circuitState: circuit.state,
        failures: circuit.failures,
        isThrottled: circuit.state === 'OPEN',
      };
    }

    return {
      providers: status,
      fallbackOrder: this.fallbackOrder,
      usage: this.usageTracker.getSummary(),
    };
  }

  getStatusSync() {
    const status = {};
    for (const [name, provider] of this.providers.entries()) {
      const circuit = this.circuitBreaker.getState(name);
      let modelAllowed = false;
      try {
        if (typeof provider.assertModelAllowed === 'function') provider.assertModelAllowed(provider.defaultModel);
        else assertFreeOnly(name, provider.defaultModel);
        modelAllowed = true;
      } catch {
        modelAllowed = false;
      }

      let configured = true;
      try {
        if (typeof provider.isConfigured === 'function') configured = Boolean(provider.isConfigured());
      } catch {
        configured = false;
      }

      status[name] = {
        name,
        configured,
        modelAllowed,
        available: circuit.state !== 'OPEN' && modelAllowed,
        defaultModel: provider.defaultModel,
        circuitState: circuit.state,
        failures: circuit.failures,
        isThrottled: circuit.state === 'OPEN',
      };
    }

    return {
      providers: status,
      fallbackOrder: this.fallbackOrder,
      usage: this.usageTracker.getSummary(),
    };
  }

  async *chatStream(params = {}) {
    const { preferredProvider, model, signal } = params;
    const excludedProviders = new Set(
      Array.isArray(params.excludeProviders)
        ? params.excludeProviders.filter((name) => typeof name === 'string')
        : [],
    );
    const allowExternalProviders = params.allowExternalProviders === true;
    const candidatePool = allowExternalProviders
      ? [...new Set([...this.fallbackOrder, ...EXTERNAL_FREE_PROVIDERS])]
      : this.fallbackOrder;
    let candidateOrder = candidatePool.filter((name) =>
      !excludedProviders.has(name)
      && (name === 'ollama' || (allowExternalProviders && EXTERNAL_FREE_PROVIDERS.has(name))),
    );

    if (preferredProvider && !excludedProviders.has(preferredProvider) && candidateOrder.includes(preferredProvider)) {
      candidateOrder = [
        preferredProvider,
        ...candidateOrder.filter((providerName) => providerName !== preferredProvider),
      ];
    }

    let lastError = null;

    if (candidateOrder.length === 0) {
      throw new Error('[ProviderRouter] Nenhum provedor permitido após aplicar as exclusões de segurança.');
    }

    for (const providerName of candidateOrder) {
      if (signal?.aborted) {
        throw new Error('Operação cancelada pelo usuário.');
      }

      const provider = this.providers.get(providerName);
      if (!provider) continue;

      let available = false;
      try {
        available = typeof provider.isAvailable === 'function'
          ? await provider.isAvailable()
          : false;
      } catch (error) {
        lastError = error;
        console.warn('[ProviderRouter] Não foi possível verificar ' + providerName + ': ' + error.message);
        continue;
      }

      if (!available) continue;

      if (!this.circuitBreaker.canAttempt(providerName)) {
        console.warn('[ProviderRouter] Circuito aberto para ' + providerName + '. Pulando para o próximo provedor.');
        continue;
      }

      const targetModel = providerName === preferredProvider && model
        ? model
        : provider.defaultModel;

      try {
        if (typeof provider.assertModelAllowed === 'function') {
          provider.assertModelAllowed(targetModel);
        } else {
          assertFreeOnly(providerName, targetModel);
        }
      } catch (policyError) {
        console.error('[ProviderRouter] Modelo bloqueado pela política gratuita: ' + providerName + '/' + targetModel);
        lastError = policyError;
        continue;
      }

      const startedAt = Date.now();
      const providerAbort = new AbortController();
      const forwardCallerAbort = () => {
        providerAbort.abort(signal?.reason ?? new Error('Operação cancelada pelo usuário.'));
      };

      if (signal?.aborted) {
        throw new Error('Operação cancelada pelo usuário.');
      }
      signal?.addEventListener('abort', forwardCallerAbort, { once: true });

      const firstChunkTimeoutMs = this.getTimeoutFor(providerName, targetModel);
      let firstChunkTimer = setTimeout(() => {
        const timeoutError = new Error(
          'Provedor ' + providerName + ' não enviou o primeiro token em ' + firstChunkTimeoutMs + ' ms.',
        );
        timeoutError.code = 'PROVIDER_FIRST_CHUNK_TIMEOUT';
        providerAbort.abort(timeoutError);
      }, firstChunkTimeoutMs);

      let hasYielded = false;
      let firstTokenDurationMs = 0;
      let estimatedTokens = 0;

      try {
        const stream = provider.chatStream({
          messages: params.messages,
          tools: params.tools,
          systemPrompt: params.systemPrompt,
          model: targetModel,
          signal: providerAbort.signal,
          contextSize: params.contextSize,
          keepAlive: params.keepAlive,
          numGpu: params.numGpu,
          numThread: params.numThread,
        });

        for await (const chunk of stream) {
          if (signal?.aborted) {
            throw new Error('Operação cancelada pelo usuário.');
          }

          if (!hasYielded) {
            hasYielded = true;
            firstTokenDurationMs = Date.now() - startedAt;
            clearTimeout(firstChunkTimer);
            firstChunkTimer = null;
            this.circuitBreaker.recordSuccess(providerName);
            console.info(
              `[ProviderRouter] Resposta iniciada via ${providerName}/${targetModel} (ttfb: ${firstTokenDurationMs}ms)`,
            );
          }

          if (chunk.type === 'text_delta') {
            estimatedTokens += Math.ceil((chunk.content?.length || 0) / 4);
          }

          yield {
            ...chunk,
            provider: providerName,
            model: targetModel,
            ttfbMs: firstTokenDurationMs,
          };
        }

        if (!hasYielded) {
          throw new Error('O provedor encerrou o stream sem emitir uma resposta.');
        }

        const totalDurationMs = Date.now() - startedAt;
        console.info(
          `[ProviderRouter] [metrics] Concluído: provider=${providerName} model=${targetModel} ttfb=${firstTokenDurationMs}ms total=${totalDurationMs}ms tokens=${estimatedTokens}`,
        );

        this.usageTracker.recordSuccess({
          provider: providerName,
          model: targetModel,
          tokens: estimatedTokens,
          durationMs: totalDurationMs,
        });

        return;
      } catch (error) {
        if (signal?.aborted) {
          throw new Error('Operação cancelada pelo usuário.');
        }

        const durationMs = Date.now() - startedAt;
        this.circuitBreaker.recordFailure(providerName, error);
        this.usageTracker.recordFailure({
          provider: providerName,
          model: targetModel,
          error: error.message,
          isRateLimit: error.status === 429,
          durationMs,
        });

        lastError = error;
        console.warn(
          '[ProviderRouter] Falha no provedor ' + providerName + ': ' + error.message
          + '. Tentando próximo provedor de fallback...',
        );

        // Depois do primeiro chunk, já existe texto visível no cliente; não misture
        // duas respostas na mesma fala. O fallback ocorre apenas antes do primeiro chunk.
        if (hasYielded) {
          throw new Error(
            '[ProviderRouter] O provedor ' + providerName
            + ' falhou após iniciar a resposta: ' + error.message,
          );
        }
      } finally {
        if (firstChunkTimer !== null) clearTimeout(firstChunkTimer);
        signal?.removeEventListener('abort', forwardCallerAbort);
      }
    }

    const reason = lastError
      ? lastError.message
      : 'Nenhum provedor gratuito disponível no momento.';
    throw new Error('[ProviderRouter] Todos os provedores gratuitos falharam. Último erro: ' + reason);
  }
}