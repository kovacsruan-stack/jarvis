/**
 * Registry of approved FREE-ONLY models for JARVIS Main.
 *
 * Enforces FREE_ONLY_MODE at runtime:
 *   - Prohibits paid models (e.g., claude-opus, gpt-4o, etc.).
 *   - Prohibits OpenRouter models that do not end in `:free`.
 *   - Rejects unapproved models before any HTTP request is dispatched.
 */

export const FREE_ONLY_MODE = true;

export const APPROVED_FREE_MODELS = {
  gemini: [
    'gemini-2.0-flash',
    'gemini-1.5-flash',
  ],
  groq: [
    'llama-3.3-70b-versatile',
    'llama-3.1-8b-instant',
  ],
  openrouter: [
    'google/gemini-2.0-flash-exp:free',
    'meta-llama/llama-3.3-70b-instruct:free',
    'meta-llama/llama-3.2-3b-instruct:free',
    'deepseek/deepseek-r1:free',
    'mistralai/mistral-7b-instruct:free',
    'qwen/qwen-2.5-coder-32b-instruct:free',
  ],
  ollama: [
    'qwen3:1.7b',
    'qwen2.5:7b',
    'qwen2.5-coder:3b',
    'llama3.2:3b',
  ],
};

export const FREE_MODELS = APPROVED_FREE_MODELS;

export const DEFAULT_FREE_MODELS = {
  gemini: 'gemini-2.0-flash',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'google/gemini-2.0-flash-exp:free',
  ollama: 'qwen3:1.7b',
};

/**
 * Validates whether a model is strictly approved for free-only operation.
 * @param {string} provider Provider name (gemini, groq, openrouter, ollama)
 * @param {string} model Model ID
 * @returns {boolean}
 */
export function isModelAuthorized(provider, model) {
  const p = String(provider ?? '').trim().toLowerCase();
  const m = String(model ?? '').trim();

  if (!p || !m) return false;

  // Local Ollama is always free (runs entirely offline on local hardware)
  if (p === 'ollama') {
    return true;
  }

  // OpenRouter models MUST end with :free
  if (p === 'openrouter') {
    if (!m.endsWith(':free')) return false;
    return APPROVED_FREE_MODELS.openrouter.includes(m);
  }

  const allowed = APPROVED_FREE_MODELS[p];
  if (!allowed) return false;

  return allowed.includes(m);
}

/**
 * Hard runtime assertion. Throws immediately if a model is paid or unauthorized.
 * @param {string} provider Provider name
 * @param {string} model Model ID
 */
export function assertFreeOnly(provider, model) {
  if (!isModelAuthorized(provider, model)) {
    throw new Error(
      `[FREE_ONLY_POLICY_VIOLATION] Model "${model}" on provider "${provider}" is NOT in the free-only allowlist. Request blocked.`
    );
  }
}
