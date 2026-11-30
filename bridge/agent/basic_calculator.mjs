import { z } from 'zod'

const MAX_OPERAND_ABS = 1_000_000_000_000
const MAX_RESULT_ABS = 1_000_000_000_000_000
const MAX_VALUES = 100

const OPERATION_ALIASES = Object.freeze({
  addition: 'add',
  sum: 'add',
  subtraction: 'subtract',
  sub: 'subtract',
  multiplication: 'multiply',
  product: 'multiply',
  division: 'divide',
  quotient: 'divide',
  exponent: 'power',
  square_root: 'sqrt',
  square_root_of: 'sqrt',
  pythagorean_hypotenuse: 'hypotenuse',
  pythagoras: 'hypotenuse',
  percent_of: 'percentage',
})

function finiteOperand(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(name + ' deve ser um número finito.')
  }
  if (Math.abs(value) > MAX_OPERAND_ABS) {
    throw new RangeError(name + ' excede o limite numérico permitido.')
  }
  return value
}

function normalizeOperation(value) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError('Informe a operação matemática.')
  }
  const operation = value.trim().toLowerCase().replace(/[\s-]+/g, '_')
  return OPERATION_ALIASES[operation] ?? operation
}

function normalizeOperands(args) {
  const first = args.a ?? args.left ?? args.value1 ?? args.x
  const second = args.b ?? args.right ?? args.value2 ?? args.y

  if (Array.isArray(args.values)) {
    if (args.values.length < 1 || args.values.length > MAX_VALUES) {
      throw new RangeError('values deve conter de 1 a ' + MAX_VALUES + ' números.')
    }
    return args.values.map((value, index) => finiteOperand(value, 'values[' + index + ']'))
  }

  const values = []
  if (first !== undefined) values.push(finiteOperand(first, 'a'))
  if (second !== undefined) values.push(finiteOperand(second, 'b'))
  return values
}

function boundedResult(value) {
  if (!Number.isFinite(value) || Math.abs(value) > MAX_RESULT_ABS) {
    throw new RangeError('O resultado excede o intervalo numérico suportado.')
  }
  return Object.is(value, -0) ? 0 : value
}

export function calculateBasicMath(args = {}) {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    throw new TypeError('Os argumentos da calculadora devem formar um objeto.')
  }

  const operation = normalizeOperation(args.operation)
  const operands = normalizeOperands(args)
  let result

  switch (operation) {
    case 'add':
      if (operands.length < 2) throw new TypeError('add exige pelo menos dois números.')
      result = operands.reduce((total, value) => total + value, 0)
      break
    case 'subtract':
      if (operands.length !== 2) throw new TypeError('subtract exige exatamente dois números.')
      result = operands[0] - operands[1]
      break
    case 'multiply':
      if (operands.length < 2) throw new TypeError('multiply exige pelo menos dois números.')
      result = operands.reduce((total, value) => total * value, 1)
      break
    case 'divide':
      if (operands.length !== 2) throw new TypeError('divide exige exatamente dois números.')
      if (operands[1] === 0) throw new RangeError('Divisão por zero não é permitida.')
      result = operands[0] / operands[1]
      break
    case 'power': {
      if (operands.length !== 2) throw new TypeError('power exige base e expoente.')
      if (Math.abs(operands[1]) > 16) throw new RangeError('O expoente deve ficar entre -16 e 16.')
      result = operands[0] ** operands[1]
      break
    }
    case 'sqrt':
      if (operands.length !== 1) throw new TypeError('sqrt exige exatamente um número.')
      if (operands[0] < 0) throw new RangeError('Não existe raiz quadrada real para um número negativo.')
      result = Math.sqrt(operands[0])
      break
    case 'hypotenuse':
      if (operands.length !== 2) throw new TypeError('hypotenuse exige os dois catetos.')
      result = Math.hypot(operands[0], operands[1])
      break
    case 'average':
      if (operands.length < 1) throw new TypeError('average exige pelo menos um número.')
      result = operands.reduce((total, value) => total + value, 0) / operands.length
      break
    case 'percentage': {
      const percent = finiteOperand(args.percent ?? operands[0], 'percent')
      const base = finiteOperand(args.base ?? args.total ?? operands[1], 'base')
      if (args.percent === undefined && operands.length !== 2) {
        throw new TypeError('percentage exige percent e base.')
      }
      result = (percent / 100) * base
      break
    }
    default:
      throw new TypeError('Operação matemática não suportada: ' + operation)
  }

  return {
    operation,
    operands,
    result: boundedResult(result),
  }
}

