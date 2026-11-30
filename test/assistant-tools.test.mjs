import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  analyzeText,
  calculateCpuUsagePercent,
  calculateDateDifference,
  calculateDateOffset,
  convertUnits,
  createAssistantTools,
  getCurrentDateTime,
  getLocalAiRuntime,
  getNvidiaGpuResources,
  getWindowsPagefileUsage,
  parseWindowsPagefileUsage,
  parseNvidiaSmiOutput,
  getSystemResources,
} from '../bridge/agent/assistant_tools.mjs'

test('get_current_datetime retorna ISO UTC e horário no fuso selecionado', () => {
  const result = getCurrentDateTime('America/Sao_Paulo')
  assert.match(result.isoUtc, /^\d{4}-\d{2}-\d{2}T/)
  assert.match(result.local, /\d{4}/)
  assert.equal(result.timeZone, 'America/Sao_Paulo')
  assert.ok(Number.isInteger(result.epochMilliseconds))
})

test('get_current_datetime rejeita fuso inexistente', () => {
  assert.throws(() => getCurrentDateTime('Mars/Olympus_Mons'), /Fuso horário/)
})

test('convert_units converte km para metros com precisão', () => {
  assert.deepEqual(
    convertUnits({ category: 'length', value: 2.5, from: 'km', to: 'm' }),
    { category: 'length', input: 2.5, from: 'km', to: 'm', result: 2500 },
  )
})

test('convert_units converte temperatura e respeita o zero absoluto', () => {
  assert.equal(convertUnits({ category: 'temperature', value: 32, from: 'F', to: 'C' }).result, 0)
  assert.equal(convertUnits({ category: 'temperature', value: 0, from: 'C', to: 'K' }).result, 273.15)
  assert.throws(
    () => convertUnits({ category: 'temperature', value: -300, from: 'C', to: 'K' }),
    /zero absoluto/,
  )
})

test('convert_units diferencia unidades decimais e binárias de armazenamento', () => {
  assert.equal(convertUnits({ category: 'data', value: 1, from: 'GB', to: 'MB' }).result, 1000)
  assert.equal(convertUnits({ category: 'data', value: 1, from: 'GiB', to: 'MiB' }).result, 1024)
})

test('convert_units rejeita unidade incompatível, categoria desconhecida e NaN', () => {
  assert.throws(() => convertUnits({ category: 'mass', value: 1, from: 'km', to: 'kg' }), /incompatível/)
  assert.throws(() => convertUnits({ category: 'unknown', value: 1, from: 'm', to: 'ft' }), /não suportada/)
  assert.throws(() => convertUnits({ category: 'length', value: Number.NaN, from: 'm', to: 'cm' }), /finito/)
})

test('calculate_date_difference trata ano bissexto e direção temporal', () => {
  assert.deepEqual(
    calculateDateDifference({ startDate: '2024-02-28', endDate: '2024-03-01' }),
    {
      startDate: '2024-02-28',
      endDate: '2024-03-01',
      days: 2,
      signedDays: 2,
      weeks: 0.29,
      direction: 'forward',
    },
  )
  assert.equal(
    calculateDateDifference({ startDate: '2026-12-02', endDate: '2026-12-01' }).direction,
    'backward',
  )
})

test('calculate_date_offset adiciona e subtrai dias sem dependência de fuso', () => {
  assert.equal(calculateDateOffset({ date: '2024-02-28', days: 2 }).result, '2024-03-01')
  assert.equal(calculateDateOffset({ date: '2025-01-01', days: -1 }).result, '2024-12-31')
  assert.throws(() => calculateDateOffset({ date: '2025-01-01', days: 1.5 }), /inteiro/)
})

test('date tools rejeitam datas impossíveis e formatos ambíguos', () => {
  assert.throws(
    () => calculateDateDifference({ startDate: '2025-02-29', endDate: '2025-03-01' }),
    /data válida/,
  )
  assert.throws(
    () => calculateDateDifference({ startDate: '01/02/2025', endDate: '2025-03-01' }),
    /YYYY-MM-DD/,
  )
})

test('analyze_text mede palavras, frases, parágrafos e leitura sem armazenar conteúdo', () => {
  const result = analyzeText('Olá mundo. JARVIS funciona!\n\nMais uma linha.')
  assert.equal(result.words, 7)
  assert.equal(result.sentences, 3)
  assert.equal(result.paragraphs, 2)
  assert.equal(result.uniqueWords, 7)
  assert.equal(result.characters, Array.from('Olá mundo. JARVIS funciona!\n\nMais uma linha.').length)
  assert.ok(result.estimatedReadingMinutes >= 0)
  assert.equal(Object.hasOwn(result, 'text'), false)
})

test('analyze_text rejeita texto vazio e conteúdo excessivo', () => {
  assert.throws(() => analyzeText('  '), /não vazio/)
  assert.throws(() => analyzeText('x'.repeat(20_001)), /20.000/)
})

