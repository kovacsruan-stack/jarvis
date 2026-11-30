/**
 * Abstract Base Class for LLM Providers in JARVIS Main.
 */

import { assertFreeOnly } from '../model_registry.mjs';

export class LLMProvider {
  /**
   * @param {string} name Provider identifier (gemini, groq, openrouter, ollama)
   * @param {string} defaultModel Default approved free model
   */
  constructor(nameOrOptions, defaultModel) {
    if (typeof nameOrOptions === 'object' && nameOrOptions !== null) {
      this.name = nameOrOptions.name;
      this.defaultModel = nameOrOptions.defaultModel;
      this.supportedModels = nameOrOptions.supportedModels;
    } else {
      this.name = nameOrOptions;
      this.defaultModel = defaultModel;
    }
  }

  /**
   * Checks whether the provider is configured and reachable.
   * @returns {boolean}
   */
  isAvailable() {
    return false;
  }

  /**
   * Streams a chat turn from the provider.
   *
   * @param {object} params
   * @param {Array<{role: string, content: string|Array}>} params.messages
   * @param {string} [params.systemPrompt]
   * @param {Array<object>} [params.tools] Standard tool definitions
   * @param {string} [params.model]
   * @param {AbortSignal} [params.signal]
   * @param {(delta: string) => void} [params.onDelta] Streamed text chunk callback
   * @param {(toolCall: {id: string, name: string, args: object}) => void} [params.onToolCall]
   * @returns {Promise<{text: string, toolCalls: Array<{id: string, name: string, args: object}>, finishReason: string, usage: object}>}
   */
  async chatStream(params) {
    const model = params.model || this.defaultModel;
    assertFreeOnly(this.name, model);
    throw new Error('chatStream must be implemented by subclass.');
  }
}
