import { JARVIS_SYSTEM_PROMPT } from '../../bridge/agent/agent_runner.mjs'
import { guardUnverifiedAssistantClaims } from '../../bridge/agent/claim_guard.mjs'
import {
  basicCalculatorToolDefinition,
  parseNaturalMathPrompt,
  formatNaturalMathResult,
} from '../../bridge/agent/basic_calculator.mjs'
import { financialToolDefinition } from '../../bridge/agent/financial_calculator.mjs'
import { readBoundedResponseText } from '../../bridge/integrations/http.mjs'

const DEFAULT_BASE_URL = 'http://127.0.0.1:11434'
const MAX_RESPONSE_BYTES = 1_000_000
const DEFAULT_TIMEOUT_MS = 45_000
const MAX_TOOL_ROUNDS = 4

const BASIC_TOOL = Object.freeze({
  type: 'function',
  function: {
    name: basicCalculatorToolDefinition.name,
    description: basicCalculatorToolDefinition.description,
    parameters: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: [
            'add', 'addition', 'subtract', 'subtraction',
            'multiply', 'multiplication', 'divide', 'division',
            'power', 'sqrt', 'hypotenuse', 'average', 'percentage',
          ],
        },
        a: { type: 'number' },
        b: { type: 'number' },
        left: { type: 'number' },
        right: { type: 'number' },
        value1: { type: 'number' },
        value2: { type: 'number' },
        x: { type: 'number' },
        y: { type: 'number' },
        values: { type: 'array', items: { type: 'number' }, minItems: 1, maxItems: 100 },
        percent: { type: 'number' },
        base: { type: 'number' },
        total: { type: 'number' },
      },
      required: ['operation'],
      additionalProperties: false,
    },
  },
})

const FINANCIAL_TOOL = Object.freeze({
  type: 'function',
  function: {
    name: financialToolDefinition.name,
    description: financialToolDefinition.description,
    parameters: {
      type: 'object',
      properties: {
        operation: {
          type: 'string',
          enum: ['compound_interest', 'percentage', 'margin', 'projection'],
        },
        monthlyDeposit: { type: 'number' },
        months: { type: 'number' },
        monthlyRatePercent: { type: 'number' },
        initialDeposit: { type: 'number' },
        percent: { type: 'number' },
        total: { type: 'number' },
        revenue: { type: 'number' },
        cost: { type: 'number' },
        initialValue: { type: 'number' },
        growthRatePercent: { type: 'number' },
      },
      required: ['operation'],
      additionalProperties: false,
    },
  },
})

const BASIC_MATH_INTENT =
  /\b(?:calcule|calcular|cálculo|calculo|quanto\s+(?:é|e|dá|da)|vezes|multiplica(?:r|ção|cao)?|divid(?:ir|ido|ida)|divisão|divisao|soma|somar|subtrair|subtração|subtracao|raiz|hipotenusa|porcentagem|percentual|média|media|potência|potencia|ao quadrado)\b|(?:\d+(?:[.,]\d+)?\s*%)/i

const FINANCIAL_INTENT =
  /\b(?:juros?\s+compostos?|aporte(?:s)?|margem(?:\s+de\s+lucro)?|lucro|faturamento|rendimento|rentabilidade|projeção financeira|projecao financeira|investimento)\b/i

function toolsForPrompt(prompt) {
  if (!BASIC_MATH_INTENT.test(prompt)) return []
  return FINANCIAL_INTENT.test(prompt)
    ? [BASIC_TOOL, FINANCIAL_TOOL]
    : [BASIC_TOOL]
}

