// test/agent-multi-provider.test.mjs
// Suíte de testes automatizados para o Cérebro Multiprovedor Gratuito do JARVIS

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isModelAuthorized,
  assertFreeOnly,
  FREE_ONLY_MODE
} from '../bridge/agent/model_registry.mjs';
import { CircuitBreaker } from '../bridge/agent/circuit_breaker.mjs';
import { UsageTracker } from '../bridge/agent/usage_tracker.mjs';
import { GeminiProvider } from '../bridge/agent/providers/gemini_provider.mjs';
import { GroqProvider } from '../bridge/agent/providers/groq_provider.mjs';
import { OpenRouterProvider } from '../bridge/agent/providers/openrouter_provider.mjs';
import { OpenAIProvider } from '../bridge/agent/providers/openai_provider.mjs';
import { OllamaProvider } from '../bridge/agent/providers/ollama_provider.mjs';
import { ProviderRouter } from '../bridge/agent/provider_router.mjs';
import { ToolRegistry } from '../bridge/agent/tools.mjs';
import { AgentRunner } from '../bridge/agent/agent_runner.mjs';
import { displayServer } from '../bridge/panels.mjs';

test('1. ModelRegistry e Política FREE_ONLY_MODE', async (t) => {
  await t.test('FREE_ONLY_MODE deve estar estritamente ativado', () => {
    assert.equal(FREE_ONLY_MODE, true);
  });

  await t.test('Modelos gratuitos aprovados devem ser autorizados', () => {
    assert.equal(isModelAuthorized('gemini', 'gemini-3.1-flash-lite'), true);
    assert.equal(isModelAuthorized('gemini', 'gemini-2.0-flash'), false);
    assert.equal(isModelAuthorized('gemini', 'gemini-1.5-flash'), false);
    assert.equal(isModelAuthorized('groq', 'qwen/qwen3.8-27b'), true);
    assert.equal(isModelAuthorized('groq', 'llama-3.3-70b-versatile'), false);
    assert.equal(isModelAuthorized('groq', 'llama-3.1-8b-instant'), false);
    assert.equal(isModelAuthorized('openrouter', 'openrouter/free'), true);
    assert.equal(isModelAuthorized('openrouter', 'google/gemini-2.0-flash-exp:free'), false);
    assert.equal(isModelAuthorized('openrouter', 'meta-llama/llama-3.3-70b-instruct:free'), false);
    assert.equal(isModelAuthorized('ollama', 'qwen3:1.7b'), true);
    assert.equal(isModelAuthorized('ollama', 'qwen2.5:7b'), false);
  });

  await t.test('Modelos pagos ou sem sufixo :free no OpenRouter devem ser estritamente bloqueados', () => {
    // OpenRouter sem :free
    assert.equal(isModelAuthorized('openrouter', 'anthropic/claude-3.5-sonnet'), false);
    assert.equal(isModelAuthorized('openrouter', 'openai/gpt-4o'), false);
    assert.throws(() => {
      assertFreeOnly('openrouter', 'openai/gpt-4o');
    }, /FREE_ONLY_POLICY_VIOLATION/);

    // Provedores não permitidos ou modelos pagos arbitrários
    assert.equal(isModelAuthorized('gemini', 'gemini-1.5-pro'), false);
    assert.throws(() => {
      assertFreeOnly('gemini', 'gemini-ultra-paid');
    }, /FREE_ONLY_POLICY_VIOLATION/);
  });
});

