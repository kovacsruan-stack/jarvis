import os from 'node:os'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { statfs } from 'node:fs/promises'
import { z } from 'zod'

const execFileAsync = promisify(execFile)

const MAX_TEXT_LENGTH = 20_000
const MAX_RESPONSE_BYTES = 1_000_000

const UNIT_TABLE = Object.freeze({
  length: Object.freeze({
    m: 1,
    km: 1_000,
    cm: 0.01,
    mm: 0.001,
    mi: 1609.344,
    ft: 0.3048,
    in: 0.0254,
  }),
  mass: Object.freeze({
    kg: 1,
    g: 0.001,
    mg: 0.000001,
    lb: 0.45359237,
    oz: 0.028349523125,
  }),
  volume: Object.freeze({
    l: 1,
    ml: 0.001,
    m3: 1_000,
    gal_us: 3.785411784,
    cup_us: 0.2365882365,
  }),
  speed: Object.freeze({
    'm/s': 1,
    'km/h': 1 / 3.6,
    mph: 0.44704,
    knot: 0.514444444444,
  }),
  data: Object.freeze({
    B: 1,
    KB: 1_000,
    MB: 1_000_000,
    GB: 1_000_000_000,
    TB: 1_000_000_000_000,
    KiB: 1_024,
    MiB: 1_048_576,
    GiB: 1_073_741_824,
    TiB: 1_099_511_627_776,
  }),
})

const UNIT_ALIASES = Object.freeze({
  metro: 'm', metros: 'm', meter: 'm', meters: 'm',
  quilometro: 'km', quilometros: 'km', kilometer: 'km', kilometers: 'km',
  centimetro: 'cm', centimetros: 'cm',
  milimetro: 'mm', milimetros: 'mm',
  milha: 'mi', milhas: 'mi', mile: 'mi', miles: 'mi',
  pe: 'ft', pes: 'ft', foot: 'ft', feet: 'ft',
  polegada: 'in', polegadas: 'in', inch: 'in', inches: 'in',
  quilograma: 'kg', quilogramas: 'kg', quilo: 'kg', quilos: 'kg',
  grama: 'g', gramas: 'g',
  miligrama: 'mg', miligramas: 'mg',
  libra: 'lb', libras: 'lb',
  litro: 'l', litros: 'l',
  mililitro: 'ml', mililitros: 'ml',
  'metro cubico': 'm3',
  'galão': 'gal_us', galao: 'gal_us', gallons: 'gal_us',
  'copo americano': 'cup_us', cup: 'cup_us',
  'metros por segundo': 'm/s', 'quilometros por hora': 'km/h',
  'milhas por hora': 'mph', nos: 'knot',
  byte: 'B', bytes: 'B',
  kb: 'KB', mb: 'MB', gb: 'GB', tb: 'TB',
  kib: 'KiB', mib: 'MiB', gib: 'GiB', tib: 'TiB',
})

function normalizeUnit(unit) {
  const clean = String(unit ?? '').trim()
  return UNIT_ALIASES[clean.toLowerCase()] ?? clean
}

function finiteNumber(value, name) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new TypeError(name + ' deve ser um número finito.')
  }
  if (Math.abs(value) > 1e15) {
    throw new RangeError(name + ' excede o limite permitido.')
  }
  return value
}

function round(value, decimals = 8) {
  const factor = 10 ** decimals
  const result = Math.round((value + Number.EPSILON) * factor) / factor
  return Object.is(result, -0) ? 0 : result
}

function convertTemperature(value, from, to) {
  const toCelsius = {
    C: (input) => input,
    F: (input) => (input - 32) * 5 / 9,
    K: (input) => input - 273.15,
  }
  const fromCelsius = {
    C: (input) => input,
    F: (input) => input * 9 / 5 + 32,
    K: (input) => input + 273.15,
  }
  if (!toCelsius[from] || !fromCelsius[to]) {
    throw new RangeError('Temperatura aceita apenas C, F ou K.')
  }
  if (from === 'K' && value < 0) {
    throw new RangeError('Temperatura em Kelvin não pode ser negativa.')
  }
  const converted = fromCelsius[to](toCelsius[from](value))
  if (to === 'K' && converted < 0) {
    throw new RangeError('O resultado ficaria abaixo do zero absoluto.')
  }
  return round(converted, 6)
}

