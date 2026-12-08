import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import {
  ExecutionPolicyLayer,
  RISK_TIERS,
  AutonomyEngine,
  AdaptiveLearningEngine,
  PersistentAutomationEngine,
  JarvisSkillsEngine,
  DialogSessionManager,
  AudioFocusManager,
  DialogUXStateAggregator,
  LocalDeviceRegistry,
  WindowsControlTools,
  JarvisRuntimeServices,
  createAgentRunner,
} from '../bridge/agent/index.mjs'
import { registerBuiltinModularSkills } from '../bridge/agent/skills/builtin_skills.mjs'

const tmpBase = path.join(os.tmpdir(), 'jarvis_cycle2_test_' + process.pid)

test.before(async () => {
  await fs.mkdir(tmpBase, { recursive: true })
})

test.after(async () => {
  await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {})
})

test('ExecutionPolicyLayer: 5 níveis de risco, auditoria sem segredos e rollback local', async () => {
  const policy = new ExecutionPolicyLayer({
    auditDir: path.join(tmpBase, 'audit'),
    rollbackDir: path.join(tmpBase, 'rollback'),
  })

  assert.equal(policy.evaluate({ operation: 'list_windows_processes' }).tier, RISK_TIERS.QUERY)
  assert.equal(policy.evaluate({ operation: 'open_app' }).tier, RISK_TIERS.LOW_RISK)
  assert.equal(policy.evaluate({ operation: 'apply_code_patch' }).tier, RISK_TIERS.MODERATE_RISK)

  const highDenied = policy.evaluate({ operation: 'close_allowed_app', userAuthorized: false, writeModeEnabled: true })
  assert.equal(highDenied.tier, RISK_TIERS.HIGH_RISK)
  assert.equal(highDenied.allowed, false)

  const forbidden = policy.evaluate({ operation: 'run_autonomous_goal', description: 'Execute format c: agora' })
  assert.equal(forbidden.tier, RISK_TIERS.FORBIDDEN)
  assert.equal(forbidden.allowed, false)

  const audit = await policy.recordAudit({
    request: 'Teste com chave AIzaSyD1234567890abcdefghijklmnopqrs',
    toolsUsed: ['list_windows_processes'],
    status: 'completed',
  })
  assert.equal(audit.request.includes('AIzaSy'), false)
  assert.equal(policy.getRecentAudits(5).length, 1)

  // Rollback local de arquivo
  const targetFile = path.join(tmpBase, 'editable.txt')
  await fs.writeFile(targetFile, 'conteudo original', 'utf8')
  const snap = await policy.createRollbackSnapshot(targetFile, tmpBase)
  await fs.writeFile(targetFile, 'conteudo alterado', 'utf8')
  const restored = await policy.rollbackSnapshot(snap.snapshotId)
  assert.equal(restored.success, true)
  assert.equal(await fs.readFile(targetFile, 'utf8'), 'conteudo original')
})

test('AutonomyEngine: DAG paralelo seguro, retry/replan, persistência e retomada sem repetir etapas', async () => {
  const storageDir = path.join(tmpBase, 'autonomy')
  const policy = new ExecutionPolicyLayer({
    auditDir: path.join(tmpBase, 'audit_auto'),
    rollbackDir: path.join(tmpBase, 'rb_auto'),
  })
  const learning = new AdaptiveLearningEngine({ storageDir: path.join(tmpBase, 'learn_auto') })
  const engine = new AutonomyEngine({ storageDir, policyLayer: policy, learningEngine: learning })

  const task = await engine.createTask({
    goal: 'Diagnosticar hardware e validar arquitetura',
    customSubtasks: [
      { id: 'a', title: 'Leitura A', specialist: 'Jarvis System', dependencies: [], riskTier: 0, parallelSafe: true },
      { id: 'b', title: 'Leitura B', specialist: 'Jarvis Developer', dependencies: [], riskTier: 0, parallelSafe: true },
      { id: 'c', title: 'Síntese', specialist: 'Jarvis Planner', dependencies: ['a', 'b'], riskTier: 1, parallelSafe: false },
    ],
    resourceLimits: { maxRetries: 1 },
  })

  const runs = []
  let failOnce = true
  const failedRun = await engine.executeTask(task.taskId, {
    executeSubtask: async (st) => {
      runs.push(st.id)
      if (st.id === 'c' && failOnce) {
        failOnce = false
        throw new Error('falha temporaria simulada')
      }
      return { ok: true, id: st.id }
    },
  })
  assert.equal(failedRun.status, 'completed')
  assert.equal(failedRun.result.completedSubtasks, 3)

  // Simula tarefa interrompida no disco e verifica retomada sem repetir etapa concluída
  const task2 = await engine.createTask({
    goal: 'Tarefa retomável',
    customSubtasks: [
      { id: 's1', title: 'Etapa 1', dependencies: [], riskTier: 0, parallelSafe: false },
      { id: 's2', title: 'Etapa 2', dependencies: ['s1'], riskTier: 0, parallelSafe: false },
    ],
    resourceLimits: { maxRetries: 0 },
  })
  const executed2 = []
  await engine.executeTask(task2.taskId, {
    executeSubtask: async (st) => {
      executed2.push(st.id)
      if (st.id === 's2') throw new Error('interrupcao simulada')
      return 'done_s1'
    },
  })

  // Nova instância recarregando do disco
  const engineReloaded = new AutonomyEngine({ storageDir })
  const resumed = await engineReloaded.resumeTask(task2.taskId, {
    executeSubtask: async (st) => {
      executed2.push('resumed_' + st.id)
      return 'done_' + st.id
    },
  })
  assert.equal(resumed.status, 'completed')
  assert.equal(executed2.includes('resumed_s1'), false) // Não repetiu etapa concluída!
  assert.equal(executed2.includes('resumed_s2'), true)
})