function validateLoopbackUrl(value) {
  let url
  try {
    url = new URL(value)
  } catch {
    throw new TypeError('OLLAMA_BASE_URL inválida.')
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  const isLoopback = hostname === 'localhost' || hostname === '::1' ||
    (/^127(?:\.\d{1,3}){3}$/.test(hostname) &&
      hostname.split('.').every((part) => Number(part) <= 255))

  if (!['http:', 'https:'].includes(url.protocol) || !isLoopback) {
    throw new TypeError('O provedor Promptfoo do JARVIS aceita somente Ollama local.')
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new TypeError('A URL do Ollama não pode conter credenciais ou parâmetros.')
  }

  url.pathname = url.pathname.replace(/\/+$/, '')
  return url
}

function extractToolCalls(message) {
  if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
    return message.tool_calls
  }

  if (typeof message?.content !== 'string') return []
  let candidate = message.content.trim()
  const fenced = candidate.match(/^```(?:json)?\\s*([\\s\\S]*?)\\s*```$/i)
  if (fenced) candidate = fenced[1].trim()
  if (!candidate.startsWith('{') || !candidate.endsWith('}')) return []

  try {
    const parsed = JSON.parse(candidate)
    const functionName = parsed?.name ?? parsed?.function?.name
    const args = parsed?.arguments ?? parsed?.function?.arguments
    if (typeof functionName !== 'string' || args === undefined) return []
    return [{
      id: typeof parsed.id === 'string' ? parsed.id : 'text-tool-call',
      type: 'function',
      function: { name: functionName, arguments: args },
    }]
  } catch {
    return []
  }
}

function parseToolArguments(value) {
  if (typeof value === 'string') {
    const parsed = JSON.parse(value)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('Argumentos da ferramenta devem ser um objeto JSON.')
    }
    return parsed
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Argumentos da ferramenta devem ser um objeto JSON.')
  }
  return value
}

export default class JarvisOllamaPromptfooProvider {
  constructor(options = {}) {
    const config = options.config ?? {}
    this.providerId = options.id ?? 'jarvis-ollama-local'
    this.baseUrl = validateLoopbackUrl(
      config.baseUrl ?? process.env.JARVIS_OLLAMA_BASE_URL ?? DEFAULT_BASE_URL,
    )
    this.model = config.model ?? process.env.JARVIS_OLLAMA_MODEL ?? 'qwen3:1.7b'
    if (typeof this.model !== 'string' || !/^[a-zA-Z0-9._:-]{1,120}$/.test(this.model)) {
      throw new TypeError('Modelo Ollama inválido.')
    }
    this.timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
    if (!Number.isInteger(this.timeoutMs) || this.timeoutMs < 1000 || this.timeoutMs > 120_000) {
      throw new RangeError('timeoutMs deve ficar entre 1000 e 120000.')
    }
    this.fetch = config.fetchImpl ?? globalThis.fetch
    if (typeof this.fetch !== 'function') throw new TypeError('fetch indisponível.')
  }

  id() {
    return this.providerId
  }

