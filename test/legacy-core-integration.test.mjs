import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createLegacyCore } from '../bridge/legacy-core.mjs'
import { ToolRegistry } from '../bridge/agent/tools.mjs'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const DB_PATH = join(ROOT, 'core', 'python', 'data', 'jarvis_memory.db')

test('1. Inicialização do worker Python e health check', async () => {
  const core = createLegacyCore()
  const health = await core.invoke('health')
  assert.equal(health.status, 'ready')
  assert.equal(typeof health.schema_version, 'number')
  assert.ok(Array.isArray(health.workspaces))
  assert.ok(health.workspaces.includes('personal'))
  assert.ok(health.workspaces.includes('development'))
})

test('2. Registro e integridade das 25 ferramentas MCP do jarvis_core', () => {
  const core = createLegacyCore()
  const regTools = core.server.instance?._registeredTools || core.server._registeredTools || {}
  const registeredTools = Object.keys(regTools)
  assert.equal(registeredTools.length, 25, `Esperado 25 ferramentas, encontrado ${registeredTools.length}`)

  const expectedTools = [
    'get_memory_context',
    'search_memory',
    'find_learned_lessons',
    'record_learned_lesson',
    'save_memory',
    'list_memory',
    'get_memory_stats',
    'backup_memory_database',
    'delete_memory',
    'get_recent_history',
    'list_workspaces',
    'get_intent_classification',
    'get_system_status',
    'open_app',
    'search_file',
    'home_assistant_status',
    'list_home_assistant_entities',
    'discover_home_assistant_websocket',
    'get_home_assistant_entity_state',
    'control_home_assistant',
    'execute_plan',
    'approve_plan',
    'cancel_plan',
    'get_plan_status',
    'get_audit_summary',
  ]

  for (const toolName of expectedTools) {
    assert.ok(registeredTools.includes(toolName), `Ferramenta ausente: ${toolName}`)
  }
})

test('3. Persistência de memória (gravação e busca)', async () => {
  const core = createLegacyCore()
  const testKey = `pref_interface_${Date.now()}`
  const testVal = 'Validação de persistência SQLite JARVIS'

  // 1. Gravar sem aprovação -> deve solicitar aprovação R2
  const prep = await core.invoke('memory_save', {
    key: testKey,
    value: testVal,
    category: 'preference',
    workspace: 'personal',
  })

  assert.equal(prep.requires_approval, true)
  assert.ok(prep.approval_token, 'Deveria retornar token de aprovação')

  // 2. Gravar com token válido
  const saved = await core.invoke('memory_save', {
    key: testKey,
    value: testVal,
    category: 'preference',
    workspace: 'personal',
    approval_token: prep.approval_token,
  })

  assert.equal(saved.success, true)

  // 3. Buscar a memória gravada
  const search = await core.invoke('memory_search', {
    query: testKey,
    workspace: 'personal',
  })

  assert.ok(search.items.length >= 1)
  const found = search.items.find((i) => i.key === testKey)
  assert.ok(found, 'Item gravado não foi localizado na busca')
  assert.equal(found.value, testVal)
})

test('4. Recuperação de histórico após reinicialização da Bridge', async () => {
  const sessionA = `sess_a_${Date.now()}`
  const messageText = `Pergunta teste histórico ${Date.now()}`

  // Grava turno na primeira instância
  const core1 = createLegacyCore()
  await core1.invoke('record_turn', {
    session_id: sessionA,
    role: 'user',
    content: messageText,
    workspace: 'personal',
  })

  // Simula consulta de histórico recente pelo core
  const core2 = createLegacyCore()
  const history = await core2.invoke('recent_history', {
    workspace: 'personal',
    limit: 10,
  })

  assert.ok(Array.isArray(history.items))
  const item = history.items.find((i) => i.content === messageText)
  assert.ok(item, 'Turno gravado antes não foi recuperado')
  assert.equal(item.role, 'user')
})

test('5. Isolamento estrito de workspaces', async () => {
  const core = createLegacyCore()
  const key = `projeto_alfa_${Date.now()}`
  const val = 'Dado isolado exclusivo do personal'

  const prep = await core.invoke('memory_save', {
    key,
    value: val,
    category: 'project',
    workspace: 'personal',
  })

  await core.invoke('memory_save', {
    key,
    value: val,
    category: 'project',
    workspace: 'personal',
    approval_token: prep.approval_token,
  })

  // Busca no workspace 'ads' -> não pode encontrar
  const searchAds = await core.invoke('memory_search', {
    query: key,
    workspace: 'ads',
  })

  const foundInAds = searchAds.items.find((i) => i.key === key)
  assert.equal(foundInAds, undefined, 'Vazamento entre workspaces: dado de personal encontrado em ads!')

  // Busca no workspace 'personal' -> deve encontrar
  const searchPersonal = await core.invoke('memory_search', {
    query: key,
    workspace: 'personal',
  })
  assert.ok(searchPersonal.items.some((i) => i.key === key))
})

