/**
 * Strict runtime registry for JARVIS zero-cost inference.
 * Unknown or paid remote model IDs are rejected before HTTP dispatch.
 */
export const FREE_ONLY_MODE = true;

export const APPROVED_FREE_MODELS = Object.freeze({
  gemini: Object.freeze(['gemini-3.8-flash']),
  // No currently verified free production model is active for this account.
  groq: Object.freeze([]),
  openrouter: Object.freeze(['openrouter/free']),
  ollama: Object.freeze(['qwen3:1.7b', 'qwen2.5-coder:3b', 'gemma4:e2b']),
});

export const FREE_MODELS = APPROVED_FREE_MODELS;

export const DEFAULT_FREE_MODELS = Object.freeze({
  gemini: 'gemini-3.8-flash',
  groq: 'llama-3.3-70b-versatile',
  openrouter: 'openrouter/free',
  ollama: 'qwen3:1.7b',
});

export function isModelAuthorized(provider, model) {
  const providerName = String(provider ?? '').trim().toLowerCase();
  const modelName = String(model ?? '').trim();
  if (!providerName || !modelName) return false;

  const allowedModels = APPROVED_FREE_MODELS[providerName];
  return Array.isArray(allowedModels) && allowedModels.includes(modelName);
}

export function assertFreeOnly(provider, model) {
  if (!isModelAuthorized(provider, model)) {
    throw new Error(
      '[FREE_ONLY_POLICY_VIOLATION] Model "' + model + '" on provider "' + provider +
      '" is not in the verified free-only allowlist.',
    );
  }
}