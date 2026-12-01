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

test('routeToSpecializedAgent diferencia conceitos de banco de dados de implementação', () => {
  assert.equal(
    routeToSpecializedAgent('Defina banco de dados em uma frase.'),
    SPECIALIZED_AGENT_TYPES.GENERAL,
  )
  assert.equal(
    routeToSpecializedAgent('Explique como funciona um banco de dados relacional.'),
    SPECIALIZED_AGENT_TYPES.GENERAL,
  )
  assert.equal(
    routeToSpecializedAgent('Implemente uma migração do banco de dados PostgreSQL.'),
    SPECIALIZED_AGENT_TYPES.DEVELOPER,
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

test('JarvisAgentCoordinator mantém integrações gerais disponíveis e restringe especialistas', () => {
  const coordinator = new JarvisAgentCoordinator()
  const tools = [
    { name: 'display' },
    { name: 'mcp__mail__send_email' },
    { name: 'basic_calculator' },
  ]

  const general = coordinator.coordinateTurn({
    userMessage: 'Envie um e-mail para confirmar o compromisso.',
    availableTools: tools,
  })
  assert.equal(general.agentType, SPECIALIZED_AGENT_TYPES.GENERAL)
  assert.deepEqual(general.filteredTools, tools)

  const analyst = coordinator.coordinateTurn({
    userMessage: 'Calcule 10% de 500.',
    availableTools: tools,
  })
  assert.equal(analyst.agentType, SPECIALIZED_AGENT_TYPES.ANALYST)
  assert.deepEqual(analyst.filteredTools, [{ name: 'display' }, { name: 'basic_calculator' }])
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

test('JarvisAgentCoordinator libera ferramentas práticas para Developer, System e Planner sem ampliar outros perfis', () => {
  const coordinator = new JarvisAgentCoordinator()
  const tools = [
    { name: 'search_document' },
    { name: 'analyze_project_code' },
    { name: 'code_review' },
    { name: 'compare_texts' },
    { name: 'export_report' },
    { name: 'network_diagnostic' },
    { name: 'get_activity_report' },
    { name: 'manage_tasks' },
    { name: 'execute_plan' },
    { name: 'home_assistant_control' },
  ]

  const developer = coordinator.coordinateTurn({
    userMessage: 'Revise o código e compare os arquivos do projeto.',
    availableTools: tools,
  })
  assert.ok(developer.filteredTools.some((tool) => tool.name === 'analyze_project_code'))
  assert.ok(developer.filteredTools.some((tool) => tool.name === 'code_review'))
  assert.ok(!developer.filteredTools.some((tool) => tool.name === 'manage_tasks'))

  const system = coordinator.coordinateTurn({
    userMessage: 'Diagnostique a rede e os recursos de CPU.',
    availableTools: tools,
  })
  assert.ok(system.filteredTools.some((tool) => tool.name === 'network_diagnostic'))
  assert.ok(system.filteredTools.some((tool) => tool.name === 'get_activity_report'))
  assert.ok(!system.filteredTools.some((tool) => tool.name === 'home_assistant_control'))

  const planner = coordinator.coordinateTurn({
    userMessage: 'Crie um plano de etapas e organize minhas tarefas.',
    availableTools: tools,
  })
  assert.ok(planner.filteredTools.some((tool) => tool.name === 'manage_tasks'))
  assert.ok(planner.filteredTools.some((tool) => tool.name === 'execute_plan'))

  assert.equal(coordinator.getAgent(SPECIALIZED_AGENT_TYPES.DEVELOPER).roleDescription.length > 0, true)
  assert.equal(coordinator.getAgent('unknown-agent'), null)
})

test('routeToSpecializedAgent e JarvisAgentCoordinator suportam intenções e ferramentas JARVIS 4.0', () => {
  assert.equal(
    routeToSpecializedAgent('Crie um plugin novo em sandbox para acompanhar hábitos'),
    SPECIALIZED_AGENT_TYPES.DEVELOPER,
  )
  assert.equal(
    routeToSpecializedAgent('Faça diagnóstico visual do frontend local'),
    SPECIALIZED_AGENT_TYPES.DEVELOPER,
  )
  assert.equal(
    routeToSpecializedAgent('Quero agendar tarefa periódica no scheduler'),
    SPECIALIZED_AGENT_TYPES.PLANNER,
  )

  const coordinator = new JarvisAgentCoordinator()
  const tools = [
    { name: 'develop_software_feature' },
    { name: 'generate_plugin_scaffold' },
    { name: 'list_evolution_sandboxes' },
    { name: 'inspect_sandbox_proposal' },
    { name: 'inspect_local_web_app' },
    { name: 'list_scheduled_tasks' },
    { name: 'toggle_scheduled_task' },
    { name: 'list_active_plugins' },
  ]
  const dev = coordinator.coordinateTurn({
    userMessage: 'Execute auto-programação em sandbox para criar um plugin',
    availableTools: tools,
  })
  assert.equal(dev.agentType, SPECIALIZED_AGENT_TYPES.DEVELOPER)
  assert.ok(dev.filteredTools.some((t) => t.name === 'develop_software_feature'))
  assert.ok(dev.filteredTools.some((t) => t.name === 'generate_plugin_scaffold'))
  assert.ok(dev.filteredTools.some((t) => t.name === 'list_evolution_sandboxes'))
  assert.ok(dev.filteredTools.some((t) => t.name === 'inspect_local_web_app'))
})
