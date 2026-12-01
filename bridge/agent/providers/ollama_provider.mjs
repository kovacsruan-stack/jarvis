// bridge/agent/providers/ollama_provider.mjs
// Provedor Ollama local (100% offline, gratuito e sem custo)

import { LLMProvider } from './llm_provider.mjs';
import { assertFreeOnly, FREE_MODELS, DEFAULT_FREE_MODELS } from '../model_registry.mjs';

function normalizeLocalBaseUrl(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new TypeError('OLLAMA_BASE_URL inválida.');
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLoopback = hostname === 'localhost' || hostname === '::1' ||
    (/^127(?:\.\d{1,3}){3}$/.test(hostname) &&
      hostname.split('.').every((part) => Number(part) <= 255));

  if (!['http:', 'https:'].includes(url.protocol) || !isLoopback) {
    throw new TypeError('OllamaProvider aceita apenas endpoints locais de loopback.');
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('OLLAMA_BASE_URL não pode conter credenciais, query ou fragmento.');
  }

  url.pathname = url.pathname.replace(/\/+$/, '');
  return url.toString().replace(/\/+$/, '');
}

function validateContextSize(value) {
  if (!Number.isInteger(value) || value < 2048 || value > 8192) {
    throw new RangeError('JARVIS_OLLAMA_NUM_CTX deve ser um inteiro entre 2048 e 8192.')
  }
  return value
}

function validateKeepAlive(value) {
  const match = typeof value === 'string' ? value.match(/^([1-9]\d*)([smh])$/) : null
  const seconds = match ? Number(match[1]) * ({ s: 1, m: 60, h: 3600 }[match[2]]) : 0
  if (value !== '0' && (!match || !Number.isSafeInteger(seconds) || seconds < 1 || seconds > 3600)) {
    throw new RangeError('JARVIS_OLLAMA_KEEP_ALIVE deve ser 0 ou duração entre 1s e 1h.')
  }
  return value
}

function validateOptionalInteger(value, name, minimum, maximum) {
  if (value === undefined) return undefined
  if (!Number.isInteger(value) || value < minimum || value > maximum) {
    throw new RangeError(`${name} deve ser um inteiro entre ${minimum} e ${maximum}.`)
  }
  return value
}

export class OllamaProvider extends LLMProvider {
  /**
   * @param {Object} [options]
   * @param {string} [options.baseUrl]
   * @param {string} [options.defaultModel]
   */
  constructor({
    baseUrl = process.env.JARVIS_OLLAMA_BASE_URL || 'http://127.0.0.1:11434',
    defaultModel = DEFAULT_FREE_MODELS.ollama,
    contextSize = Number(process.env.JARVIS_OLLAMA_NUM_CTX || 4096),
    keepAlive = process.env.JARVIS_OLLAMA_KEEP_ALIVE || '5m',
    fetchImpl = globalThis.fetch,
  } = {}) {
    super({
      name: 'ollama',
      defaultModel,
      supportedModels: FREE_MODELS.ollama
    });

    if (!Number.isInteger(contextSize) || contextSize < 2048 || contextSize > 8192) {
      throw new RangeError('JARVIS_OLLAMA_NUM_CTX deve ser um inteiro entre 2048 e 8192.');
    }
    const keepAliveMatch = typeof keepAlive === 'string'
      ? keepAlive.match(/^([1-9]\d*)([smh])$/)
      : null;
    const keepAliveSeconds = keepAliveMatch
      ? Number(keepAliveMatch[1]) * ({ s: 1, m: 60, h: 3600 }[keepAliveMatch[2]])
      : 0;
    if (
      keepAlive !== '0' &&
      (!keepAliveMatch || !Number.isSafeInteger(keepAliveSeconds) ||
        keepAliveSeconds < 1 || keepAliveSeconds > 3600)
    ) {
      throw new RangeError('JARVIS_OLLAMA_KEEP_ALIVE deve ser 0 ou duração entre 1s e 1h.');
    }
    if (typeof fetchImpl !== 'function') {
      throw new TypeError('fetchImpl precisa ser uma função.');
    }

    this.baseUrl = normalizeLocalBaseUrl(baseUrl);
    this.contextSize = contextSize;
    this.keepAlive = keepAlive;
    this.fetch = fetchImpl;
    // Local models may need longer to produce tool-call arguments than text.
    this.firstChunkTimeoutMs = 45000;
  }

  /**
   * Checa se o Ollama está respondendo localmente
   */
  async isAvailable() {
    try {
      const res = await this.fetch(`${this.baseUrl}/api/tags`, {
        method: 'GET',
        redirect: 'error',
        signal: AbortSignal.timeout(2000)
      });
      return res.ok;
    } catch {
      return false;
    }
  }