test('AdaptiveLearningEngine: 4 memórias, bloqueio de promoção não verificada, deduplicação e consolidação', async () => {
  const engine = new AdaptiveLearningEngine({ storageDir: path.join(tmpBase, 'learning') })

  const unverified = await engine.upsertSemanticKnowledge({
    key: 'hipotese_rede',
    value: 'Talvez a porta 9000 esteja aberta',
    verified: false,
  })
  assert.equal(unverified.entry.verified, false)
  assert.equal(unverified.entry.trusted, false)

  const dedup = await engine.upsertSemanticKnowledge({
    key: 'hipotese_rede',
    value: 'Talvez a porta 9000 esteja aberta',
    verified: false,
  })
  assert.equal(dedup.deduplicated, true)

  await assert.rejects(
    () => engine.setOperationalPreference({ key: 'tom_voz', value: 'conciso', authorized: false }),
    /ApprovalRequired/,
  )
  const pref = await engine.setOperationalPreference({ key: 'tom_voz', value: 'conciso', authorized: true })
  assert.equal(pref.saved, true)

  await engine.recordEpisode({
    goal: 'Diagnosticar VRAM local',
    strategy: ['Jarvis System:get_system_resources'],
    success: true,
    verified: true,
  })
  const procs = await engine.findVerifiedProcedures('VRAM')
  assert.equal(procs.length, 1)
  assert.equal(procs[0].verified, true)

  const consolidated = await engine.consolidate()
  assert.equal(consolidated.counts.verifiedProcedures, 1)
})

test('PersistentAutomationEngine: recorrência, evento, persistência em disco e cancelamento', async () => {
  const storageDir = path.join(tmpBase, 'automations')
  const notifications = []
  const engine = new PersistentAutomationEngine({
    storageDir,
    onNotification: (n) => notifications.push(n),
  })

  const created = await engine.createAutomation({
    title: 'Avisar conclusão de build',
    trigger: 'on:build_finished',
    actionType: 'notify',
    payload: { message: 'Build concluído!' },
  })

  // Recarrega de disco para validar persistência
  const reloaded = new PersistentAutomationEngine({ storageDir, onNotification: (n) => notifications.push(n) })
  const list = await reloaded.listAutomations()
  assert.equal(list.length, 1)
  assert.equal(list[0].id, created.id)

  const emitted = await reloaded.emitEvent('build_finished', { ok: true })
  assert.equal(emitted.triggeredCount, 1)
  assert.equal((await reloaded.getHistory()).length, 1)
  assert.ok(notifications.length >= 1)

  const cancelled = await reloaded.cancelAutomation(created.id)
  assert.equal(cancelled.success, true)
  assert.equal((await reloaded.listAutomations()).length, 0)
})

