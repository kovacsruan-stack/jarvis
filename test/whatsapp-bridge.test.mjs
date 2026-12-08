import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { handleJarvisWhatsAppApiRoute } from '../bridge/whatsapp_api.mjs';

const TOKEN = 'whatsapp_bridge_test_token_0123456789abcdef';
const PATH = '/api/whatsapp/v1/chat/completions';

let directory;
let tokenFile;
let server;
let endpoint;
let lastRouterParams;
let logEntries;

const router = {
  async *chatStream(params) {
    lastRouterParams = params;
    yield {
      type: 'text_delta',
      content: 'Posso ajudar com o Treino Essencial.',
      provider: 'groq',
      model: 'qwen-test-free',
    };
    if (params.tools.length > 0) {
      yield {
        type: 'tool_call',
        id: 'call_lookup_01',
        name: params.tools[0].name,
        arguments: { productCode: 'TREINO-ESSENCIAL' },
        provider: 'groq',
        model: 'qwen-test-free',
      };
    }
  },
};

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'jarvis-whatsapp-'));
  tokenFile = join(directory, 'token.txt');
  await writeFile(tokenFile, TOKEN, { encoding: 'utf8', mode: 0o600 });
  logEntries = [];
  server = createServer((req, res) => {
    Promise.resolve(handleJarvisWhatsAppApiRoute(req, res, {
      getOrCreateProviderRouter: () => router,
      tokenFilePath: tokenFile,
      logger: {
        info: (...args) => logEntries.push(['info', ...args]),
        warn: (...args) => logEntries.push(['warn', ...args]),
      },
    })).then((handled) => {
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    }).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  endpoint = 'http://127.0.0.1:' + server.address().port + PATH;
});

after(async () => {
  if (server) await new Promise((resolve) => server.close(resolve));
  if (directory) await rm(directory, { recursive: true, force: true });
});

test('requires an authenticated loopback request', async () => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'Olá' }] }),
  });
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: 'unauthorized' });
});

test('returns an OpenAI-compatible completion and forwards only backend tools', async () => {
  const body = {
    model: 'jarvis-free-brain',
    messages: [
      { role: 'system', content: 'Contexto comercial validado pelo backend.' },
      { role: 'user', content: 'Quanto custa o Treino Essencial?' },
    ],
    tools: [{
      type: 'function',
      function: {
        name: 'lookup_product',
        description: 'Consulta o catálogo oficial.',
        parameters: {
          type: 'object',
          properties: { productCode: { type: 'string' } },
          required: ['productCode'],
          additionalProperties: false,
        },
      },
    }],
  };
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.object, 'chat.completion');
  assert.equal(result.model, 'jarvis-free-brain');
  assert.equal(result.choices[0].message.content, 'Posso ajudar com o Treino Essencial.');
  assert.equal(result.choices[0].finish_reason, 'tool_calls');
  assert.equal(result.choices[0].message.tool_calls[0].function.name, 'lookup_product');
  assert.deepEqual(
    JSON.parse(result.choices[0].message.tool_calls[0].function.arguments),
    { productCode: 'TREINO-ESSENCIAL' },
  );
  assert.equal(result.jarvis.freeOnly, true);
  assert.deepEqual(
    lastRouterParams.messages.map((message) => message.role),
    ['user'],
  );
  assert.match(lastRouterParams.systemPrompt, /Contexto comercial validado pelo backend/);
  assert.match(lastRouterParams.systemPrompt, /Não diagnostique dores ou lesões/);
  assert.equal(lastRouterParams.tools[0].name, 'lookup_product');
  assert.equal(logEntries.some(([level]) => level === 'info'), true);
});

test('normalizes assistant tool calls and tool results for all free providers', async () => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messages: [
        { role: 'system', content: 'Use the official catalog.' },
        { role: 'user', content: 'What does it cost?' },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_catalog_01',
            type: 'function',
            function: {
              name: 'lookup_product',
              arguments: '{"productCode":"TREINO-ESSENCIAL"}',
            },
          }],
        },
        {
          role: 'tool',
          tool_call_id: 'call_catalog_01',
          content: '{"price":"27.90","currency":"BRL"}',
        },
        { role: 'user', content: 'Explain the result.' },
      ],
      tools: [{
        type: 'function',
        function: {
          name: 'lookup_product',
          description: 'Consulta catálogo.',
          parameters: { type: 'object', properties: {} },
        },
      }],
    }),
  });

  assert.equal(response.status, 200);
  assert.equal(lastRouterParams.messages[1].role, 'assistant');
  assert.equal(lastRouterParams.messages[1].content, '');
  assert.equal(lastRouterParams.messages[1].tool_calls[0].function.name, 'lookup_product');
  assert.equal(lastRouterParams.messages[1].toolCalls[0].name, 'lookup_product');
  assert.equal(lastRouterParams.messages[2].role, 'tool');
  assert.equal(lastRouterParams.messages[2].name, 'lookup_product');
  assert.equal(lastRouterParams.messages[2].tool_call_id, 'call_catalog_01');
  assert.equal(lastRouterParams.messages[2].toolCallId, 'call_catalog_01');
});
test('rejects unknown tool calls returned by the model', async () => {
  const badRouter = {
    async *chatStream() {
      yield {
        type: 'tool_call',
        id: 'call_unknown',
        name: 'delete_customer',
        arguments: {},
      };
    },
  };
  const badServer = createServer((req, res) => {
    void handleJarvisWhatsAppApiRoute(req, res, {
      getOrCreateProviderRouter: () => badRouter,
      tokenFilePath: tokenFile,
      logger: { info() {}, warn() {} },
    });
  });
  await new Promise((resolve) => badServer.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(
      'http://127.0.0.1:' + badServer.address().port + PATH,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + TOKEN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'execute' }],
          tools: [{
            type: 'function',
            function: {
              name: 'lookup_product',
              description: 'Consulta catálogo.',
              parameters: { type: 'object', properties: {} },
            },
          }],
        }),
      },
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'jarvis_provider_unavailable' });
  } finally {
    await new Promise((resolve) => badServer.close(resolve));
  }
});

test('rejects malformed tool schemas before invoking the model', async () => {
  lastRouterParams = null;
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'Olá' }],
      tools: [{
        type: 'function',
        function: { name: 'bad tool name', description: 'x', parameters: { type: 'object' } },
      }],
    }),
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'invalid_tool_definition' });
  assert.equal(lastRouterParams, null);
});

test('rejects an oversized request body', async () => {
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + TOKEN,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      messages: [{ role: 'user', content: 'x'.repeat(50 * 1024) }],
    }),
  });
  assert.equal(response.status, 413);
});

test('returns a safe 503 when the credential file is absent', async () => {
  const noTokenServer = createServer((req, res) => {
    void handleJarvisWhatsAppApiRoute(req, res, {
      getOrCreateProviderRouter: () => router,
      tokenFilePath: join(directory, 'missing-token.txt'),
      logger: { info() {}, warn() {} },
    });
  });
  await new Promise((resolve) => noTokenServer.listen(0, '127.0.0.1', resolve));
  try {
    const response = await fetch(
      'http://127.0.0.1:' + noTokenServer.address().port + PATH,
      {
        method: 'POST',
        headers: {
          authorization: 'Bearer ' + TOKEN,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ messages: [{ role: 'user', content: 'Olá' }] }),
      },
    );
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'whatsapp_adapter_not_configured' });
  } finally {
    await new Promise((resolve) => noTokenServer.close(resolve));
  }
});