export function convertUnits({ category, value, from, to }) {
  const number = finiteNumber(value, 'value')
  const source = normalizeUnit(from)
  const target = normalizeUnit(to)

  if (category === 'temperature') {
    return {
      category,
      input: number,
      from: source,
      to: target,
      result: convertTemperature(number, source, target),
    }
  }

  const units = UNIT_TABLE[category]
  if (!units) throw new RangeError('Categoria de unidade não suportada.')
  if (!Object.hasOwn(units, source) || !Object.hasOwn(units, target)) {
    throw new RangeError('Unidade incompatível com a categoria ' + category + '.')
  }

  const result = (number * units[source]) / units[target]
  if (!Number.isFinite(result)) throw new RangeError('Resultado fora do intervalo suportado.')
  return { category, input: number, from: source, to: target, result: round(result, 8) }
}

function parseIsoDate(value, fieldName) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(fieldName + ' deve usar o formato YYYY-MM-DD.')
  }
  const date = new Date(value + 'T00:00:00.000Z')
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new RangeError(fieldName + ' não é uma data válida.')
  }
  return date
}

export function calculateDateDifference({ startDate, endDate }) {
  const start = parseIsoDate(startDate, 'startDate')
  const end = parseIsoDate(endDate, 'endDate')
  const milliseconds = end.getTime() - start.getTime()
  const days = Math.trunc(milliseconds / 86_400_000)
  return {
    startDate,
    endDate,
    days: Math.abs(days),
    signedDays: days,
    weeks: round(Math.abs(days) / 7, 2),
    direction: days === 0 ? 'same_day' : days > 0 ? 'forward' : 'backward',
  }
}

export function calculateDateOffset({ date, days }) {
  const original = parseIsoDate(date, 'date')
  if (!Number.isInteger(days) || Math.abs(days) > 36_500) {
    throw new RangeError('days deve ser um inteiro entre -36500 e 36500.')
  }
  original.setUTCDate(original.getUTCDate() + days)
  return { date, days, result: original.toISOString().slice(0, 10) }
}

