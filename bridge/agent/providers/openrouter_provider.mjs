// bridge/agent/providers/openrouter_provider.mjs
// Provedor OpenRouter estritamente gratuito (modelos :free)

import { LLMProvider } from './llm_provider.mjs';
import { assertFreeOnly, FREE_MODELS, DEFAULT_FREE_MODELS } from '../model_registry.mjs';

export class OpenRouterProvider extends LLMProvider {
  /**
   * @param {Object} options
   * @param {string} options.apiKey
   * @param {string} [options.defaultModel]
   */
  constructor({ apiKey, defaultModel = DEFAULT_FREE_MODELS.openrouter }) {
    super({
      name: 'openrouter',
      defaultModel,
      supportedModels: FREE_MODELS.openrouter
    });
    this.apiKey = apiKey;
    this.endpoint = 'https://openrouter.ai/api/v1/chat/completions';
  }

  isAvailable() {
    return Boolean(this.apiKey && this.apiKey.length > 5);
  }

  /**
   * Formata as mensagens para o padrão OpenAI / OpenRouter
   */
  _formatMessages(messages, systemPrompt) {
    const formatted = [];
    if (systemPrompt) {
      formatted.push({ role: 'system', content: systemPrompt });
    }

    for (const msg of messages) {
      if (msg.role === 'tool') {
        formatted.push({
          role: 'tool',
          tool_call_id: msg.tool_call_id,
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content)
        });
      } else if (msg.role === 'assistant') {
        const item = { role: 'assistant', content: msg.content || '' };
        if (msg.tool_calls && msg.tool_calls.length > 0) {
          item.tool_calls = msg.tool_calls;
        }
        formatted.push(item);
      } else {
        formatted.push({
          role: msg.role || 'user',
          content: msg.content
        });
      }
    }
    return formatted;
  }

  /**
   * Formata ferramentas no esquema OpenAI tool
   */
  _formatTools(tools) {
    if (!tools || tools.length === 0) return undefined;
    return tools.map(t => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.parameters || { type: 'object', properties: {} }
      }
    }));
  }

  /**
   * Executa streaming de chat
   */
  async *chatStream({ messages, tools = [], systemPrompt = '', model = null, signal = null }) {
    const selectedModel = model || this.defaultModel;

    // Proteção obrigatória Free-Only (deve terminar com :free)
    assertFreeOnly('openrouter', selectedModel);

    if (!this.apiKey) {
      throw new Error('[OpenRouterProvider] API Key não configurada.');
    }

    const payload = {
      model: selectedModel,
      messages: this._formatMessages(messages, systemPrompt),
      stream: true,
      temperature: 0.3
    };

    const formattedTools = this._formatTools(tools);
    if (formattedTools && formattedTools.length > 0) {
      payload.tools = formattedTools;
      payload.tool_choice = 'auto';
    }

    const response = await fetch(this.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${this.apiKey}`,
        'HTTP-Referer': 'https://github.com/ruan/jarvis',
        'X-Title': 'JARVIS Multimodal Assistant'
      },
      body: JSON.stringify(payload),
      signal
    });

    if (!response.ok) {
      const errText = await response.text();
      const err = new Error(`[OpenRouterProvider] Erro HTTP ${response.status}: ${errText}`);
      err.status = response.status;
      throw err;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const pendingToolCalls = new Map();

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop(); // Mantém linha incompleta no buffer

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed || trimmed.startsWith(':')) continue;

          if (trimmed === 'data: [DONE]') {
            continue;
          }

          if (trimmed.startsWith('data: ')) {
            const dataStr = trimmed.slice(6);
            try {
              const parsed = JSON.parse(dataStr);
              const choice = parsed.choices?.[0];
              if (!choice) continue;

              const delta = choice.delta;
              if (!delta) continue;

              // Emissão de texto
              if (delta.content) {
                yield {
                  type: 'text_delta',
                  content: delta.content
                };
              }

              // Acúmulo de tool calls
              if (delta.tool_calls) {
                for (const tc of delta.tool_calls) {
                  const idx = tc.index ?? 0;
                  if (!pendingToolCalls.has(idx)) {
                    pendingToolCalls.set(idx, {
                      id: tc.id || `call_${Date.now()}_${idx}`,
                      name: tc.function?.name || '',
                      argumentsStr: tc.function?.arguments || ''
                    });
                  } else {
                    const existing = pendingToolCalls.get(idx);
                    if (tc.id) existing.id = tc.id;
                    if (tc.function?.name) existing.name += tc.function.name;
                    if (tc.function?.arguments) existing.argumentsStr += tc.function.arguments;
                  }
                }
              }
            } catch {
              // chunk mal formatado ou heartbeat ignorado
            }
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // Emissão das tool calls acumuladas
    for (const [, tc] of pendingToolCalls) {
      let parsedArgs = {};
      try {
        if (tc.argumentsStr) {
          parsedArgs = JSON.parse(tc.argumentsStr);
        }
      } catch {
        console.warn(`[OpenRouterProvider] Falha ao fazer parse de args para ${tc.name}:`, tc.argumentsStr);
      }

      yield {
        type: 'tool_call',
        id: tc.id,
        name: tc.name,
        arguments: parsedArgs
      };
    }
  }
}