test('2. CircuitBreaker e controle de falhas / rate limit', async (t) => {
  await t.test('Transição de estados e detecção de HTTP 429', () => {
    const cb = new CircuitBreaker({ failureThreshold: 2, defaultCooldownMs: 1000, rateLimitCooldownMs: 5000 });

    assert.equal(cb.canAttempt('groq'), true);
    assert.equal(cb.getState('groq').state, 'CLOSED');

    // Simula falha genérica 1
    cb.recordFailure('groq', new Error('Falha temporária de rede'));
    assert.equal(cb.canAttempt('groq'), true);

    // Simula falha genérica 2 -> atinge threshold -> abre circuito
    cb.recordFailure('groq', new Error('Falha 2'));
    assert.equal(cb.canAttempt('groq'), false);
    assert.equal(cb.getState('groq').state, 'OPEN');

    // Recuperação
    cb.recordSuccess('groq');
    assert.equal(cb.canAttempt('groq'), true);
    assert.equal(cb.getState('groq').state, 'CLOSED');

    // Simula HTTP 429 Rate Limit imediato
    const err429 = new Error('Too Many Requests');
    err429.status = 429;
    cb.recordFailure('gemini', err429);
    assert.equal(cb.canAttempt('gemini'), false);
    assert.equal(cb.getState('gemini').state, 'OPEN');
  });
});

test('3. UsageTracker com $0.00 custo garantido', async (t) => {
  await t.test('Métricas de uso registram tokens e custo estritamente zero', () => {
    const tracker = new UsageTracker();

    tracker.recordSuccess({
      provider: 'gemini',
      model: 'gemini-2.0-flash',
      tokens: 450,
      durationMs: 320
    });

    tracker.recordSuccess({
      provider: 'groq',
      model: 'llama-3.3-70b-versatile',
      tokens: 800,
      durationMs: 150
    });

    tracker.recordFailure({
      provider: 'openrouter',
      model: 'google/gemini-2.0-flash-exp:free',
      error: '429 Rate Limit',
      isRateLimit: true,
      durationMs: 100
    });

    const summary = tracker.getSummary();
    assert.equal(summary.totalCostUsd, 0.00);
    assert.equal(summary.freeGuarantee, true);
    assert.equal(summary.requests.total, 3);
    assert.equal(summary.requests.successful, 2);
    assert.equal(summary.requests.failed, 1);
    assert.equal(summary.tokens.total, 1250);
  });
});

test('4. Provedores Individuais', async (t) => {
  await t.test('GeminiProvider formata mensagens e rejeita chaves vazias', () => {
    const pNoKey = new GeminiProvider({ apiKey: '' });
    assert.equal(pNoKey.isAvailable(), false);

    const pWithKey = new GeminiProvider({ apiKey: 'fake-key-123' });
    assert.equal(pWithKey.isAvailable(), true);

    const contents = pWithKey._formatMessages([
      { role: 'user', content: 'Olá JARVIS' },
      { role: 'assistant', content: 'Olá senhor.' }
    ]);
    assert.equal(contents.length, 2);
    assert.equal(contents[0].role, 'user');
    assert.equal(contents[0].parts[0].text, 'Olá JARVIS');
    assert.equal(contents[1].role, 'model');
  });

  await t.test('GroqProvider formata mensagens e ferramentas', () => {
    const p = new GroqProvider({ apiKey: 'gsk_fake' });
    assert.equal(p.isAvailable(), true);

    const messages = p._formatMessages(
      [{ role: 'user', content: 'Mostre a tela' }],
      'Sistema JARVIS'
    );
    assert.equal(messages[0].role, 'system');
    assert.equal(messages[1].role, 'user');

    const tools = p._formatTools([
      { name: 'display', description: 'Heads-up display', parameters: { type: 'object' } }
    ]);
    assert.equal(tools.length, 1);
    assert.equal(tools[0].type, 'function');
    assert.equal(tools[0].function.name, 'display');
  });

  await t.test('OpenRouterProvider bloqueia modelos pagos antes da requisição', async () => {
    const p = new OpenRouterProvider({ apiKey: 'or_fake' });
    await assert.rejects(
      async () => {
        const stream = p.chatStream({
          messages: [{ role: 'user', content: 'Teste' }],
          model: 'anthropic/claude-3-opus'
        });
        for await (const _chunk of stream) {}
      },
      /FREE_ONLY_POLICY_VIOLATION/
    );
  });

  await t.test('OllamaProvider verifica URL local e padrão offline', async () => {
    const p = new OllamaProvider({ baseUrl: 'http://127.0.0.1:11434' });
    assert.equal(p.name, 'ollama');
    assert.equal(p.defaultModel, 'qwen3:1.7b');
    assert.equal(p.firstChunkTimeoutMs, 45000);

    {
      const originalFetch = globalThis.fetch;
      let capturedPayload = null;
      globalThis.fetch = async (_url, options) => {
        capturedPayload = JSON.parse(options.body);
        return new Response(
          '{"message":{"role":"assistant","content":"OK"},"done":true}' + '\n',
          { status: 200, headers: { 'Content-Type': 'application/x-ndjson' } },
        );
      };

      try {
        const provider = new OllamaProvider();
        const chunks = [];
        for await (const chunk of provider.chatStream({
          messages: [{ role: 'user', content: 'Teste' }],
        })) {
          chunks.push(chunk);
        }

        assert.equal(capturedPayload.think, false);
        assert.deepEqual(chunks, [{ type: 'text_delta', content: 'OK' }]);
      } finally {
        globalThis.fetch = originalFetch;
      }
    }
  });
});