export const basicCalculatorToolDefinition = {
  name: 'basic_calculator',
  description:
    'Calculadora matemática determinística. Operações: add, subtract, multiply, divide, power, sqrt, hypotenuse, average e percentage. Use a, b ou values; para percentage use percent e base. Não invente operações.',
  inputSchema: z.object({
    operation: z.string().min(1).max(40),
    a: z.number().optional(),
    b: z.number().optional(),
    left: z.number().optional(),
    right: z.number().optional(),
    value1: z.number().optional(),
    value2: z.number().optional(),
    x: z.number().optional(),
    y: z.number().optional(),
    values: z.array(z.number()).min(1).max(MAX_VALUES).optional(),
    percent: z.number().optional(),
    base: z.number().optional(),
    total: z.number().optional(),
  }),
  handler: async (rawArgs) => {
    const args = typeof rawArgs === 'string' ? JSON.parse(rawArgs) : rawArgs
    return calculateBasicMath(args)
  },
}


function parseLocalizedNumber(token) {
  if (typeof token !== 'string' || !token.trim()) return null
  let value = token.trim().replace(/^\s*r\$\s*/i, '').replace(/[.,]$/, '')
  if (value.includes(',')) {
    value = value.replace(/\./g, '').replace(',', '.')
  } else if (/^-?\d{1,3}(?:\.\d{3})+$/.test(value)) {
    value = value.replace(/\./g, '')
  }
  const parsed = Number(value)
  return Number.isFinite(parsed) && Math.abs(parsed) <= MAX_OPERAND_ABS ? parsed : null
}

/**
 * Parses only small, explicit arithmetic expressions in natural language.
 * Complex word problems are intentionally left to the reasoning model.
 */
export function parseNaturalMathPrompt(prompt) {
  if (typeof prompt !== 'string' || prompt.length > 2_000) return null
  const text = prompt
    .normalize('NFKC')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()

  let match = text.match(/(-?\d[\d.,]*)\s*(?:%|por\s+cento)\s*(?:de|do|da|em)\s*(?:r\$\s*)?(-?\d[\d.,]*)/i)
  if (match) {
    const percent = parseLocalizedNumber(match[1])
    const base = parseLocalizedNumber(match[2])
    return percent === null || base === null ? null : { operation: 'percentage', percent, base }
  }

  match = text.match(/(?:tri[aâ]ngulo\s+ret[aâ]ngulo[\s\S]{0,80}?)?catetos?\s+(-?\d[\d.,]*)\s+e\s+(-?\d[\d.,]*)/i)
  if (match && /hipotenusa|catetos?/i.test(text)) {
    const a = parseLocalizedNumber(match[1])
    const b = parseLocalizedNumber(match[2])
    return a === null || b === null ? null : { operation: 'hypotenuse', a, b }
  }

  const binaryPatterns = [
    { operation: 'multiply', pattern: /(-?\d[\d.,]*)\s*(?:vezes|multiplicado\s+por|[×*]|\bx\b)\s*(-?\d[\d.,]*)/i },
    { operation: 'divide', pattern: /(-?\d[\d.,]*)\s*(?:dividido\s+por|dividida\s+por|÷|\/)\s*(-?\d[\d.,]*)/i },
    { operation: 'add', pattern: /(-?\d[\d.,]*)\s*(?:mais|\+)\s*(-?\d[\d.,]*)/i },
    { operation: 'subtract', pattern: /(-?\d[\d.,]*)\s*(?:menos|−)\s*(-?\d[\d.,]*)/i },
    { operation: 'power', pattern: /(-?\d[\d.,]*)\s*(?:elevado\s+a|ao\s+quadrado|\^)\s*(-?\d[\d.,]*)/i },
  ]

  for (const candidate of binaryPatterns) {
    match = text.match(candidate.pattern)
    if (!match) continue
    const a = parseLocalizedNumber(match[1])
    const b = parseLocalizedNumber(match[2])
    if (a === null || b === null) return null
    return { operation: candidate.operation, a, b }
  }

  match = text.match(/raiz\s+quadrada\s+de\s+(-?\d[\d.,]*)/i)
  if (match) {
    const a = parseLocalizedNumber(match[1])
    return a === null ? null : { operation: 'sqrt', a }
  }

  return null
}

export function formatNaturalMathResult(args, result) {
  const format = (value) => new Intl.NumberFormat('pt-BR', {
    maximumFractionDigits: 10,
  }).format(value)

  switch (args.operation) {
    case 'percentage':
      return format(args.percent) + '% de ' + format(args.base) + ' = ' + format(result) + '.'
    case 'hypotenuse':
      return 'Pelo teorema de Pitágoras, a hipotenusa é ' + format(result) + '.'
    case 'multiply':
      return format(args.a) + ' × ' + format(args.b) + ' = ' + format(result) + '.'
    case 'divide':
      return format(args.a) + ' ÷ ' + format(args.b) + ' = ' + format(result) + '.'
    case 'add':
      return format(args.a) + ' + ' + format(args.b) + ' = ' + format(result) + '.'
    case 'subtract':
      return format(args.a) + ' − ' + format(args.b) + ' = ' + format(result) + '.'
    case 'power':
      return format(args.a) + ' elevado a ' + format(args.b) + ' = ' + format(result) + '.'
    case 'sqrt':
      return 'A raiz quadrada de ' + format(args.a) + ' é ' + format(result) + '.'
    default:
      return 'O resultado é ' + format(result) + '.'
  }
}
