import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  routeToSpecializedAgent,
  JarvisAgentCoordinator,
  SPECIALIZED_AGENT_TYPES,
} from '../bridge/agent/specialized_agents.mjs'

test('routeToSpecializedAgent classifica corretamente os 7 perfis especialistas', () => {
  assert.equal(
    routeToSpecializedAgent('Olá JARVIS, tudo bem com você?'),
    SPECIALIZED_AGENT_TYPES.GENERAL,
  )
  assert.equal(
    routeToSpecializedAgent('Crie uma função TypeScript para ordenar uma lista'),
    SPECIALIZED_AGENT_TYPES.DEVELOPER,
  )
  assert.equal(
    routeToSpecializedAgent('Quanto é 18% de R$ 2.450?'),
    SPECIALIZED_AGENT_TYPES.ANALYST,
  )
  assert.equal(
    routeToSpecializedAgent('O que você lembra sobre a minha preferência de interface?'),
    SPECIALIZED_AGENT_TYPES.MEMORY,
  )
  assert.equal(
    routeToSpecializedAgent('Como está o uso de CPU, RAM e temperatura da GPU?'),
    SPECIALIZED_AGENT_TYPES.SYSTEM,
  )
  assert.equal(
    routeToSpecializedAgent('Acenda as luzes da sala no Home Assistant'),
    SPECIALIZED_AGENT_TYPES.HOME,
  )
  assert.equal(
    routeToSpecializedAgent('Crie um plano passo a passo em DAG para migrar o banco'),
    SPECIALIZED_AGENT_TYPES.PLANNER,
  )
})

test('routeToSpecializedAgent mantém continuidade técnica de desenvolvedor', () => {
  const history = [
    { role: 'user', content: 'Escreva um algoritmo de busca binária em Python' },
    { role: 'assistant', content: 'Aqui está a função binary_search...' },
  ]
  assert.equal(
    routeToSpecializedAgent('Adicione validação para lista vazia neste código', history),
    SPECIALIZED_AGENT_TYPES.DEVELOPER,
  )
})

test('JarvisAgentCoordinator filtra ferramentas adequadas para cada especialista', () => {
  const coordinator = new JarvisAgentCoordinator()
  const mockTools = [
    { name: 'basic_calculator' },
    { name: 'financial_calculator' },
    { name: 'search_memory' },
    { name: 'get_system_resources' },
    { name: 'home_assistant_status' },
    { name: 'execute_plan' },
    { name: 'search_file' },
    { name: 'display' },
  ]

  // Para cálculo: Analyst recebe apenas calculadoras e display
  const analystTurn = coordinator.coordinateTurn({
    userMessage: 'Calcule a margem de lucro de 1500 com custo 900',
    availableTools: mockTools,
  })
  assert.equal(analystTurn.agentType, SPECIALIZED_AGENT_TYPES.ANALYST)
  assert.equal(analystTurn.preferredModel, 'qwen3:1.7b')
  const analystToolNames = analystTurn.filteredTools.map((t) => t.name)
  assert.ok(analystToolNames.includes('financial_calculator'))
  assert.ok(!analystToolNames.includes('home_assistant_status'))
  assert.ok(!analystToolNames.includes('execute_plan'))

  // Para código: Developer recebe qwen2.5-coder:3b
  const devTurn = coordinator.coordinateTurn({
    userMessage: 'Analise a complexidade Big O desta função',
    availableTools: mockTools,
  })
  assert.equal(devTurn.agentType, SPECIALIZED_AGENT_TYPES.DEVELOPER)
  assert.equal(devTurn.preferredModel, 'qwen2.5-coder:3b')

  // Para Home Assistant: Home recebe ferramentas residenciais
  const homeTurn = coordinator.coordinateTurn({
    userMessage: 'Verifique os sensores de temperatura da casa',
    availableTools: mockTools,
  })
  assert.equal(homeTurn.agentType, SPECIALIZED_AGENT_TYPES.HOME)
  const homeToolNames = homeTurn.filteredTools.map((t) => t.name)
  assert.ok(homeToolNames.includes('home_assistant_status'))
  assert.ok(!homeToolNames.includes('basic_calculator'))
})