test('6. Aprovação R2 e proteção contra replay de tokens', async () => {
  const core = createLegacyCore()
  const key = `replay_test_${Date.now()}`

  const req = await core.invoke('memory_save', {
    key,
    value: 'configuracao teste',
    category: 'preference',
    workspace: 'personal',
  })

  const token = req.approval_token
  assert.ok(token)

  // Primeira execução com o token -> sucesso
  const firstExec = await core.invoke('memory_save', {
    key,
    value: 'configuracao teste',
    category: 'preference',
    workspace: 'personal',
    approval_token: token,
  })
  assert.equal(firstExec.success, true)

  // Tentativa de replay do mesmo token -> token já consumido, operação requer nova aprovação
  const replay = await core.invoke('memory_save', {
    key,
    value: 'configuracao teste',
    category: 'preference',
    workspace: 'personal',
    approval_token: token,
  })
  assert.equal(replay.success, false, 'Replay de token deveria ter falhado')
  assert.equal(replay.requires_approval, true, 'Deveria exigir nova aprovação após replay')
  assert.notEqual(replay.approval_token, token, 'Novo token de aprovação deve ser gerado')
})

test('7. Execução e recuperação de planos DAG', async () => {
  const core = createLegacyCore()
  const plan = await core.invoke('execute_plan', {
    objective: 'Verificação do sistema e consulta de memória',
    workspace: 'personal',
    tasks: [
      {
        task_id: 't1',
        skill_id: 'system_info',
        description: 'Obter status do sistema',
        input: {},
        dependencies: [],
      },
      {
        task_id: 't2',
        skill_id: 'query_memory',
        description: 'Consultar contexto da memória',
        input: { query: 'JARVIS' },
        dependencies: ['t1'],
      },
    ],
  })

  assert.ok(plan.plan_id)
  assert.ok(['completed', 'in_progress', 'paused'].includes(plan.status))

  // Consulta estado do plano persistido
  const status = await core.invoke('plan_status', { plan_id: plan.plan_id })
  assert.equal(status.found, true)
  assert.equal(status.plan.plan_id, plan.plan_id)
  assert.ok(Array.isArray(status.plan.tasks))
})

test('8. Bloqueio de operações mutáveis em modo somente leitura', async () => {
  const registry = new ToolRegistry({ allowWrites: false })
  const core = createLegacyCore()

  // Registra o servidor jarvis_core com todas as ferramentas
  registry.registerMcpServers({ jarvis_core: core.server })

  // Ferramenta de leitura deve ser autorizada
  const statusResult = await registry.executeTool('home_assistant_status', {})
  assert.equal(statusResult.isError, false)

  // Ferramentas com efeitos colaterais devem ser bloqueadas no modo read-only
  const writeResult = await registry.executeTool('save_memory', {
    key: 'k',
    value: 'v',
    workspace: 'personal',
  })
  assert.equal(writeResult.isError, true)
  assert.match(writeResult.content, /read-only mode|Blocked/i)

  const haResult = await registry.executeTool('control_home_assistant', {
    action: 'lights_off',
    target: 'sala',
    workspace: 'personal',
  })
  assert.equal(haResult.isError, true)
  assert.match(haResult.content, /read-only mode|Blocked/i)
})

test('9. Controle Home Assistant sem credencial (falha segura com política R2)', async () => {
  const core = createLegacyCore()
  // 1. Status do Home Assistant (leitura livre R0)
  const status = await core.invoke('home_assistant_status')
  assert.equal(typeof status.enabled, 'boolean')
  assert.equal(typeof status.configured, 'boolean')

  // 2. Chamada de controle sem credencial ou sem aprovação -> falha segura
  const control = await core.invoke('home_assistant_control', {
    action: 'lights_on',
    target: 'sala',
    workspace: 'personal',
  })

  assert.equal(control.success, false)
  if (!status.configured) {
    assert.match(control.error || control.output, /HOME_ASSISTANT_NOT_CONFIGURED|credencial/i)
  } else {
    assert.equal(control.requires_approval, true)
    assert.ok(control.approval_token)
  }
})

