/**
 * Google Gemini Provider for JARVIS Main.
 *
 * Uses the free Gemini API with models like gemini-2.0-flash and gemini-1.5-flash.
 * Operates strictly with free-tier keys loaded via bridge/credentials.mjs.
 */

import { LLMProvider } from './llm_provider.mjs';
import { getCredential, hasCredential } from '../../credentials.mjs';
import { assertFreeOnly, DEFAULT_FREE_MODELS } from '../model_registry.mjs';

const GEMINI_SCHEMA_KEYS = new Set([
  'type', 'format', 'description', 'nullable', 'enum', 'items',
  'properties', 'required', 'propertyOrdering', 'minimum', 'maximum',
  'minItems', 'maxItems', 'minLength', 'maxLength', 'pattern',
]);

function toGeminiSchema(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { type: 'OBJECT', properties: {} };
  }

  const schema = input;
  let type = schema.type;
  let nullable = Boolean(schema.nullable);

  if (Array.isArray(type)) {
    nullable ||= type.includes('null');
    type = type.find((entry) => entry !== 'null');
  }

  if (!type && Array.isArray(schema.anyOf)) {
    const concrete = schema.anyOf.find((entry) => entry && entry.type && entry.type !== 'null');
    const hasNull = schema.anyOf.some((entry) => entry && entry.type === 'null');
    if (concrete) {
      const normalized = toGeminiSchema(concrete);
      normalized.nullable = Boolean(normalized.nullable || hasNull);
      if (schema.description && !normalized.description) normalized.description = schema.description;
      return normalized;
    }
  }

  const result = {};
  const upperType = typeof type === 'string' ? type.toUpperCase() : '';
  result.type = ['OBJECT', 'ARRAY', 'STRING', 'NUMBER', 'INTEGER', 'BOOLEAN'].includes(upperType)
    ? upperType
    : 'OBJECT';
  if (nullable) result.nullable = true;

  for (const key of GEMINI_SCHEMA_KEYS) {
    if (['type', 'nullable', 'properties', 'items', 'required', 'propertyOrdering', 'enum'].includes(key)) continue;
    const value = schema[key];
    if (value !== undefined && ['string', 'number', 'boolean'].includes(typeof value)) result[key] = value;
  }

  if (Array.isArray(schema.enum)) {
    const values = schema.enum.filter((value) => ['string', 'number', 'boolean'].includes(typeof value));
    if (values.length) result.enum = values;
  }

  if (schema.items && typeof schema.items === 'object') result.items = toGeminiSchema(schema.items);

  if (schema.properties && typeof schema.properties === 'object') {
    result.properties = Object.fromEntries(
      Object.entries(schema.properties).map(([name, property]) => [name, toGeminiSchema(property)]),
    );
  }

  if (Array.isArray(schema.required)) {
    result.required = schema.required.filter((name) =>
      typeof name === 'string' && Object.hasOwn(result.properties ?? {}, name),
    );
  }

  if (Array.isArray(schema.propertyOrdering)) {
    result.propertyOrdering = schema.propertyOrdering.filter((name) =>
      typeof name === 'string' && Object.hasOwn(result.properties ?? {}, name),
    );
  }

  return result;
}
export class GeminiProvider extends LLMProvider {
  constructor(options = DEFAULT_FREE_MODELS.gemini) {
    const opts = typeof options === 'string' ? { defaultModel: options } : (options || {});
    super('gemini', opts.defaultModel || DEFAULT_FREE_MODELS.gemini);
    this.apiKey = opts.apiKey;
    this.baseUrl = 'https://generativelanguage.googleapis.com/v1beta';
  }

  isAvailable() {
    if (this.apiKey !== undefined) {
      return Boolean(this.apiKey && this.apiKey.length > 5);
    }
    return hasCredential('gemini');
  }

  _convertTools(tools) {
    if (!tools || !tools.length) return undefined;
    const declarations = tools.map((tool) => ({
      name: tool.name,
      description: tool.description || '',
      parameters: toGeminiSchema(tool.parameters || { type: 'object', properties: {} }),
    }));
    return [{ functionDeclarations: declarations }];
  }

  _formatTools(tools) {
    return this._convertTools(tools);
  }

  _formatMessages(messages) {
    return this._convertMessages(messages);
  }

  _convertMessages(messages) {
    const contents = [];
    for (const msg of messages) {
      if (msg.role === 'system') continue; // handled via systemInstruction

      if (msg.role === 'user') {
        const text = typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content);
        contents.push({
          role: 'user',
          parts: [{ text }],
        });
      } else if (msg.role === 'assistant') {
        const parts = [];
        if (msg.content) {
          parts.push({ text: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content) });
        }
        const toolCalls = msg.tool_calls ?? msg.toolCalls ?? [];
        for (const toolCall of toolCalls) {
          const functionName = toolCall.function?.name ?? toolCall.name;
          const rawArguments = toolCall.function?.arguments ?? toolCall.args ?? {};
          let argumentsObject = rawArguments;
          if (typeof rawArguments === 'string') {
            try {
              argumentsObject = JSON.parse(rawArguments);
            } catch {
              argumentsObject = {};
            }
          }
          if (functionName) {
            parts.push({
              functionCall: {
                name: functionName,
                args: argumentsObject && typeof argumentsObject === 'object' ? argumentsObject : {},
              },
            });
          }
        }
        if (parts.length) {
          contents.push({ role: 'model', parts });
        }
      } else if (msg.role === 'tool') {
        contents.push({
          role: 'user',
          parts: [
            {
              functionResponse: {
                name: msg.name,
                response: {
                  content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
                },
              },
            },
          ],
        });
      }
    }
    return contents;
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

    const apiKey = this.apiKey || getCredential('gemini');
    if (!apiKey) {
      throw new Error('[GeminiProvider] Missing API key in Windows Credential Manager.');
    }

    const contents = this._convertMessages(messages);
    const geminiTools = this._convertTools(tools);

    const payload = {
      contents,
      generationConfig: {
        temperature: 0.3,
        maxOutputTokens: 2048,
      },
    };

    if (systemPrompt) {
      payload.systemInstruction = {
        parts: [{ text: systemPrompt }],
      };
    }

    if (geminiTools) {
      payload.tools = geminiTools;
    }

    const url = `${this.baseUrl}/models/${targetModel}:streamGenerateContent?alt=sse&key=${apiKey}`;

    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal,
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`[GeminiProvider HTTP ${res.status}] ${errText}`);
    }

    let fullText = '';
    const collectedToolCalls = [];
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
            const candidate = parsed.candidates?.[0];
            if (!candidate) continue;

            const parts = candidate.content?.parts || [];
            for (const part of parts) {
              if (part.text) {
                fullText += part.text;
                yield { type: 'text_delta', content: part.text };
                if (onDelta) onDelta(part.text);
              }
              if (part.functionCall) {
                const tc = {
                  id: `call_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                  name: part.functionCall.name,
                  args: part.functionCall.args || {},
                };
                collectedToolCalls.push(tc);
                yield { type: 'tool_call', id: tc.id, name: tc.name, arguments: tc.args };
                if (onToolCall) onToolCall(tc);
              }
            }

            if (candidate.finishReason) {
              _finishReason = candidate.finishReason.toLowerCase();
            }
          } catch {
            // ignore partial SSE JSON parse drops
          }
        }
      }
    } finally {
      reader.releaseLock();
    }
  }
}
