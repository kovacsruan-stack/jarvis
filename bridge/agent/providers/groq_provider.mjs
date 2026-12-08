/**
 * GroqCloud Provider for JARVIS Main.
 *
 * Uses Groq's high-speed inference engine with the account-verified free-tier model qwen/qwen3.8-27b.
 * Strictly free-tier, authenticates via Windows Credential Manager.
 */

import { LLMProvider } from './llm_provider.mjs';
import { getCredential, hasCredential } from '../../credentials.mjs';
import { assertFreeOnly, DEFAULT_FREE_MODELS } from '../model_registry.mjs';

export class GroqProvider extends LLMProvider {
  constructor(options = DEFAULT_FREE_MODELS.groq) {
    const opts = typeof options === 'string' ? { defaultModel: options } : (options || {});
    super('groq', opts.defaultModel || DEFAULT_FREE_MODELS.groq);
    this.apiKey = opts.apiKey;
    this.baseUrl = 'https://api.groq.com/openai/v1';
  }

  isAvailable() {
    if (this.apiKey !== undefined) {
      return Boolean(this.apiKey && this.apiKey.length > 5);
    }
    return hasCredential('groq');
  }

  _convertTools(tools) {
    if (!tools || !tools.length) return undefined;
    return tools.map((t) => ({
      type: 'function',
      function: {
        name: t.name,
        description: t.description || '',
        parameters: t.parameters || { type: 'object', properties: {} },
      },
    }));
  }

  _formatTools(tools) {
    return this._convertTools(tools);
  }

  _formatMessages(messages, systemPrompt) {
    return this._convertMessages(messages, systemPrompt);
  }

  _convertMessages(messages, systemPrompt) {
    const list = [];
    if (systemPrompt) {
      list.push({ role: 'system', content: systemPrompt });
    }
    for (const m of messages) {
      if (m.role === 'assistant' && m.toolCalls && m.toolCalls.length) {
        list.push({
          role: 'assistant',
          content: m.content || '',
          tool_calls: m.toolCalls.map((tc) => ({
            id: tc.id,
            type: 'function',
            function: {
              name: tc.name,
              arguments: typeof tc.args === 'string' ? tc.args : JSON.stringify(tc.args || {}),
            },
          })),
        });
      } else if (m.role === 'tool') {
        list.push({
          role: 'tool',
          tool_call_id: m.toolCallId || m.name,
          name: m.name,
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        });
      } else {
        list.push({
          role: m.role,
          content: typeof m.content === 'string' ? m.content : JSON.stringify(m.content),
        });
      }
    }
    return list;
  }

  async *chatStream({
    messages,
    systemPrompt = '',
    tools = [],
    model,
    signal,
    onDelta,
    onToolCall,
  }) {
    const targetModel = model || this.defaultModel;
    assertFreeOnly(this.name, targetModel);

    const apiKey = this.apiKey || getCredential('groq');
    if (!apiKey) {
      throw new Error('[GroqProvider] Missing API key in Windows Credential Manager.');
    }

    const groqMessages = this._convertMessages(messages, systemPrompt);
    const groqTools = this._convertTools(tools);

    const payload = {
      model: targetModel,
      messages: groqMessages,
      stream: true,
      temperature: 0.2,
      max_tokens: 2048,
    };

    if (groqTools && groqTools.length > 0) {
      payload.tools = groqTools;
      payload.tool_choice = 'auto';
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`[GroqProvider HTTP ${res.status}] ${errText}`);
    }

    let fullText = '';
    const pendingToolCalls = new Map(); // index -> { id, name, argsStr }
    let _finishReason = 'stop';

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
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
          if (!trimmed.startsWith('data: ')) continue;
          const jsonStr = trimmed.slice(6).trim();
          if (!jsonStr || jsonStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(jsonStr);
            const choice = parsed.choices?.[0];
            if (!choice) continue;

            const delta = choice.delta;
            if (delta?.content) {
              fullText += delta.content;
              yield { type: 'text_delta', content: delta.content };
              if (onDelta) onDelta(delta.content);
            }

            if (delta?.tool_calls && Array.isArray(delta.tool_calls)) {
              for (const tc of delta.tool_calls) {
                const idx = tc.index ?? 0;
                if (!pendingToolCalls.has(idx)) {
                  pendingToolCalls.set(idx, {
                    id: tc.id || `call_${Date.now()}_${idx}`,
                    name: tc.function?.name || '',
                    argsStr: '',
                  });
                }
                const current = pendingToolCalls.get(idx);
                if (tc.id) current.id = tc.id;
                if (tc.function?.name) current.name = tc.function.name;
                if (tc.function?.arguments) current.argsStr += tc.function.arguments;
              }
            }

            if (choice.finish_reason) {
              _finishReason = choice.finish_reason;
            }
          } catch {
            // ignore partial SSE json parse drops
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    const finalToolCalls = [];
    for (const ptc of pendingToolCalls.values()) {
      let parsedArgs = {};
      try {
        parsedArgs = JSON.parse(ptc.argsStr || '{}');
      } catch {
        parsedArgs = { raw: ptc.argsStr };
      }
      const callObj = {
        id: ptc.id,
        name: ptc.name,
        args: parsedArgs,
      };
      finalToolCalls.push(callObj);
      yield { type: 'tool_call', id: callObj.id, name: callObj.name, arguments: callObj.args };
      if (onToolCall) onToolCall(callObj);
    }
  }
}