test('get_system_resources retorna métricas não negativas e percentuais limitados', async () => {
  const result = await getSystemResources({ cwd: process.cwd() })
  assert.ok(result.cpu.logicalCores > 0)
  assert.ok(result.cpu.usagePercent === null || (result.cpu.usagePercent >= 0 && result.cpu.usagePercent <= 100))
  assert.ok(result.memory.totalBytes > 0)
  assert.ok(result.memory.freeBytes >= 0)
  assert.ok(result.memory.usedPercent >= 0 && result.memory.usedPercent <= 100)
  assert.ok(result.disk.totalBytes > 0)
  assert.ok(result.disk.freeBytes >= 0)
  assert.ok(result.uptimeSeconds >= 0)
})

test('get_local_ai_runtime consulta somente endpoints do Ollama local e sumariza VRAM', async () => {
  const responses = {
    '/api/version': { version: '0.40.19' },
    '/api/tags': {
      models: [{
        name: 'qwen3:1.7b',
        size: 1_400_000_000,
        details: { parameter_size: '1.7B', quantization_level: 'Q4_K_M' },
      }],
    },
    '/api/ps': {
      models: [{
        name: 'qwen3:1.7b',
        size: 1_400_000_000,
        size_vram: 1_400_000_000,
        expires_at: '2026-11-30T20:00:00Z',
      }],
    },
  }
  const requested = []
  const fetchImpl = async (url) => {
    const path = new URL(url).pathname
    requested.push(path)
    return new Response(JSON.stringify(responses[path]), { status: 200 })
  }

  const result = await getLocalAiRuntime({
    baseUrl: 'http://127.0.0.1:11434',
    fetchImpl,
  })

  assert.equal(result.status, 'online')
  assert.equal(result.version, '0.40.19')
  assert.equal(result.installedModels[0].quantization, 'Q4_K_M')
  assert.equal(result.runningModels[0].vramShare, 100)
  assert.deepEqual(requested.sort(), ['/api/ps', '/api/tags', '/api/version'])
})

test('get_local_ai_runtime rejeita destinos remotos antes de qualquer chamada', async () => {
  let called = false
  await assert.rejects(
    getLocalAiRuntime({
      baseUrl: 'http://192.168.1.9:11434',
      fetchImpl: async () => { called = true; throw new Error('must not call') },
    }),
    /loopback/,
  )
  assert.equal(called, false)
})

test('get_local_ai_runtime representa indisponibilidade local sem lançar erro opaco', async () => {
  const result = await getLocalAiRuntime({
    baseUrl: 'http://localhost:11434',
    fetchImpl: async () => { throw new TypeError('connection refused') },
  })
  assert.equal(result.status, 'unavailable')
  assert.equal(result.reason, 'connection refused')
})

test('createAssistantTools registra as sete capacidades novas com schemas e handlers', () => {
  const tools = createAssistantTools({ fetchImpl: async () => new Response('{}') })
  assert.equal(tools.length, 7)
  const names = new Set(tools.map((tool) => tool.name))
  for (const name of [
    'get_current_datetime',
    'convert_units',
    'calculate_date_difference',
    'calculate_date_offset',
    'analyze_text',
    'get_system_resources',
    'get_local_ai_runtime',
  ]) {
    assert.ok(names.has(name), 'ferramenta ausente: ' + name)
  }
  for (const tool of tools) {
    assert.ok(tool.inputSchema)
    assert.equal(typeof tool.handler, 'function')
  }
})


test('ToolRegistry executa as sete ferramentas novas com os contratos reais do assistente', async () => {
  const { ToolRegistry } = await import('../bridge/agent/tools.mjs')
  const registry = new ToolRegistry({ allowWrites: false })
  const ollamaResponses = {
    '/api/version': { version: '0.40.19' },
    '/api/tags': { models: [] },
    '/api/ps': { models: [] },
  }
  const tools = createAssistantTools({
    fetchImpl: async (url) => new Response(
      JSON.stringify(ollamaResponses[new URL(url).pathname]),
      { status: 200 },
    ),
  })

  for (const tool of tools) registry.registerTool(tool.name, tool)
  assert.equal(registry.getDefinitions().length, 7)

  const cases = [
    ['get_current_datetime', {}, (value) => value.timeZone === 'America/Sao_Paulo'],
    ['convert_units', { category: 'length', value: 3, from: 'km', to: 'm' }, (value) => value.result === 3000],
    ['calculate_date_difference', { startDate: '2026-11-30', endDate: '2026-12-01' }, (value) => value.days === 1],
    ['calculate_date_offset', { date: '2026-12-31', days: 1 }, (value) => value.result === '2027-01-01'],
    ['analyze_text', { text: 'memória local importante' }, (value) => value.words === 3],
    ['get_system_resources', {}, (value) => value.memory.totalBytes > 0 && value.disk.totalBytes > 0],
    ['get_local_ai_runtime', {}, (value) => value.status === 'online' && value.version === '0.40.19'],
  ]

  for (const [name, args, validate] of cases) {
    const result = await registry.executeTool(name, args)
    assert.equal(result.isError, false, name + ' deve executar sem erro')
    const parsed = JSON.parse(result.content)
    assert.equal(validate(parsed), true, name + ' retornou conteúdo esperado')
  }
})


