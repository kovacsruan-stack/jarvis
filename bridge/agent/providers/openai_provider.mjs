/** OpenAI-compatible streaming provider. Paid inference is opt-in per process. */
import { LLMProvider } from './llm_provider.mjs';
import { getCredential } from '../../credentials.mjs';

export class OpenAIProvider extends LLMProvider {
  constructor({ apiKey, defaultModel = 'gpt-6-luna', fetchImpl = globalThis.fetch } = {}) {
    super('openai', defaultModel);
    this.apiKey = apiKey;
    this.fetch = fetchImpl;
    this.baseUrl = 'https://api.openai.com/v1';
  }

  isConfigured() {
    return Boolean((this.apiKey || getCredential('openai')) && this.defaultModel);
  }

  isAvailable() {
    return process.env.JARVIS_ENABLE_PAID_OPENAI === 'true' && this.isConfigured();
  }

  assertModelAllowed(model) {
    if (process.env.JARVIS_ENABLE_PAID_OPENAI !== 'true') {
      throw new Error('[OPENAI_PAID_OPT_IN_REQUIRED] Configure JARVIS_ENABLE_PAID_OPENAI=true to authorize paid OpenAI inference.');
    }
    if (!model || model !== this.defaultModel) {
      throw new Error('[OPENAI_MODEL_NOT_APPROVED] Only the configured OpenAI model is permitted.');
    }
  }

  _formatMessages(messages, systemPrompt = '') {
    const result = [];
    if (systemPrompt) result.push({ role: 'system', content: systemPrompt });
    for (const message of messages || []) {
      if (message.role === 'tool') {
        result.push({ role: 'tool', tool_call_id: message.toolCallId || message.name, content: typeof message.content === 'string' ? message.content : JSON.stringify(message.content) });
      } else if (message.role === 'assistant' && (message.tool_calls || message.toolCalls)) {
        result.push({ role: 'assistant', content: message.content || '', tool_calls: (message.tool_calls || message.toolCalls).map((call) => ({ id: call.id, type: 'function', function: { name: call.function?.name || call.name, arguments: typeof (call.function?.arguments ?? call.args) === 'string' ? (call.function?.arguments ?? call.args) : JSON.stringify(call.function?.arguments ?? call.args ?? {}) } })) });
      } else {
        result.push({ role: message.role || 'user', content: typeof message.content === 'string' ? message.content : JSON.stringify(message.content) });
      }
    }
    return result;
  }

  _formatTools(tools) {
    if (!Array.isArray(tools) || tools.length === 0) return undefined;
    return tools.map((tool) => ({ type: 'function', function: { name: tool.name, description: tool.description || '', parameters: tool.parameters || { type: 'object', properties: {} } } }));
  }

  async *chatStream({ messages = [], systemPrompt = '', tools = [], model, signal, onDelta, onToolCall } = {}) {
    const targetModel = model || this.defaultModel;
    this.assertModelAllowed(targetModel);
    const apiKey = this.apiKey || getCredential('openai');
    if (!apiKey) throw new Error('[OpenAIProvider] Missing API key.');
    const payload = { model: targetModel, messages: this._formatMessages(messages, systemPrompt), stream: true, temperature: 0.2, max_tokens: 2048 };
    const formattedTools = this._formatTools(tools);
    if (formattedTools) { payload.tools = formattedTools; payload.tool_choice = 'auto'; }
    const response = await this.fetch(`${this.baseUrl}/chat/completions`, { method: 'POST', redirect: 'error', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` }, body: JSON.stringify(payload), signal });
    if (!response.ok) {
      const error = new Error(`[OpenAIProvider HTTP ${response.status}] ${response.status === 429 ? 'Rate limit exceeded.' : 'Request failed.'}`);
      error.status = response.status;
      throw error;
    }
    if (!response.body) throw new Error('[OpenAIProvider] Empty response stream.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const pending = new Map();
    let buffer = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const raw = trimmed.slice(5).trim();
          if (!raw || raw === '[DONE]') continue;
          let data;
          try { data = JSON.parse(raw); } catch { continue; }
          const delta = data.choices?.[0]?.delta;
          if (typeof delta?.content === 'string' && delta.content) {
            yield { type: 'text_delta', content: delta.content };
            onDelta?.(delta.content);
          }
          for (const part of delta?.tool_calls || []) {
            const index = part.index ?? 0;
            const current = pending.get(index) || { id: part.id || `call_${Date.now()}_${index}`, name: '', args: '' };
            if (part.id) current.id = part.id;
            if (part.function?.name) current.name += part.function.name;
            if (part.function?.arguments) current.args += part.function.arguments;
            pending.set(index, current);
          }
        }
      }
    } finally { reader.releaseLock(); }
    for (const item of pending.values()) {
      let args = {};
      try { args = JSON.parse(item.args || '{}'); } catch { throw new Error('[OpenAIProvider] Invalid tool-call JSON.'); }
      const call = { id: item.id, name: item.name, args };
      yield { type: 'tool_call', id: call.id, name: call.name, arguments: call.args };
      onToolCall?.(call);
    }
  }
}
