/**
 * Circuit Breaker for LLM Providers.
 *
 * Automatically detects rate limits (HTTP 429), timeouts, connection errors
 * and tool-schema mismatches, tripping the circuit intelligently to prevent cascading delays
 * while avoiding lockouts for regular conversations.
 */

export const ERROR_CATEGORIES = Object.freeze({
  RATE_LIMIT: 'RATE_LIMIT',
  TIMEOUT: 'TIMEOUT',
  CONNECTION: 'CONNECTION',
  TOOL_SCHEMA_ERROR: 'TOOL_SCHEMA_ERROR',
  GENERIC: 'GENERIC',
});

export class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 2;
    this.cooldownMs = options.defaultCooldownMs ?? options.cooldownMs ?? 30_000;
    this.rateLimitCooldownMs = options.rateLimitCooldownMs ?? 60_000;
    this.timeoutCooldownMs = options.timeoutCooldownMs ?? (options.defaultCooldownMs ?? 25_000);
    this.connectionCooldownMs = options.connectionCooldownMs ?? (options.defaultCooldownMs ?? 20_000);
    this.states = new Map();
  }

  classifyError(error) {
    if (!error) return ERROR_CATEGORIES.GENERIC;
    const msg = (error instanceof Error ? error.message : String(error)).toLowerCase();
    const status = error.status || error.code || 0;

    if (
      status === 429 ||
      msg.includes('429') ||
      msg.includes('rate limit') ||
      msg.includes('quota') ||
      msg.includes('resource has been exhausted')
    ) {
      return ERROR_CATEGORIES.RATE_LIMIT;
    }

    if (
      msg.includes('timeout') ||
      msg.includes('não enviou o primeiro token') ||
      msg.includes('timed out') ||
      msg.includes('aborterror')
    ) {
      return ERROR_CATEGORIES.TIMEOUT;
    }

    if (
      error.isConnectionError ||
      msg.includes('econnrefused') ||
      msg.includes('failed to fetch') ||
      msg.includes('não foi possível conectar') ||
      msg.includes('enotfound')
    ) {
      return ERROR_CATEGORIES.CONNECTION;
    }

    if (
      msg.includes('thought_signature') ||
      msg.includes('value looks like object') ||
      msg.includes('function call') ||
      msg.includes('tool') ||
      msg.includes('invalid_argument')
    ) {
      return ERROR_CATEGORIES.TOOL_SCHEMA_ERROR;
    }

    return ERROR_CATEGORIES.GENERIC;
  }

  _getState(provider) {
    if (!this.states.has(provider)) {
      this.states.set(provider, {
        state: 'CLOSED',
        failures: 0,
        openUntil: 0,
        lastError: '',
        lastCategory: null,
      });
    }
    return this.states.get(provider);
  }

  canRequest(provider) {
    const s = this._getState(provider);
    const now = Date.now();

    if (s.state === 'CLOSED') {
      return true;
    }

    if (s.state === 'OPEN') {
      if (now >= s.openUntil) {
        s.state = 'HALF_OPEN';
        return true;
      }
      return false;
    }

    if (s.state === 'HALF_OPEN') {
      return true;
    }

    return false;
  }

  canAttempt(provider) {
    return this.canRequest(provider);
  }

  getState(provider) {
    return this.getStatus(provider);
  }

  recordSuccess(provider) {
    const s = this._getState(provider);
    s.state = 'CLOSED';
    s.failures = 0;
    s.openUntil = 0;
    s.lastError = '';
    s.lastCategory = null;
  }

  recordFailure(provider, error) {
    const s = this._getState(provider);
    const category = this.classifyError(error);
    s.lastError = error instanceof Error ? error.message : String(error ?? 'unknown error');
    s.lastCategory = category;

    // Erros de formatação/schema de ferramenta são específicos da chamada com tools e NÃO
    // devem abrir o circuito para perguntas normais de conversação
    if (category === ERROR_CATEGORIES.TOOL_SCHEMA_ERROR) {
      return;
    }

    s.failures += 1;

    let cooldown = this.cooldownMs;
    if (category === ERROR_CATEGORIES.RATE_LIMIT) {
      cooldown = this.rateLimitCooldownMs;
    } else if (category === ERROR_CATEGORIES.TIMEOUT) {
      cooldown = this.timeoutCooldownMs;
    } else if (category === ERROR_CATEGORIES.CONNECTION) {
      cooldown = this.connectionCooldownMs;
    }

    // Se falhar em HALF_OPEN, reabre imediatamente
    if (s.state === 'HALF_OPEN' || category === ERROR_CATEGORIES.RATE_LIMIT || s.failures >= this.failureThreshold) {
      s.state = 'OPEN';
      s.openUntil = Date.now() + cooldown;
    }
  }

  getStatus(provider) {
    const s = this._getState(provider);
    const now = Date.now();
    const remainingMs = Math.max(0, s.openUntil - now);
    return {
      provider,
      state: s.state,
      failures: s.failures,
      category: s.lastCategory,
      cooldownRemainingMs: remainingMs,
      lastError: s.lastError,
    };
  }

  reset(provider) {
    if (provider) {
      this.states.delete(provider);
    } else {
      this.states.clear();
    }
  }
}