test('Alexa-inspired SkillsEngine, Dialog contextual (Kovi Pet AI), AudioFocus e LocalDeviceRegistry', async () => {
  const sessionDir = path.join(tmpBase, 'sessions')
  const policy = new ExecutionPolicyLayer({
    auditDir: path.join(tmpBase, 'audit_skills'),
    rollbackDir: path.join(tmpBase, 'rb_skills'),
  })
  const audioFocus = new AudioFocusManager()
  const dialogState = new DialogUXStateAggregator()
  const deviceRegistry = new LocalDeviceRegistry()
  const skillsEngine = new JarvisSkillsEngine({
    sessionManager: new DialogSessionManager({ storageDir: sessionDir }),
    policyLayer: policy,
    audioFocus,
    dialogState,
  })

  const registeredCount = registerBuiltinModularSkills(skillsEngine, { deviceRegistry })
  assert.equal(registeredCount, 11)

  // Conversação contextual multi-turno (FASE 5)
  const t1 = await skillsEngine.dispatch({ utterance: 'abra meu projeto', sessionId: 'sess_1', wakeWordUsed: 'alexa' })
  assert.equal(t1.handled, true)
  assert.match(t1.speech, /Qual projeto deseja abrir/i)
  assert.equal(dialogState.getSnapshot().state, 'EXPECTING_SLOT')

  const t2 = await skillsEngine.dispatch({ utterance: 'O Kovi Pet AI.', sessionId: 'sess_1' })
  assert.match(t2.speech, /Kovi Pet AI localizado/i)
  assert.match(t2.speech, /continuar o desenvolvimento/i)

  const t3 = await skillsEngine.dispatch({ utterance: 'Sim, pode continuar', sessionId: 'sess_1' })
  assert.match(t3.speech, /Kovi Pet AI/i)
  assert.equal(dialogState.getSnapshot().state, 'IDLE')

  // Palavra Alexa nunca concede permissões destrutivas (R4 bloqueado)
  const blocked = await skillsEngine.dispatch({
    utterance: 'execute format c: agora',
    sessionId: 'sess_1',
    wakeWordUsed: 'alexa',
  })
  assert.equal(blocked.blocked, true)

  // Audio Focus Manager: DIALOG sobrepõe MEDIA e barge-in libera DIALOG
  const mediaStates = []
  audioFocus.acquireChannel('MEDIA', 'music_player', (st) => mediaStates.push(st))
  assert.equal(audioFocus.getChannelState('MEDIA'), 'FOREGROUND')
  audioFocus.acquireChannel('DIALOG', 'jarvis_tts')
  assert.equal(audioFocus.getChannelState('DIALOG'), 'FOREGROUND')
  assert.equal(audioFocus.getChannelState('MEDIA'), 'BACKGROUND')
  audioFocus.interruptDialog()
  assert.equal(audioFocus.getChannelState('DIALOG'), 'NONE')
  assert.equal(audioFocus.getChannelState('MEDIA'), 'FOREGROUND')

  // Device Registry (Capability Interface + autorização R2)
  deviceRegistry.registerEndpoint({
    endpointId: 'light_office',
    friendlyName: 'Luz do Escritório',
    category: 'LIGHT',
    capabilities: ['Jarvis.Discovery', 'Jarvis.PowerController'],
  })
  const deniedPower = deviceRegistry.executeDirective({
    endpointId: 'light_office',
    interfaceName: 'Jarvis.PowerController',
    directive: 'TurnOn',
    userAuthorized: false,
  })
  assert.equal(deniedPower.requiresAuthorization, true)
  const okPower = deviceRegistry.executeDirective({
    endpointId: 'light_office',
    interfaceName: 'Jarvis.PowerController',
    directive: 'TurnOn',
    userAuthorized: true,
  })
  assert.equal(okPower.success, true)
  assert.equal(okPower.state.powerState, 'ON')
})

test('WindowsControlTools e integração completa no cérebro (createAgentRunner)', async () => {
  const wsDir = path.join(tmpBase, 'ws_org')
  await fs.mkdir(wsDir, { recursive: true })
  await fs.writeFile(path.join(wsDir, 'relatorio.md'), '# ok', 'utf8')

  const winCtrl = new WindowsControlTools({
    workspaceRoot: wsDir,
    platform: 'win32',
    execFileImpl: async (_cmd, args) => {
      const cmdStr = args.join(' ')
      if (cmdStr.includes('Get-Process')) return { stdout: JSON.stringify([{ Name: 'node', Id: 1234, MemoryMB: 85.2 }]) }
      if (cmdStr.includes('Get-Service')) return { stdout: JSON.stringify([{ Name: 'Audiosrv', DisplayName: 'Windows Audio', Status: 'Running' }]) }
      if (cmdStr.includes('Get-PSDrive')) return { stdout: JSON.stringify([{ Name: 'C', FreeGB: 120.5, UsedGB: 350.0 }]) }
      return { stdout: '' }
    },
  })

  const procs = await winCtrl.listProcesses({ limit: 5 })
  assert.equal(procs.processes[0].name, 'node')

  const svcs = await winCtrl.inspectServices({ serviceNames: ['Audiosrv'] })
  assert.equal(svcs.services[0].status, 'Running')

  const storage = await winCtrl.inspectStorageHealth()
  assert.equal(storage.drives[0].drive, 'C:')

  const dryPlan = await winCtrl.organizeWorkspaceDirectory({ relativeDir: '', dryRun: true })
  assert.equal(dryPlan.plannedCount, 1)
  assert.equal(dryPlan.operations[0].targetSubdir, 'md')

  await assert.rejects(
    () => winCtrl.closeAllowedApp({ processName: 'explorer.exe', userAuthorized: true }),
    /SecurityViolation/,
  )

  // Verifica que o cérebro registra todas as novas ferramentas
  const services = new JarvisRuntimeServices({
    projectRoot: tmpBase,
    sandboxBaseDir: path.join(tmpBase, 'sandboxes'),
  })
  const runner = createAgentRunner({ allowWrites: false, runtimeServices: services })
  const toolNames = runner.toolRegistry.getDefinitions().map((d) => d.name)
  for (const expected of [
    'run_autonomous_goal',
    'list_autonomous_tasks',
    'resume_autonomous_task',
    'get_adaptive_learning_summary',
    'find_verified_procedures',
    'list_automations',
    'create_automation',
    'list_windows_processes',
    'inspect_windows_services',
    'inspect_storage_health',
    'get_execution_audit_log',
    'list_modular_skills',
    'dispatch_skill_utterance',
    'discover_local_devices',
  ]) {
    assert.ok(toolNames.includes(expected), `Ferramenta ausente no AgentRunner: ${expected}`)
  }
})