test('10. Encerramento correto dos processos sem órfãos', async () => {
  const core = createLegacyCore()
  const health = await core.invoke('health')
  assert.equal(health.status, 'ready')

  // Fecha o core explicitamente aguardando finalização do processo
  await core.close()

  // Invocar novamente reabre o worker transparentemente sob demanda
  const healthAfter = await core.invoke('health')
  assert.equal(healthAfter.status, 'ready')

  // The worker is intentionally reopened above; close it again so node:test can exit.
  await core.close()
})

test('11. Integridade física do banco de dados SQLite', () => {
  const db = new DatabaseSync(DB_PATH, { readOnly: true })
  try {
    const row = db.prepare('PRAGMA integrity_check').get()
    assert.equal(row.integrity_check, 'ok', 'Banco SQLite falhou na verificação de integridade')

    // Confirma tabelas essenciais
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name)

    const expectedTables = [
      'memories',
      'conversation_turns',
      'plans',
      'plan_tasks',
      'plan_execution_events',
      'idempotency_records',
      'schema_migrations',
    ]

    for (const table of expectedTables) {
      assert.ok(tables.includes(table), `Tabela essencial ausente no SQLite: ${table}`)
    }
  } finally {
    db.close()
  }
})

test('Memória v8: registrar lição exige aprovação e a busca respeita workspace', async () => {
  const core = createLegacyCore()
  try {
    const suffix = Date.now().toString(36)
    const lesson = {
      workspace: 'development',
      category: 'node_runtime',
      error_pattern: 'ERR_MODULE_NOT_FOUND_' + suffix,
      root_cause: 'O módulo não estava listado nas dependências do projeto.',
      solution: 'Adicionar a dependência declarada e validar o lockfile.',
      confidence: 0.9,
    }

    const pending = await core.invoke('record_learned_lesson', lesson)
    assert.equal(pending.requires_approval, true)
    assert.ok(pending.approval_token)

    const saved = await core.invoke('record_learned_lesson', {
      ...lesson,
      approval_token: pending.approval_token,
    })
    assert.equal(saved.success, true)
    assert.equal(saved.action, 'created')

    const found = await core.invoke('find_learned_lessons', {
      workspace: 'development',
      query: lesson.error_pattern,
      limit: 5,
    })
    assert.equal(found.count, 1)
    assert.equal(found.items[0].solution, lesson.solution)

    const isolated = await core.invoke('find_learned_lessons', {
      workspace: 'personal',
      query: lesson.error_pattern,
    })
    assert.equal(isolated.count, 0)

    const sensitive = await core.invoke('record_learned_lesson', {
      ...lesson,
      error_pattern: 'api_key=sk_live_1234567890abcdef',
    })
    assert.equal(sensitive.success, false)
    assert.equal(sensitive.error, 'SENSITIVE_DATA_BLOCKED')
  } finally {
    await core.close()
  }
})

test('Memória v8: agendamento persistente de tarefas exige R2, isola workspace e bloqueia segredos', async () => {
  const core = createLegacyCore()
  try {
    const suffix = Date.now().toString(36)
    const taskArgs = {
      workspace: 'development',
      task_id: 'check_builds_' + suffix,
      title: 'Verificar integridade do build diário',
      cron_or_interval: 'every:6h',
      action_type: 'maintenance',
      payload: { target: 'tests' },
      next_run_at: '2026-12-01T08:00:00-03:00',
    }

    const pending = await core.invoke('schedule_task', taskArgs)
    assert.equal(pending.requires_approval, true)
    assert.ok(pending.approval_token)

    const saved = await core.invoke('schedule_task', {
      ...taskArgs,
      approval_token: pending.approval_token,
    })
    assert.equal(saved.success, true)

    const listed = await core.invoke('list_scheduled_tasks', { workspace: 'development' })
    assert.ok(listed.items.some((t) => t.task_id === taskArgs.task_id))

    const personal = await core.invoke('list_scheduled_tasks', { workspace: 'personal' })
    assert.equal(personal.items.some((t) => t.task_id === taskArgs.task_id), false)

    const sensitive = await core.invoke('schedule_task', {
      ...taskArgs,
      task_id: 'leak_task_' + suffix,
      title: 'Usar api_key=sk_live_1234567890abcdef no cron',
    })
    assert.equal(sensitive.success, false)
    assert.equal(sensitive.error, 'SENSITIVE_DATA_BLOCKED')
  } finally {
    await core.close()
  }
})
