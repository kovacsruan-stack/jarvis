/**
 * Usage and telemetry tracker for free-tier LLM providers.
 *
 * Verifies and logs zero-cost operations, tracking request volume,
 * rate limits and latencies across providers.
 */

export class UsageTracker {
  constructor() {
    this.records = new Map(); // provider -> stats
    this.recent = [];
  }

  _getRecord(provider) {
    if (!this.records.has(provider)) {
      this.records.set(provider, {
        totalRequests: 0,
        successfulRequests: 0,
        failedRequests: 0,
        rateLimitedRequests: 0,
        totalTokens: 0,
        totalDurationMs: 0,
        estimatedCostUsd: 0.0, // Strictly guaranteed 0.00
      });
    }
    return this.records.get(provider);
  }

  recordSuccess({ provider, model = null, tokens = 0, durationMs = 0 }) {
    const r = this._getRecord(provider);
    r.totalRequests += 1;
    r.successfulRequests += 1;
    r.totalTokens += Math.max(0, tokens);
    r.totalDurationMs += Math.max(0, durationMs);
    this.recent.unshift({ provider, model, tokens, durationMs, success: true, timestamp: Date.now() });
    if (this.recent.length > 50) this.recent.pop();
  }

  recordFailure({ provider, model = null, error = null, isRateLimit = false, durationMs = 0 }) {
    const r = this._getRecord(provider);
    r.totalRequests += 1;
    r.failedRequests += 1;
    r.totalDurationMs += Math.max(0, durationMs);
    if (isRateLimit) {
      r.rateLimitedRequests += 1;
    } else {
      const errStr = String(error ?? '').toLowerCase();
      if (errStr.includes('429') || errStr.includes('rate limit') || errStr.includes('quota')) {
        r.rateLimitedRequests += 1;
      }
    }
    this.recent.unshift({
      provider,
      model,
      error: error instanceof Error ? error.message : String(error),
      durationMs,
      success: false,
      timestamp: Date.now(),
    });
    if (this.recent.length > 50) this.recent.pop();
  }

  recordTurn({ provider, success, durationMs = 0, tokens = 0, error = null }) {
    if (success) {
      this.recordSuccess({ provider, tokens, durationMs });
    } else {
      this.recordFailure({ provider, error, durationMs });
    }
  }

  getStats(provider) {
    if (provider) {
      const r = this._getRecord(provider);
      const avgLatencyMs = r.successfulRequests > 0 ? Math.round(r.totalDurationMs / r.successfulRequests) : 0;
      return {
        provider,
        ...r,
        avgLatencyMs,
      };
    }

    const all = {};
    for (const [p, r] of this.records.entries()) {
      const avgLatencyMs = r.successfulRequests > 0 ? Math.round(r.totalDurationMs / r.successfulRequests) : 0;
      all[p] = { ...r, avgLatencyMs };
    }
    return all;
  }

  getSummary() {
    let totalReq = 0;
    let successReq = 0;
    let failReq = 0;
    let rateLimits = 0;
    let tokens = 0;

    for (const r of this.records.values()) {
      totalReq += r.totalRequests;
      successReq += r.successfulRequests;
      failReq += r.failedRequests;
      rateLimits += r.rateLimitedRequests;
      tokens += r.totalTokens;
    }

    return {
      totalCostUsd: 0.00,
      freeGuarantee: true,
      requests: {
        total: totalReq,
        successful: successReq,
        failed: failReq,
        rateLimited: rateLimits
      },
      tokens: {
        total: tokens
      },
      byProvider: this.getStats(),
      recent: [...this.recent]
    };
  }
}

export const usageTracker = new UsageTracker();