test('5. ProviderRouter e Fallback Automático', async (t) => {
  await t.test('Router executa fallback para o segundo provedor quando o primeiro falha', async () => {
    // Mock do provedor 1 que falha com 429
    const failingGemini = {
      name: 'gemini',
      defaultModel: 'gemini-3.1-flash-lite',
      isAvailable: () => true,
      chatStream: async function* () {
        const err = new Error('Resource has been exhausted (Rate Limit 429)');
        err.status = 429;
        throw err;
        yield; // eslint-disable-line no-unreachable
      }
    };

    // Mock do provedor 2 que responde com sucesso
    const workingOpenRouter = {
      name: 'openrouter',
      defaultModel: 'openrouter/free',
      isAvailable: () => true,
      chatStream: async function* () {
        yield { type: 'text_delta', content: 'Resposta recuperada via Groq' };
      }
    };

    const circuitBreaker = new CircuitBreaker();
    const router = new ProviderRouter({
      circuitBreaker,
      providers: [failingGemini, workingOpenRouter],
      fallbackOrder: ['gemini', 'openrouter']
    });

    const chunks = [];
    for await (const chunk of router.chatStream({ messages: [{ role: 'user', content: 'Olá' }], allowExternalProviders: true })) {
      chunks.push(chunk);
    }

    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].provider, 'openrouter');
    assert.equal(chunks[0].content, 'Resposta recuperada via Groq');

    // Verifica que o circuito de Gemini foi aberto pelo 429
    assert.equal(circuitBreaker.getState('gemini').state, 'OPEN');
    // Verifica que Groq registrou sucesso
    assert.equal(circuitBreaker.getState('openrouter').state, 'CLOSED');
  });

  await t.test('Router respeita provedores excluídos por política de segurança de hardware', async () => {
    const calls = []
    const ollama = {
      name: 'ollama',
      defaultModel: 'qwen3:1.7b',
      isAvailable: () => true,
      chatStream: async function* () {
        calls.push('ollama')
        yield { type: 'text_delta', content: 'local' }
      },
    }
    const openrouter = {
      name: 'openrouter',
      defaultModel: 'openrouter/free',
      isAvailable: () => true,
      chatStream: async function* () {
        calls.push('openrouter')
        yield { type: 'text_delta', content: 'fallback seguro' }
      },
    }
    const router = new ProviderRouter({
      providers: [ollama, openrouter],
      fallbackOrder: ['gemini', 'openrouter', 'ollama'],
    })
    const chunks = []

    for await (const chunk of router.chatStream({
      messages: [{ role: 'user', content: 'Responda com segurança.' }],
      preferredProvider: 'openrouter',
      model: 'openrouter/free',
      excludeProviders: ['ollama'],
      allowExternalProviders: true,
    })) {
      chunks.push(chunk)
    }

    assert.deepEqual(calls, ['openrouter'])
    assert.equal(chunks[0].provider, 'openrouter')
    assert.equal(chunks[0].content, 'fallback seguro')
  })

  await t.test('Router possui padrão de timeout de 12 segundos e executa fallback quando o provedor trava', async () => {
    const defaultRouter = new ProviderRouter();
    assert.equal(defaultRouter.firstChunkTimeoutMs, 12000, 'Timeout padrão deve ser exatamente 12000ms');

    // Provedor que trava sem emitir chunks
    const hangingGemini = {
      name: 'gemini',
      defaultModel: 'gemini-3.1-flash-lite',
      isAvailable: () => true,
      chatStream: async function* ({ signal }) {
        await new Promise((_, reject) => {
          signal?.addEventListener('abort', () => reject(signal.reason), { once: true });
        });
        yield; // eslint-disable-line no-unreachable
      }
    };

    // Provedor de fallback que responde
    const fallbackProvider = {
      name: 'openrouter',
      defaultModel: 'openrouter/free',
      isAvailable: () => true,
      chatStream: async function* () {
        yield { type: 'text_delta', content: 'Recuperado com sucesso após timeout' };
      }
    };

    const circuitBreaker = new CircuitBreaker();
    const router = new ProviderRouter({
      circuitBreaker,
      firstChunkTimeoutMs: 60, // Timeout rápido para o teste
      providers: [hangingGemini, fallbackProvider],
      fallbackOrder: ['gemini', 'openrouter']
    });

    const chunks = [];
    for await (const chunk of router.chatStream({ messages: [{ role: 'user', content: 'Status' }], allowExternalProviders: true })) {
      chunks.push(chunk);
    }

    assert.equal(chunks.length, 1);
    assert.equal(chunks[0].provider, 'openrouter');
    assert.equal(chunks[0].content, 'Recuperado com sucesso após timeout');
  });
});