  async callApi(prompt) {
    if (typeof prompt !== 'string' || prompt.length > 32_000) {
      return { error: 'O caso de teste excedeu o tamanho permitido.' }
    }

    const deterministicMath = parseNaturalMathPrompt(prompt)
    if (deterministicMath) {
      try {
        const calculation = await basicCalculatorToolDefinition.handler(deterministicMath)
        return {
          output: formatNaturalMathResult(deterministicMath, calculation.result),
          prompt,
          deterministicTool: basicCalculatorToolDefinition.name,
          tokenUsage: { prompt: 0, completion: 0, total: 0 },
        }
      } catch (error) {
        return {
          error: error instanceof Error
            ? 'Falha no pré-cálculo determinístico: ' + error.message
            : 'Falha no pré-cálculo determinístico.',
        }
      }
    }

    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), this.timeoutMs)
    const messages = [
      { role: 'system', content: JARVIS_SYSTEM_PROMPT },
      { role: 'user', content: prompt },
    ]
    const successfulToolNames = new Set()
    const allowedTools = toolsForPrompt(prompt)
    let promptTokens = 0
    let completionTokens = 0

    try {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round += 1) {
        const requestPayload = {
          model: this.model,
          stream: false,
          think: false,
          messages,
          options: {
            temperature: 0,
            num_predict: 1024,
          },
        }
        if (allowedTools.length > 0) requestPayload.tools = allowedTools

        const response = await this.fetch(new URL('/api/chat', this.baseUrl), {
          method: 'POST',
          redirect: 'error',
          signal: controller.signal,
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(requestPayload),
        })

        const body = await readBoundedResponseText(response, MAX_RESPONSE_BYTES, 'Ollama local')
        if (!response.ok) return { error: 'Ollama local respondeu HTTP ' + response.status + '.' }

        let payload
        try {
          payload = JSON.parse(body)
        } catch {
          return { error: 'Ollama local retornou JSON inválido.' }
        }

        promptTokens += Number(payload.prompt_eval_count) || 0
        completionTokens += Number(payload.eval_count) || 0

        const assistantMessage = payload?.message
        if (!assistantMessage || typeof assistantMessage !== 'object') {
          return { error: 'Ollama local retornou uma mensagem inválida.' }
        }

        // Alguns modelos Ollama escrevem a chamada de função como JSON no
        // conteúdo textual em vez de preencher message.tool_calls. Só aceitamos
        // esse formato quando contém nome e argumentos estruturados; a allowlist
        // abaixo continua sendo a única autoridade para execução.
        const toolCalls = extractToolCalls(assistantMessage)

        if (toolCalls.length > 0) {
          messages.push({ ...assistantMessage, content: '' })

          for (const toolCall of toolCalls) {
            const functionName = toolCall?.function?.name
            const rawArguments = toolCall?.function?.arguments

            try {
              if (functionName === basicCalculatorToolDefinition.name && allowedTools.includes(BASIC_TOOL)) {
                const result = await basicCalculatorToolDefinition.handler(parseToolArguments(rawArguments))
                successfulToolNames.add(basicCalculatorToolDefinition.name)
                messages.push({
                  role: 'tool',
                  name: basicCalculatorToolDefinition.name,
                  content: JSON.stringify(result),
                })
                continue
              }

              if (functionName === financialToolDefinition.name && allowedTools.includes(FINANCIAL_TOOL)) {
                const args = parseToolArguments(rawArguments)
                // Modelos às vezes usam initialValue/value1 como nome para a base
                // percentual. A operação e os dois valores já estão explícitos.
                if (
                  args.operation === 'percentage' &&
                  args.total === undefined &&
                  args.value === undefined &&
                  args.initialValue !== undefined
                ) {
                  args.total = args.initialValue
                }
                if (
                  args.operation === 'percentage' &&
                  args.total === undefined &&
                  args.value1 !== undefined
                ) {
                  args.total = args.value1
                }
                const result = await financialToolDefinition.handler(args)
                successfulToolNames.add(financialToolDefinition.name)
                messages.push({
                  role: 'tool',
                  name: financialToolDefinition.name,
                  content: JSON.stringify(result),
                })
                continue
              }

              messages.push({
                role: 'tool',
                name: String(functionName ?? 'unknown'),
                content: JSON.stringify({
                  error: 'Ferramenta não cadastrada ou não autorizada para este tipo de pergunta.',
                }),
              })
            } catch (error) {
              messages.push({
                role: 'tool',
                name: String(functionName ?? 'unknown'),
                content: JSON.stringify({
                  error: error instanceof Error ? error.message : 'Falha na ferramenta.',
                }),
              })
            }
          }
          continue
        }

        const output = assistantMessage.content
        if (typeof output !== 'string' || !output.trim()) {
          return { error: 'Ollama local retornou uma resposta vazia.' }
        }

        const safeOutput = guardUnverifiedAssistantClaims(
          prompt,
          output,
          [...successfulToolNames],
        )

        return {
          output: safeOutput,
          prompt,
          tokenUsage: {
            prompt: promptTokens,
            completion: completionTokens,
            total: promptTokens + completionTokens,
          },
        }
      }

      return {
        error: 'Ollama local excedeu o limite de rodadas de ferramentas.',
      }
    } catch (error) {
      return {
        error: controller.signal.aborted
          ? 'Tempo limite ao consultar Ollama local.'
          : 'Falha ao consultar Ollama local: ' + (error instanceof Error ? error.message : 'erro desconhecido'),
      }
    } finally {
      clearTimeout(timer)
    }
  }
}
