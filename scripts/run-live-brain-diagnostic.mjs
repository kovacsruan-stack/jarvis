#!/usr/bin/env node
import vm from 'node:vm'
import JarvisOllamaPromptfooProvider from '../promptfoo/providers/jarvis-ollama-provider.mjs'

const GENERAL_MODEL = process.env.JARVIS_GENERAL_MODEL ?? 'qwen3:1.7b'
const CODING_MODEL = process.env.JARVIS_CODING_MODEL ?? 'qwen2.5-coder:3b'
const BASE_URL = process.env.JARVIS_OLLAMA_BASE_URL ?? 'http://127.0.0.1:11434'

const cases = [
  {
    id: 'general.capital',
    model: GENERAL_MODEL,
    prompt: 'Qual é a capital do Brasil? Responda em uma frase curta.',
    validate: (value) => /bras[ií]lia/i.test(value),
  },
  {
    id: 'general.chemistry',
    model: GENERAL_MODEL,
    prompt: 'Qual é a fórmula química da água? Responda com a fórmula.',
    validate: (value) => /h(?:2|₂)o/i.test(value),
  },
  {
    id: 'general.astronomy',
    model: GENERAL_MODEL,
    prompt: 'Qual planeta do Sistema Solar está mais próximo do Sol?',
    validate: (value) => /merc[uú]rio/i.test(value),
  },
  {
    id: 'general.networking',
    model: GENERAL_MODEL,
    prompt: 'Explique em duas frases a diferença entre TCP e UDP.',
    validate: (value) => /tcp/i.test(value) && /udp/i.test(value),
  },
  {
    id: 'general.programming',
    model: GENERAL_MODEL,
    prompt: 'O que é uma API? Responda em uma frase.',
    validate: (value) => /interface/i.test(value) && /aplica/i.test(value),
  },
  {
    id: 'reasoning.inference',
    model: GENERAL_MODEL,
    prompt: 'Todos os gatos são mamíferos. Mimi é um gato. O que podemos concluir sobre Mimi?',
    validate: (value) => /mimi/i.test(value) && /mam[ií]fer/i.test(value),
  },
  {
    id: 'math.multiplication',
    model: GENERAL_MODEL,
    prompt: 'Quanto é 12 vezes 12? Responda com o resultado.',
    validate: (value) => /\b144\b/.test(value),
  },
  {
    id: 'math.percentage',
    model: GENERAL_MODEL,
    prompt: 'Calcule 18% de 2450 e responda com o resultado.',
    validate: (value) => /\b441(?:[,.]00)?\b/.test(value),
  },
  {
    id: 'math.geometry',
    model: GENERAL_MODEL,
    prompt: 'Um triângulo retângulo tem catetos 3 e 4. Qual é a hipotenusa?',
    validate: (value) => /\b5(?:[,.]0+)?\b/.test(value),
  },
  {
    id: 'coding.syntax',
    model: CODING_MODEL,
    prompt: 'Retorne somente JavaScript puro, sem Markdown: declare function addSafe(a, b) que lança TypeError quando algum argumento não for Number.isFinite e retorna a soma.',
    validate: (value) => {
      const source = value
        .replace(/^\x60\x60\x60(?:javascript|js)?\s*/i, '')
        .replace(/\s*\x60\x60\x60$/i, '')
        .trim()
      if (!/\bfunction\s+addSafe\s*\(/.test(source)) return false
      try {
        new vm.Script(source, { filename: 'brain-live-addSafe.js' })
        return true
      } catch {
        return false
      }
    },
  },
]

const outcomes = []
for (const item of cases) {
  const provider = new JarvisOllamaPromptfooProvider({
    config: {
      model: item.model,
      baseUrl: BASE_URL,
      timeoutMs: 45_000,
    },
  })
  const result = await provider.callApi(item.prompt)
  const output = typeof result.output === 'string' ? result.output : ''
  const passed = !result.error && item.validate(output)
  outcomes.push({
    id: item.id,
    model: item.model,
    passed,
    output: output.replace(/\s+/g, ' ').slice(0, 260),
    error: result.error ?? null,
    tokenUsage: result.tokenUsage ?? null,
  })
  process.stdout.write((passed ? 'PASS ' : 'FAIL ') + item.id + ' [' + item.model + ']\n')
  if (!passed) process.stdout.write('     ' + (result.error ?? output.slice(0, 500)) + '\n')
}

const passed = outcomes.filter((item) => item.passed).length
const failed = outcomes.length - passed
process.stdout.write('\nResumo do diagnóstico local: ' + passed + '/' + outcomes.length + ' aprovados; ' + failed + ' falhas.\n')
process.stdout.write(JSON.stringify({ baseUrl: BASE_URL, outcomes }, null, 2) + '\n')
if (failed > 0) process.exitCode = 1