test('6. ToolRegistry e Integração com Servidores MCP', async (t) => {
  await t.test('Extrai ferramentas e converte esquemas de displayServer', async () => {
    let capturedBlade = null;
    const mcpServers = {
      jarvis: displayServer(
        () => {},
        (blade) => { capturedBlade = blade; }
      )
    };

    const registry = new ToolRegistry({ allowWrites: false });
    registry.registerMcpServers(mcpServers);

    const defs = registry.getDefinitions();
    assert.ok(defs.some(d => d.name === 'display'));
    assert.ok(defs.some(d => d.name === 'blade'));

    const displayTool = defs.find(d => d.name === 'display');
    assert.equal(displayTool.parameters.type, 'object');
    assert.ok(displayTool.parameters.properties.title);
    assert.ok(displayTool.parameters.properties.html);

    // Executa a ferramenta blade
    const execResult = await registry.executeTool('blade', {
      kind: 'markup',
      title: 'TESTE HUD',
      html: '<p class="hud-note">Painel ativo</p>'
    });

    assert.equal(execResult.isError, false);
    assert.ok(capturedBlade);
    assert.equal(capturedBlade.title, 'TESTE HUD');
    assert.equal(capturedBlade.kind, 'markup');
  });
});

test('7. AgentRunner e Turno com Streaming', async (t) => {
  await t.test('Executa ciclo de conversação emitindo eventos padronizados', async () => {
    const mockProvider = {
      name: 'ollama',
      defaultModel: 'qwen3:1.7b',
      isAvailable: () => true,
      chatStream: async function* () {
        yield { type: 'text_delta', content: 'Com certeza, senhor. ' };
        yield { type: 'text_delta', content: 'Sistemas operando perfeitamente.' };
      }
    };

    const router = new ProviderRouter({
      providers: [mockProvider],
      fallbackOrder: ['ollama']
    });

    const runner = new AgentRunner({
      router,
      toolRegistry: new ToolRegistry()
    });

    const events = [];
    const fullText = await runner.runTurn({
      messages: [{ role: 'user', content: 'Status do sistema?' }],
      send: (ev) => events.push(ev)
    });

    assert.equal(fullText, 'Com certeza, senhor. Sistemas operando perfeitamente.');
    assert.ok(events.some(e => e.type === 'delta' && e.text.includes('senhor')));
    assert.ok(events.some(e => e.type === 'done' && e.answer.includes('perfeitamente')));
  });

  await t.test('Respeita cancelamento via AbortSignal', async () => {
    const controller = new AbortController();
    controller.abort();

    const mockProvider = {
      name: 'ollama',
      defaultModel: 'qwen3:1.7b',
      isAvailable: () => true,
      chatStream: async function* () {
        yield { type: 'text_delta', content: 'Não deve chegar aqui' };
      }
    };

    const router = new ProviderRouter({
      providers: [mockProvider],
      fallbackOrder: ['ollama']
    });

    const runner = new AgentRunner({
      router,
      toolRegistry: new ToolRegistry()
    });

    await assert.rejects(
      async () => {
        await runner.runTurn({
          messages: [{ role: 'user', content: 'Cancelar' }],
          send: () => {},
          signal: controller.signal
        });
      },
      /cancelad/i
    );
  });
});