export function analyzeText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    throw new TypeError('Informe um texto não vazio.')
  }
  if (text.length > MAX_TEXT_LENGTH) {
    throw new RangeError('O texto excede 20.000 caracteres.')
  }

  const words = text.match(/[\p{L}\p{N}]+(?:['’][\p{L}\p{N}]+)*/gu) ?? []
  const sentences = text
    .split(/[.!?]+(?:\s|$)/u)
    .map((part) => part.trim())
    .filter(Boolean)
  const paragraphs = text
    .split(/\r?\n\s*\r?\n/u)
    .map((part) => part.trim())
    .filter(Boolean)
  const uniqueWords = new Set(words.map((word) => word.toLocaleLowerCase('pt-BR')))

  return {
    characters: Array.from(text).length,
    charactersWithoutWhitespace: Array.from(text.replace(/\s/gu, '')).length,
    words: words.length,
    uniqueWords: uniqueWords.size,
    sentences: sentences.length,
    paragraphs: paragraphs.length || 1,
    averageWordsPerSentence: sentences.length ? round(words.length / sentences.length, 1) : 0,
    estimatedReadingMinutes: round(words.length / 200, 2),
  }
}

export function getCurrentDateTime(timeZone = 'America/Sao_Paulo') {
  if (typeof timeZone !== 'string' || timeZone.length > 80) {
    throw new TypeError('Fuso horário inválido.')
  }
  let formatter
  try {
    formatter = new Intl.DateTimeFormat('pt-BR', {
      timeZone,
      dateStyle: 'full',
      timeStyle: 'long',
    })
    formatter.format(new Date())
  } catch {
    throw new RangeError('Fuso horário IANA não reconhecido: ' + timeZone)
  }

  const now = new Date()
  return {
    isoUtc: now.toISOString(),
    local: formatter.format(now),
    timeZone,
    epochMilliseconds: now.getTime(),
  }
}

async function fetchJson(baseUrl, endpoint, fetchImpl, timeoutMs) {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetchImpl(new URL(endpoint, baseUrl), {
      method: 'GET',
      redirect: 'error',
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) throw new Error('HTTP_' + response.status)

    const contentLength = Number(response.headers.get('content-length') ?? 0)
    if (contentLength > MAX_RESPONSE_BYTES) throw new Error('RESPONSE_TOO_LARGE')

    const body = await response.text()
    if (Buffer.byteLength(body, 'utf8') > MAX_RESPONSE_BYTES) {
      throw new Error('RESPONSE_TOO_LARGE')
    }
    try {
      return JSON.parse(body)
    } catch {
      throw new Error('INVALID_JSON')
    }
  } catch (error) {
    if (controller.signal.aborted) throw new Error('TIMEOUT')
    throw error
  } finally {
    clearTimeout(timer)
  }
}

function localOllamaBaseUrl(value = process.env.JARVIS_OLLAMA_BASE_URL) {
  const baseUrl = new URL(value || 'http://127.0.0.1:11434')
  const host = baseUrl.hostname.toLowerCase().replace(/^\[|\]$/gu, '')
  const isLoopback =
    host === 'localhost' ||
    host === '::1' ||
    (/^127(?:\.\d{1,3}){3}$/u.test(host) && host.split('.').every((part) => Number(part) <= 255))

  if (!['http:', 'https:'].includes(baseUrl.protocol) || !isLoopback ||
      baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) {
    throw new TypeError('O status do Ollama aceita apenas um endpoint local de loopback.')
  }
  baseUrl.pathname = baseUrl.pathname.replace(/\/+$/u, '')
  return baseUrl
}

function humanBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return null
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let index = 0
  while (value >= 1024 && index < units.length - 1) {
    value /= 1024
    index += 1
  }
  return value.toFixed(index === 0 ? 0 : 2) + ' ' + units[index]
}

export async function getLocalAiRuntime({
  baseUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = 4_000,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch indisponível.')
  const url = localOllamaBaseUrl(baseUrl)

  try {
    const [version, tags, runtime] = await Promise.all([
      fetchJson(url, '/api/version', fetchImpl, timeoutMs),
      fetchJson(url, '/api/tags', fetchImpl, timeoutMs),
      fetchJson(url, '/api/ps', fetchImpl, timeoutMs),
    ])

    const models = Array.isArray(tags.models) ? tags.models : []
    const running = Array.isArray(runtime.models) ? runtime.models : []

    return {
      status: 'online',
      endpoint: url.origin,
      version: typeof version.version === 'string' ? version.version : 'unknown',
      installedModels: models.map((model) => ({
        name: model.name,
        sizeBytes: model.size,
        size: humanBytes(model.size),
        parameterSize: model.details?.parameter_size ?? null,
        quantization: model.details?.quantization_level ?? null,
      })),
      runningModels: running.map((model) => ({
        name: model.name ?? model.model,
        sizeBytes: model.size,
        vramBytes: model.size_vram ?? 0,
        vramShare: model.size > 0 ? round((model.size_vram ?? 0) / model.size * 100, 1) : null,
        size: humanBytes(model.size),
        vram: humanBytes(model.size_vram ?? 0),
        expiresAt: model.expires_at ?? null,
      })),
      guidance: [
        'Mantenha apenas um modelo carregado por vez quando a VRAM for limitada.',
        'Use o modelo geral para conversa e o modelo coder apenas em tarefas de programação.',
        'Aumente o contexto em etapas e acompanhe o consumo de VRAM; contexto maior exige mais memória.',
      ],
    }
  } catch (error) {
    return {
      status: 'unavailable',
      endpoint: url.origin,
      reason: error instanceof Error ? error.message : 'UNKNOWN_ERROR',
      installedModels: [],
      runningModels: [],
    }
  }
}

export function parseNvidiaSmiOutput(output) {
  if (typeof output !== 'string' || output.length > 32_768) {
    throw new TypeError('Saída nvidia-smi inválida ou excessiva.')
  }

  const devices = output
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const parts = line.split(',').map((part) => part.trim())
      if (parts.length !== 6) return null
      const [index, name, total, free, utilization, temperature] = parts
      const numeric = [index, total, free, utilization, temperature].map(Number)
      if (!name || !numeric.every(Number.isFinite)) return null
      if (numeric[0] < 0 || numeric[1] < 0 || numeric[2] < 0 ||
          numeric[2] > numeric[1] || numeric[3] < 0 || numeric[3] > 100 ||
          numeric[4] < 0 || numeric[4] > 150) return null
      return {
        index: numeric[0],
        name,
        memoryTotalMiB: numeric[1],
        memoryFreeMiB: numeric[2],
        memoryUsedMiB: Math.max(0, numeric[1] - numeric[2]),
        utilizationPercent: numeric[3],
        temperatureCelsius: numeric[4],
      }
    })
    .filter(Boolean)

  return devices
}