test('parseNvidiaSmiOutput extrai VRAM, utilização e temperatura com validação de limites', () => {
  const devices = parseNvidiaSmiOutput(
    '0, NVIDIA GeForce GTX 1650, 4096, 2563, 4, 66\n',
  )
  assert.deepEqual(devices, [{
    index: 0,
    name: 'NVIDIA GeForce GTX 1650',
    memoryTotalMiB: 4096,
    memoryFreeMiB: 2563,
    memoryUsedMiB: 1533,
    utilizationPercent: 4,
    temperatureCelsius: 66,
  }])

  assert.deepEqual(parseNvidiaSmiOutput('0, GPU, 4096, 5000, 4, 60'), [])
  assert.deepEqual(parseNvidiaSmiOutput('0, GPU, 4096, 1024, 120, 60'), [])
})

test('parseWindowsPagefileUsage agrega métricas do arquivo de paginação com validação', () => {
  const result = parseWindowsPagefileUsage(JSON.stringify([
    { Name: 'D:\\\\pagefile.sys', AllocatedBaseSize: 43100, CurrentUsage: 2460, PeakUsage: 25465 },
    { Name: 'C:\\\\pagefile.sys', AllocatedBaseSize: 1024, CurrentUsage: 128, PeakUsage: 512 },
  ]))

  assert.equal(result.available, true)
  assert.equal(result.allocatedMB, 44124)
  assert.equal(result.currentUsageMB, 2588)
  assert.equal(result.peakUsageMB, 25977)
  assert.throws(
    () => parseWindowsPagefileUsage(JSON.stringify({
      Name: 'D:\\\\pagefile.sys',
      AllocatedBaseSize: 100,
      CurrentUsage: 120,
      PeakUsage: 90,
    })),
    /inconsistentes/,
  )
})

test('getWindowsPagefileUsage consulta PowerShell sem depender de shell interpolado', async () => {
  let invoked = false
  const result = await getWindowsPagefileUsage({
    platform: 'win32',
    execFileImpl: async (executable, args, options) => {
      invoked = true
      assert.equal(executable, 'powershell.exe')
      assert.ok(args.includes('-NonInteractive'))
      assert.equal(options.timeout, 3000)
      return {
        stdout: JSON.stringify({
          Name: 'D:\\\\pagefile.sys',
          AllocatedBaseSize: 43100,
          CurrentUsage: 2460,
          PeakUsage: 25465,
        }),
      }
    },
  })

  assert.equal(invoked, true)
  assert.equal(result.available, true)
  assert.equal(result.currentUsageMB, 2460)
})

test('getWindowsPagefileUsage informa plataforma não suportada sem executar comando', async () => {
  let invoked = false
  const result = await getWindowsPagefileUsage({
    platform: 'linux',
    execFileImpl: async () => { invoked = true; throw new Error('unexpected') },
  })

  assert.equal(result.available, false)
  assert.equal(result.reason, 'unsupported_platform')
  assert.equal(invoked, false)
})

test('getNvidiaGpuResources não lança erro quando driver ou nvidia-smi não estão disponíveis', async () => {
  const result = await getNvidiaGpuResources()
  assert.equal(typeof result.available, 'boolean')
  assert.ok(Array.isArray(result.devices))
  if (!result.available) assert.equal(result.devices.length, 0)
})

test('getSystemResources aceita uma leitura de GPU injetada e inclui o resultado', async () => {
  const gpu = {
    available: true,
    provider: 'test',
    devices: [{ index: 0, name: 'Test GPU', memoryTotalMiB: 4096 }],
  }
  const result = await getSystemResources({
    cwd: process.cwd(),
    gpuProbe: async () => gpu,
  })
  assert.deepEqual(result.gpu, gpu)
})


test('calculateCpuUsagePercent calcula uso médio em múltiplos núcleos', () => {
  const before = [
    { times: { user: 10, nice: 0, sys: 10, idle: 80, irq: 0 } },
    { times: { user: 20, nice: 0, sys: 10, idle: 70, irq: 0 } },
  ]
  const after = [
    { times: { user: 30, nice: 0, sys: 20, idle: 90, irq: 0 } },
    { times: { user: 35, nice: 0, sys: 20, idle: 95, irq: 0 } },
  ]
  assert.equal(calculateCpuUsagePercent(before, after), 61.1)
})

test('calculateCpuUsagePercent retorna null para amostras inconsistentes', () => {
  assert.equal(calculateCpuUsagePercent([], []), null)
  assert.equal(calculateCpuUsagePercent([{ times: {} }], []), null)
})
