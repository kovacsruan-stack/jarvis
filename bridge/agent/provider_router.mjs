// Roteador de provedores gratuitos com fallback, circuit breaker e timeout de primeiro token.

import { CircuitBreaker } from './circuit_breaker.mjs';
import { usageTracker } from './usage_tracker.mjs';
import { assertFreeOnly } from './model_registry.mjs';

export class ProviderRouter {
  constructor(options = {}) {
    this.circuitBreaker = options.circuitBreaker || new CircuitBreaker();
    this.usageTracker = options.usageTracker || usageTracker;
    this.providers = new Map();
    this.fallbackOrder = options.fallbackOrder || ['gemini', 'openrouter', 'ollama'];
    this.firstChunkTimeoutMs = Number.isInteger(options.firstChunkTimeoutMs)
      && options.firstChunkTimeoutMs >= 25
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

  getStatus() {
    const status = {};
    for (const [name, provider] of this.providers.entries()) {
      const circuit = this.circuitBreaker.getState(name);
      status[name] = {
        name,
        available: typeof provider.isAvailable === 'function' ? provider.isAvailable() : false,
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
    let candidateOrder = [...this.fallbackOrder];

    if (preferredProvider && candidateOrder.includes(preferredProvider)) {
      candidateOrder = [
        preferredProvider,
        ...candidateOrder.filter((providerName) => providerName !== preferredProvider),
      ];
    }

    let lastError = null;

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
        assertFreeOnly(providerName, targetModel);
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

      const firstChunkTimeoutMs = Number.isInteger(provider.firstChunkTimeoutMs) && provider.firstChunkTimeoutMs >= 25
        ? provider.firstChunkTimeoutMs
        : this.firstChunkTimeoutMs;
      let firstChunkTimer = setTimeout(() => {
        const timeoutError = new Error(
          'Provedor ' + providerName + ' não enviou o primeiro token em ' + firstChunkTimeoutMs + ' ms.',
        );
        timeoutError.code = 'PROVIDER_FIRST_CHUNK_TIMEOUT';
        providerAbort.abort(timeoutError);
      }, firstChunkTimeoutMs);

      let hasYielded = false;
      let estimatedTokens = 0;

      try {
        const stream = provider.chatStream({
          messages: params.messages,
          tools: params.tools,
          systemPrompt: params.systemPrompt,
          model: targetModel,
          signal: providerAbort.signal,
        });

        for await (const chunk of stream) {
          if (signal?.aborted) {
            throw new Error('Operação cancelada pelo usuário.');
          }

          if (!hasYielded) {
            hasYielded = true;
            clearTimeout(firstChunkTimer);
            firstChunkTimer = null;
            this.circuitBreaker.recordSuccess(providerName);
            console.info('[ProviderRouter] Resposta iniciada via ' + providerName + '/' + targetModel);
          }

          if (chunk.type === 'text_delta') {
            estimatedTokens += Math.ceil((chunk.content?.length || 0) / 4);
          }

          yield {
            ...chunk,
            provider: providerName,
            model: targetModel,
          };
        }

        if (!hasYielded) {
          throw new Error('O provedor encerrou o stream sem emitir uma resposta.');
        }

        this.usageTracker.recordSuccess({
          provider: providerName,
          model: targetModel,
          tokens: estimatedTokens,
          durationMs: Date.now() - startedAt,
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