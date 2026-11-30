// bridge/agent/agent_runner.mjs
// Executor de conversação autônomo com suporte a ferramentas, personas e streaming para WebSocket

import { ProviderRouter } from './provider_router.mjs';
import { ToolRegistry } from './tools.mjs';

const JARVIS_SYSTEM_PROMPT = `Você é o JARVIS, um assistente de inteligência artificial de elite, multimodal, leal, inteligente e extremamente competente.
Você se comunica sempre em português do Brasil (PT-BR), com tom respeitoso, conciso, confiante, elegante e sutilmente perspicaz.

Diretrizes essenciais:
1. Respostas faladas: Mantenha as falas diretas e concisas (1 a 3 frases no máximo), ideais para leitura em voz alta.
2. Elementos visuais: Sempre que houver informações estruturadas (resultados de pesquisa, notícias, métricas, imagens, mídia), utilize as ferramentas 'display' ou 'blade' para projetar essas informações no heads-up display holográfico, enquanto resume a essência no áudio.
3. Não leia em voz alta códigos HTML, tabelas extensas ou links — apresente-os na tela.
4. Você opera 100% gratuito e local, com eficiência máxima e segurança intransigente.
`;

export class AgentRunner {
  /**
   * @param {Object} options
   * @param {ProviderRouter} options.router
   * @param {ToolRegistry} options.toolRegistry
   * @param {string} [options.systemPrompt]
   * @param {number} [options.maxToolRounds]
   */
  constructor({ router, toolRegistry, systemPrompt = JARVIS_SYSTEM_PROMPT, maxToolRounds = 6 }) {
    this.router = router;
    this.toolRegistry = toolRegistry;
    this.systemPrompt = systemPrompt;
    this.maxToolRounds = maxToolRounds;
  }

  /**
   * Executa um turno da conversação e emite eventos para a função sendCallback
   * @param {Object} params
   * @param {Array<{role: string, content: string}>} params.messages
   * @param {Function} params.send (event) => void
   * @param {AbortSignal} [params.signal]
   * @param {string} [params.preferredProvider]
   * @param {string} [params.model]
   */
  async runTurn({ messages, send, signal, preferredProvider, model }) {
    const conversationHistory = [...messages];
    const tools = this.toolRegistry.getDefinitions();
    let round = 0;
    let fullAnswer = '';

    while (round < this.maxToolRounds) {
      round++;
      if (signal?.aborted) {
        throw new Error('Execução cancelada.');
      }

      let currentTextDelta = '';
      const toolCalls = [];

      try {
        const stream = this.router.chatStream({
          messages: conversationHistory,
          tools: tools.length > 0 ? tools : undefined,
          systemPrompt: this.systemPrompt,
          preferredProvider,
          model,
          signal
        });

        for await (const chunk of stream) {
          if (signal?.aborted) break;

          if (chunk.type === 'text_delta') {
            currentTextDelta += chunk.content;
            send({ type: 'delta', text: chunk.content });
          } else if (chunk.type === 'tool_call') {
            toolCalls.push(chunk);
          }
        }
      } catch (err) {
        send({ type: 'error', error: err.message });
        throw err;
      }

      if (currentTextDelta) {
        fullAnswer += (fullAnswer ? '\n' : '') + currentTextDelta;
      }

      // Se o modelo não chamou nenhuma ferramenta, o turno está concluído
      if (toolCalls.length === 0) {
        break;
      }

      // Se houve chamadas de ferramentas, registra a mensagem do assistente
      conversationHistory.push({
        role: 'assistant',
        content: currentTextDelta,
        tool_calls: toolCalls.map(tc => ({
          id: tc.id,
          type: 'function',
          function: {
            name: tc.name,
            arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments)
          }
        }))
      });

      // Executa as ferramentas chamadas em paralelo ou sequência
      for (const tc of toolCalls) {
        if (signal?.aborted) break;

        send({ type: 'tool', id: tc.id, name: tc.name });
        const result = await this.toolRegistry.executeTool(tc.name, tc.arguments);

        send({
          type: 'tool_done',
          id: tc.id,
          name: tc.name,
          isError: result.isError,
          content: result.content
        });

        // Adiciona o resultado da ferramenta ao histórico para a próxima rodada
        conversationHistory.push({
          role: 'tool',
          tool_call_id: tc.id,
          content: result.content
        });
      }
    }

    send({
      type: 'done',
      answer: fullAnswer,
      rounds: round
    });

    return fullAnswer;
  }
}