test('ProviderRouter encaminha opções CPU-only apenas como parâmetros do provedor', async () => {
  let captured
  const ollama = {
    name: 'ollama',
    defaultModel: 'qwen3:1.7b',
    isAvailable: async () => true,
    async *chatStream(params) {
      captured = params
      yield { type: 'text_delta', content: 'CPU-only' }
    },
  }
  const router = new ProviderRouter({
    providers: [ollama],
    fallbackOrder: ['ollama'],
  })

  for await (const _chunk of router.chatStream({
    messages: [{ role: 'user', content: 'Teste CPU-only.' }],
    preferredProvider: 'ollama',
    model: 'qwen3:1.7b',
    numGpu: 0,
    numThread: 4,
  })) {}

  assert.equal(captured.numGpu, 0)
  assert.equal(captured.numThread, 4)
})

test('OpenAI provider requires explicit paid opt-in and streams through the configured model', async () => {
  const previous = process.env.JARVIS_ENABLE_PAID_OPENAI;
  const provider = new OpenAIProvider({ apiKey: 'sk-test-key', defaultModel: 'gpt-6-luna', fetchImpl: async (_url, options) => {
    const payload = JSON.parse(options.body);
    assert.equal(payload.model, 'gpt-6-luna');
    assert.equal(options.headers.Authorization, 'Bearer sk-test-key');
    return new Response('data: {"choices":[{"delta":{"content":"Resposta OpenAI"}}]}\n\ndata: [DONE]\n\n', { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  } });
  try {
    delete process.env.JARVIS_ENABLE_PAID_OPENAI;
    assert.equal(provider.isAvailable(), false);
    assert.throws(() => provider.assertModelAllowed('gpt-6-luna'), /OPENAI_PAID_OPT_IN_REQUIRED/);
    process.env.JARVIS_ENABLE_PAID_OPENAI = 'true';
    assert.equal(provider.isAvailable(), true);
    assert.throws(() => provider.assertModelAllowed('another-model'), /OPENAI_MODEL_NOT_APPROVED/);
    const chunks = [];
    for await (const chunk of provider.chatStream({ messages: [{ role: 'user', content: 'Teste' }] })) chunks.push(chunk);
    assert.deepEqual(chunks, [{ type: 'text_delta', content: 'Resposta OpenAI' }]);
  } finally {
    if (previous === undefined) delete process.env.JARVIS_ENABLE_PAID_OPENAI;
    else process.env.JARVIS_ENABLE_PAID_OPENAI = previous;
  }
});
