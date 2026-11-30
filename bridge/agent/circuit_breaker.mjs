/**
 * Circuit Breaker for LLM Providers.
 *
 * Automatically detects rate limits (HTTP 429), timeouts and connection errors,
 * tripping the circuit to prevent cascading delays and enabling seamless fallback.
 */

export class CircuitBreaker {
  constructor(options = {}) {
    this.failureThreshold = options.failureThreshold ?? 2;
    this.cooldownMs = options.cooldownMs ?? 30_000; // 30 seconds
    this.rateLimitCooldownMs = options.rateLimitCooldownMs ?? 60_000; // 60 seconds for 429s
    this.states = new Map(); // provider -> { state: 'CLOSED'|'OPEN'|'HALF_OPEN', failures: 0, openUntil: 0, lastError: '' }
  }

  _getState(provider) {
    if (!this.states.has(provider)) {
      this.states.set(provider, {
        state: 'CLOSED',
        failures: 0,
        openUntil: 0,
        lastError: '',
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
  }

  recordFailure(provider, error) {
    const s = this._getState(provider);
    s.failures += 1;
    s.lastError = error instanceof Error ? error.message : String(error ?? 'unknown error');

    const is429 =
      error?.status === 429 ||
      s.lastError.includes('429') ||
      s.lastError.toLowerCase().includes('rate limit') ||
      s.lastError.toLowerCase().includes('quota');

    const cooldown = is429 ? this.rateLimitCooldownMs : this.cooldownMs;

    if (is429 || s.failures >= this.failureThreshold) {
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
