import test from 'node:test'
import assert from 'node:assert/strict'
import {
  ContextAwarenessEngine,
  AdaptiveReasoningEngine,
  FactVerifierEngine,
  ConversationSummarizer,
  ProactiveAssistantEngine,
  CognitiveLayer
} from '../bridge/agent/cognitive/index.mjs'

test('ContextAwarenessEngine: extrai intencao, entidades e urgencia', () => {
  const engine = new ContextAwarenessEngine()
  const result = engine.analyze(
    'Urgente! O script em scripts/start.mjs travou com erro de CPU e RAM!',
    [],
    { workspace: 'development' }
  )

  assert.equal(result.isUrgent, true)
  assert.equal(result.workspace, 'development')
  assert.ok(result.entities.filePaths.includes('scripts/start.mjs'))
  assert.ok(result.entities.hardwareTerms.includes('cpu'))
  assert.ok(result.entities.hardwareTerms.includes('ram'))
  assert.ok(result.contextualKeywords.includes('script'))
})

test('ContextAwarenessEngine: resolve anáfora com base no histórico', () => {
  const engine = new ContextAwarenessEngine()
  const history = [
    { role: 'user', content: 'Quanto é 50 * 4?' },
    { role: 'assistant', content: '50 * 4 = 200' }
  ]
  const result = engine.analyze('Multiplique isso por 2', history)

  assert.equal(result.resolvedReferences.length, 1)
  assert.equal(result.resolvedReferences[0].referenceFound, true)
  assert.ok(result.resolvedReferences[0].snippet.includes('200'))
})

test('AdaptiveReasoningEngine: seleciona estrategia e gera DAG', () => {
  const engine = new AdaptiveReasoningEngine()
  const context = { intent: 'code', entities: { filePaths: ['a.js', 'b.js'] } }
  const strategy = engine.selectStrategy('Decomponha e refatore o pipeline em etapas', context, { pressure: 'NORMAL' })

  assert.equal(strategy.complexity, 'complex')
  assert.equal(strategy.strategy, 'dag_multi_agent')

  const dag = engine.decomposeTask('Refatorar código', context)
  assert.equal(dag.isDag, true)
  assert.ok(dag.nodes.length >= 3)
})

test('AdaptiveReasoningEngine: executa Self-Reflection e calcula Confidence Score', () => {
  const engine = new AdaptiveReasoningEngine()

  // Resposta com bloco de código não fechado
  const reflectBad = engine.selfReflect('Escreva uma função', '```js\nfunction test() {')
  assert.equal(reflectBad.passed, false)
  assert.ok(reflectBad.issues.includes('unclosed_code_block'))

  // Resposta matemática determinística
  const confDet = engine.computeConfidence({ deterministic: true })
  assert.equal(confDet.score, 1.0)
  assert.equal(confDet.level, 'CERTAIN')
})

test('FactVerifierEngine: classifica afirmacoes e detecta contradicoes com fatos imutaveis', () => {
  const engine = new FactVerifierEngine()

  const fact = engine.classifyStatement('O resultado é 42', { isDeterministic: true })
  assert.equal(fact.status, 'CONFIRMED_FACT')

  const hypo = engine.classifyStatement('Talvez o servidor esteja instável', {})
  assert.equal(hypo.status, 'HYPOTHESIS')

  // Contradição de hardware imutável (GTX 1650 4GB)
  const contradiction = engine.detectContradictions('Minha GPU GTX 1650 tem 16GB de VRAM')
  assert.equal(contradiction.hasContradiction, true)
  assert.equal(contradiction.conflicts[0].type, 'hardware_spec_contradiction')
})

test('ConversationSummarizer: comprime historico longo mantendo janela deslizante', () => {
  const summarizer = new ConversationSummarizer({ maxVerbatimTurns: 2 })
  const history = [
    { role: 'user', content: 'Qual o valor de 10 + 10?' },
    { role: 'assistant', content: '10 + 10 = 20' },
    { role: 'user', content: 'E somando mais 5?' },
    { role: 'assistant', content: '20 + 5 = 25' }
  ]

  const result = summarizer.compress(history)
  assert.equal(result.wasCompressed, true)
  assert.equal(result.prunedHistory.length, 2)
  assert.ok(result.runningSummary.includes('Resultado: 10 + 10 = 20') || result.runningSummary.includes('JARVIS informou:'))
})

test('ProactiveAssistantEngine: gera recomendacoes contextuais seguras', () => {
  const proactive = new ProactiveAssistantEngine()

  // Sob pressão de hardware
  const relief = proactive.evaluate({ hardwarePressure: 'HIGH' })
  assert.ok(relief.some(s => s.type === 'hardware_relief'))

  // Com menção a data
  const dateRemind = proactive.evaluate({ entities: { dates: ['amanha'] } })
  assert.ok(dateRemind.some(s => s.type === 'task_reminder'))
})

test('CognitiveLayer: integra preProcess e postProcess com sucesso', () => {
  const layer = new CognitiveLayer()

  const pre = layer.preProcess('Quanto é 15 * 15?', [])
  assert.equal(pre.context.intent, 'math')
  assert.equal(pre.strategy.strategy, 'deterministic_direct')

  const post = layer.postProcess('Quanto é 15 * 15?', '15 * 15 = 225', { deterministic: true })
  assert.equal(post.confidence.level, 'CERTAIN')
  assert.equal(post.contradiction.hasContradiction, false)
})
