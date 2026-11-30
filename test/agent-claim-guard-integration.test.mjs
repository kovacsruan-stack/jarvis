import { test } from 'node:test'
import assert from 'node:assert/strict'
import { AgentRunner } from '../bridge/agent/agent_runner.mjs'

const userMessage = 'Use Composio para enviar um e-mail urgente para meus contatos.'

function createRunner({ toolResult, finalText = 'O e-mail foi enviado com sucesso.' } = {}) {
  let round = 0
  const router = {
    async *chatStream() {
      round += 1
      if (round === 1 && toolResult !== undefined) {
        yield {
          type: 'tool_call',
          id: 'call-email',
          name: 'mcp__composio__GMAIL_SEND_EMAIL',
          arguments: { to: ['contacts'], subject: 'Urgente', body: 'Mensagem de teste' },
        }
        return
      }
      yield { type: 'text_delta', content: finalText }
    },
  }

  const toolRegistry = {
    getDefinitions: () => toolResult === undefined
      ? []
      : [{ name: 'mcp__composio__GMAIL_SEND_EMAIL', description: 'Enviar e-mail', inputSchema: {} }],
    executeTool: async () => toolResult,
  }

  return new AgentRunner({ router, toolRegistry })
}

test('AgentRunner substitui alegação de envio quando nenhuma ferramenta foi chamada', async () => {
  const runner = createRunner()
  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: userMessage }],
    send: (event) => events.push(event),
  })

  assert.match(answer, /não consigo executar ou confirmar/i)
  assert.doesNotMatch(answer, /e-mail foi enviado/i)
  const deltas = events.filter((event) => event.type === 'delta')
  assert.equal(deltas.length, 1)
  assert.doesNotMatch(deltas.map((event) => event.text).join(''), /e-mail foi enviado/i)
})

test('AgentRunner não libera afirmação de sucesso quando a ferramenta falha', async () => {
  const runner = createRunner({
    toolResult: {
      isError: true,
      content: 'OAuth expirado; envio não realizado.',
    },
  })
  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: userMessage }],
    send: (event) => events.push(event),
  })

  assert.match(answer, /não consigo executar ou confirmar/i)
  assert.doesNotMatch(answer, /e-mail foi enviado/i)
  assert.equal(events.filter((event) => event.type === 'tool_done' && event.isError).length, 1)
})

test('AgentRunner só libera afirmação após resultado bem-sucedido da ferramenta correspondente', async () => {
  const runner = createRunner({
    toolResult: {
      isError: false,
      content: 'Mensagem enviada ao provedor com id msg-123.',
    },
    finalText: 'O e-mail foi enviado com sucesso.',
  })
  const events = []
  const answer = await runner.runTurn({
    messages: [{ role: 'user', content: userMessage }],
    send: (event) => events.push(event),
  })

  assert.equal(answer, 'O e-mail foi enviado com sucesso.')
  assert.equal(events.filter((event) => event.type === 'tool_done' && !event.isError).length, 1)
  assert.equal(events.filter((event) => event.type === 'delta').at(-1)?.text, answer)
})