export function calculateCpuUsagePercent(before, after) {
  if (!Array.isArray(before) || !Array.isArray(after) || before.length === 0 ||
      before.length !== after.length) return null

  let totalDelta = 0
  let idleDelta = 0
  for (let index = 0; index < before.length; index += 1) {
    const first = before[index]?.times
    const second = after[index]?.times
    if (!first || !second) return null
    const firstTotal = Object.values(first).reduce((sum, value) => sum + Number(value || 0), 0)
    const secondTotal = Object.values(second).reduce((sum, value) => sum + Number(value || 0), 0)
    const delta = secondTotal - firstTotal
    const idle = Number(second.idle || 0) - Number(first.idle || 0)
    if (!Number.isFinite(delta) || !Number.isFinite(idle) || delta < 0 || idle < 0) return null
    totalDelta += delta
    idleDelta += idle
  }

  if (totalDelta <= 0) return null
  return round(Math.max(0, Math.min(100, (1 - idleDelta / totalDelta) * 100)), 1)
}

export async function getCpuUsagePercent({ intervalMs = 150, readCpus = os.cpus } = {}) {
  if (!Number.isInteger(intervalMs) || intervalMs < 50 || intervalMs > 2_000) {
    throw new RangeError('intervalMs deve ficar entre 50 e 2000 ms.')
  }
  if (typeof readCpus !== 'function') throw new TypeError('readCpus deve ser uma função.')
  const before = readCpus()
  await new Promise((resolve) => setTimeout(resolve, intervalMs))
  const after = readCpus()
  return calculateCpuUsagePercent(before, after)
}

export async function getNvidiaGpuResources() {
  const candidates = process.platform === 'win32'
    ? ['nvidia-smi.exe', 'C:\\Windows\\System32\\nvidia-smi.exe']
    : ['nvidia-smi']
  const args = [
    '--query-gpu=index,name,memory.total,memory.free,utilization.gpu,temperature.gpu',
    '--format=csv,noheader,nounits',
  ]

  for (const executable of candidates) {
    try {
      const { stdout } = await execFileAsync(executable, args, {
        timeout: 3_000,
        maxBuffer: 32_768,
        windowsHide: true,
        encoding: 'utf8',
      })
      const devices = parseNvidiaSmiOutput(stdout)
      return devices.length > 0
        ? { available: true, provider: 'nvidia-smi', devices }
        : { available: false, reason: 'NO_NVIDIA_GPU_REPORTED', devices: [] }
    } catch {
      // Try next known path. No shell or user-provided arguments are executed.
    }
  }

  return {
    available: false,
    reason: 'NVIDIA_SMI_UNAVAILABLE',
    devices: [],
  }
}

export function parseWindowsPagefileUsage(output) {
  if (typeof output !== 'string' || output.length > 32_768) {
    throw new TypeError('Saída de paginação do Windows inválida ou excessiva.')
  }

  const parsed = JSON.parse(output)
  const rows = Array.isArray(parsed) ? parsed : (parsed ? [parsed] : [])
  const files = rows.map((row) => {
    const allocatedMB = Number(row.AllocatedBaseSize)
    const currentUsageMB = Number(row.CurrentUsage)
    const peakUsageMB = Number(row.PeakUsage)
    if (!row.Name || ![allocatedMB, currentUsageMB, peakUsageMB].every(Number.isFinite) ||
        allocatedMB < 0 || currentUsageMB < 0 || peakUsageMB < 0 ||
        currentUsageMB > allocatedMB || peakUsageMB > allocatedMB) {
      throw new TypeError('Métricas de paginação do Windows inconsistentes.')
    }
    return {
      name: String(row.Name),
      allocatedMB,
      currentUsageMB,
      peakUsageMB,
    }
  })

  return {
    available: files.length > 0,
    files,
    allocatedMB: files.reduce((sum, file) => sum + file.allocatedMB, 0),
    currentUsageMB: files.reduce((sum, file) => sum + file.currentUsageMB, 0),
    peakUsageMB: files.reduce((sum, file) => sum + file.peakUsageMB, 0),
  }
}

export async function getWindowsPagefileUsage({
  platform = process.platform,
  execFileImpl = execFileAsync,
} = {}) {
  if (platform !== 'win32') {
    return { available: false, reason: 'unsupported_platform', files: [] }
  }

  try {
    const { stdout } = await execFileImpl(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        'Get-CimInstance Win32_PageFileUsage | Select-Object Name,AllocatedBaseSize,CurrentUsage,PeakUsage | ConvertTo-Json -Compress',
      ],
      { timeout: 3_000, maxBuffer: 32_768, windowsHide: true, encoding: 'utf8' },
    )
    if (!stdout?.trim()) return { available: false, reason: 'no_pagefile', files: [] }
    return parseWindowsPagefileUsage(stdout)
  } catch {
    return { available: false, reason: 'query_failed', files: [] }
  }
}