  /**
   * Formata as mensagens para a API do Ollama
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
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
        });
      } else if (msg.role === 'assistant') {
        let tool_calls;
        if (msg.tool_calls && Array.isArray(msg.tool_calls)) {
          tool_calls = msg.tool_calls.map((tc) => {
            let args = tc.function?.arguments ?? tc.arguments ?? {};
            if (typeof args === 'string') {
              try {
                args = JSON.parse(args);
              } catch {
                args = {};
              }
            }
            return {
              type: 'function',
              function: {
                name: tc.function?.name || tc.name,
                arguments: args && typeof args === 'object' ? args : {},
              },
            };
          });
        }
        formatted.push({
          role: 'assistant',
          content: msg.content || '',
          tool_calls,
        });
      } else {
        formatted.push({
          role: msg.role || 'user',
          content: typeof msg.content === 'string' ? msg.content : JSON.stringify(msg.content),
        });
      }
    }
    return formatted;
  }

  /**
   * Formata as ferramentas para o padrão do Ollama (JSON schema function)
   */
  _formatTools(tools) {
    if (!tools || tools.length === 0) return undefined;
    return tools.map((t) => {
      const parameters = t.parameters
        ? JSON.parse(JSON.stringify(t.parameters))
        : { type: 'object', properties: {} };
      delete parameters.$schema;

      return {
        type: 'function',
        function: {
          name: t.name,
          description: t.description ? t.description.slice(0, 1024) : '',
          parameters,
        },
      };
    });
  }

  /**
   * Executa streaming de chat via Ollama /api/chat
   */
  async *chatStream({ messages, tools = [], systemPrompt = '', model = null, signal = null, contextSize = this.contextSize, keepAlive = this.keepAlive, numGpu, numThread }) {
    const selectedModel = model || this.defaultModel;
    const requestContextSize = validateContextSize(contextSize)
    const requestKeepAlive = validateKeepAlive(keepAlive)
    const requestNumGpu = validateOptionalInteger(numGpu, 'numGpu', 0, 256)
    const requestNumThread = validateOptionalInteger(numThread, 'numThread', 1, 128)

    // Proteção obrigatória Free-Only
    assertFreeOnly('ollama', selectedModel);

    const payload = {
      model: selectedModel,
      messages: this._formatMessages(messages, systemPrompt),
      stream: true,
      ...(['qwen3:', 'gemma4:'].some((prefix) => selectedModel.startsWith(prefix)) ? { think: false } : {}),
      keep_alive: requestKeepAlive,
      options: {
        temperature: 0.3,
        num_ctx: requestContextSize,
        ...(requestNumGpu !== undefined ? { num_gpu: requestNumGpu } : {}),
        ...(requestNumThread !== undefined ? { num_thread: requestNumThread } : {}),
      }
    };

    const formattedTools = this._formatTools(tools);
    if (formattedTools && formattedTools.length > 0) {
      payload.tools = formattedTools;
    }

    let response;
    try {
      response = await this.fetch(`${this.baseUrl}/api/chat`, {
        method: 'POST',
        redirect: 'error',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal
      });
    } catch (err) {
      const netErr = new Error(`[OllamaProvider] Não foi possível conectar ao Ollama em ${this.baseUrl}: ${err.message}`);
      netErr.isConnectionError = true;
      throw netErr;
    }

    if (!response.ok) {
      const errText = await response.text();
      const err = new Error(`[OllamaProvider] Erro HTTP ${response.status}: ${errText}`);
      err.status = response.status;
      throw err;
    }

    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    const pendingToolCalls = [];

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;

        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop();

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed) continue;

          try {
            const data = JSON.parse(trimmed);
            const msg = data.message;
            if (msg) {
              if (msg.content) {
                yield {
                  type: 'text_delta',
                  content: msg.content
                };
              }

              if (msg.tool_calls && Array.isArray(msg.tool_calls)) {
                for (const tc of msg.tool_calls) {
                  let args = tc.function?.arguments || {};
                  if (typeof args === 'string') {
                    try {
                      args = JSON.parse(args);
                    } catch {
                      args = {};
                    }
                  }
                  pendingToolCalls.push({
                    id: `call_${Date.now()}_${pendingToolCalls.length}`,
                    name: tc.function?.name,
                    arguments: args,
                  });
                }
              }
            }
          } catch {
            // chunk incompleto ignorado
          }
        }
      }
    } finally {
      reader.releaseLock();
    }

    // Emissão de tool calls emitidas pelo Ollama
    for (const tc of pendingToolCalls) {
      yield {
        type: 'tool_call',
        id: tc.id,
        name: tc.name,
        arguments: tc.arguments
      };
    }
  }
}