export async function getSystemResources({
  cwd = process.cwd(),
  gpuProbe = getNvidiaGpuResources,
  cpuProbe = getCpuUsagePercent,
  pagefileProbe = getWindowsPagefileUsage,
} = {}) {
  const cpuList = os.cpus()
  const totalMemory = os.totalmem()
  const freeMemory = os.freemem()
  const disk = await statfs(cwd)

  const totalDisk = Number(disk.blocks) * Number(disk.bsize)
  const freeDisk = Number(disk.bavail) * Number(disk.bsize)
  const processMemory = process.memoryUsage()
  const [gpu, cpuUsagePercent, virtualMemory] = await Promise.all([
    Promise.resolve().then(gpuProbe).catch(() => ({ available: false, devices: [] })),
    Promise.resolve().then(cpuProbe).catch(() => null),
    Promise.resolve().then(pagefileProbe).catch(() => ({ available: false, reason: 'query_failed', files: [] })),
  ])

  return {
    hostname: os.hostname(),
    platform: os.platform(),
    architecture: os.arch(),
    cpu: {
      model: cpuList[0]?.model ?? 'unknown',
      logicalCores: cpuList.length,
      usagePercent: cpuUsagePercent,
    },
    memory: {
      totalBytes: totalMemory,
      freeBytes: freeMemory,
      usedBytes: totalMemory - freeMemory,
      usedPercent: round((1 - freeMemory / totalMemory) * 100, 1),
      processRssBytes: processMemory.rss,
      processHeapUsedBytes: processMemory.heapUsed,
    },
    gpu,
    virtualMemory,
    disk: {
      path: cwd,
      totalBytes: totalDisk,
      freeBytes: freeDisk,
      usedBytes: totalDisk - freeDisk,
      freePercent: totalDisk > 0 ? round(freeDisk / totalDisk * 100, 1) : null,
    },
    uptimeSeconds: Math.floor(os.uptime()),
    nodeVersion: process.version,
  }
}

export function createAssistantTools(options = {}) {
  const fetchImpl = options.fetchImpl ?? globalThis.fetch
  const cwd = options.cwd ?? process.cwd()
  return [
    {
      name: 'get_current_datetime',
      description: 'Consulta data, hora e fuso horário atual. Não estime horários.',
      inputSchema: z.object({
        timeZone: z.string().min(1).max(80).default('America/Sao_Paulo'),
      }),
      handler: async ({ timeZone }) => getCurrentDateTime(timeZone),
    },
    {
      name: 'convert_units',
      description: 'Converte unidades de comprimento, massa, volume, velocidade, temperatura ou armazenamento.',
      inputSchema: z.object({
        category: z.enum(['length', 'mass', 'volume', 'speed', 'temperature', 'data']),
        value: z.number().finite(),
        from: z.string().min(1).max(32),
        to: z.string().min(1).max(32),
      }),
      handler: async (args) => convertUnits(args),
    },
    {
      name: 'calculate_date_difference',
      description: 'Calcula a diferença exata em dias e semanas entre duas datas ISO (YYYY-MM-DD).',
      inputSchema: z.object({
        startDate: z.string().min(10).max(10),
        endDate: z.string().min(10).max(10),
      }),
      handler: async (args) => calculateDateDifference(args),
    },
    {
      name: 'calculate_date_offset',
      description: 'Adiciona ou subtrai dias de uma data ISO sem erros de fuso horário.',
      inputSchema: z.object({
        date: z.string().min(10).max(10),
        days: z.number().int().min(-36_500).max(36_500),
      }),
      handler: async (args) => calculateDateOffset(args),
    },
    {
      name: 'analyze_text',
      description: 'Analisa tamanho, palavras, frases, parágrafos e tempo estimado de leitura sem armazenar o texto.',
      inputSchema: z.object({
        text: z.string().min(1).max(MAX_TEXT_LENGTH),
      }),
      handler: async ({ text }) => analyzeText(text),
    },
    {
      name: 'get_system_resources',
      description: 'Consulta CPU, RAM, paginação do Windows, GPU, memória do processo e espaço livre em disco do JARVIS.',
      inputSchema: z.object({}),
      handler: async () => getSystemResources({ cwd }),
    },
    {
      name: 'get_local_ai_runtime',
      description: 'Consulta somente leitura o Ollama local, seus modelos instalados e modelos carregados e informa o uso de VRAM reportado pela API.',
      inputSchema: z.object({}),
      handler: async () => getLocalAiRuntime({ fetchImpl }),
    },
  ]
}
