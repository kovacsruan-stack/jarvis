import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import {
  SelfCodingSandboxManager,
  EngineeringTools,
  createEvolutionInspectionToolDefinitions,
  createPluginScaffoldToolDefinition,
  analyzeSourceFile,
  analyzeSandboxChanges,
  mapProjectArchitecture,
  createCodebaseMapToolDefinition,
  JarvisRuntimeServices,
  createAgentRunner,
} from '../bridge/agent/index.mjs'

const testRoot = path.join(os.tmpdir(), 'jarvis_test_evolution_40_' + process.pid)
const sandboxRoot = path.join(os.tmpdir(), 'jarvis_test_evolution_40_sandboxes_' + process.pid)

test.before(async () => {
  await fs.mkdir(testRoot, { recursive: true })
  await fs.mkdir(sandboxRoot, { recursive: true })
  await fs.writeFile(
    path.join(testRoot, 'package.json'),
    JSON.stringify({ name: 'jarvis-test', private: true, type: 'module' }, null, 2),
    'utf8',
  )
})

test.after(async () => {
  await fs.rm(testRoot, { recursive: true, force: true }).catch(() => {})
  await fs.rm(sandboxRoot, { recursive: true, force: true }).catch(() => {})
})

test('StaticAnalyzer: detecta segredos, eval, FREE_ONLY_MODE=false, JSON inválido e chaves desbalanceadas', () => {
  const cleanFindings = analyzeSourceFile(
    'src/ok.mjs',
    'export function add(a, b) {\n  return a + b\n}\n',
  )
  assert.equal(cleanFindings.length, 0)

  const secretFindings = analyzeSourceFile(
    'src/leak.mjs',
    'export const key = "sk-live-1234567890abcdefghijklmnop"\n',
  )
  assert.ok(secretFindings.some((f) => f.ruleId === 'secret_openai_key' && f.severity === 'high'))

  const dangerFindings = analyzeSourceFile(
    'src/danger.mjs',
    'export const run = (x) => eval(x)\nexport const FREE_ONLY_MODE = false\n',
  )
  assert.ok(dangerFindings.some((f) => f.ruleId === 'danger_eval'))
  assert.ok(dangerFindings.some((f) => f.ruleId === 'policy_disable_free_only'))

  const syntaxFindings = analyzeSourceFile('src/broken.mjs', 'export function bad() { return (1 + 2 }\n')
  assert.ok(syntaxFindings.some((f) => f.ruleId === 'unbalanced_syntax'))

  const jsonFindings = analyzeSourceFile('config/bad.json', '{ "broken": true, }')
  assert.ok(jsonFindings.some((f) => f.ruleId === 'invalid_json_syntax'))

  const pyFindings = analyzeSourceFile('scripts/run.py', 'import subprocess\nsubprocess.run("dir", shell=True)\n')
  assert.ok(pyFindings.some((f) => f.ruleId === 'danger_py_shell_true'))
})

test('SelfCodingSandboxManager: runQualityGate inclui staticAudit e cleanupExpiredSandboxes limpa antigas', async () => {
  const manager = new SelfCodingSandboxManager({
    repoRoot: testRoot,
    sandboxBaseDir: sandboxRoot,
  })

  const sb = await manager.createEvolutionSandbox('static-audit-test')
  await manager.applyCodeChange({
    sandboxId: sb.sandboxId,
    relativePath: 'src/clean_module.mjs',
    content: 'export const greet = (name) => `Olá, ${name}!`\n',
  })

  const gateClean = await manager.runQualityGate({ sandboxId: sb.sandboxId })
  assert.equal(gateClean.passed, false)
  assert.equal(gateClean.details.reason, 'execution_isolation_not_configured')
  assert.equal(gateClean.staticAudit.clean, true)
  assert.equal(gateClean.staticAudit.filesScanned, 1)

  const proposalClean = manager.proposeMerge(sb.sandboxId, 'Módulo limpo')
  assert.equal(proposalClean.staticAuditClean, true)
  assert.equal(proposalClean.staticFindingsCount, 0)

  // Adiciona arquivo com vulnerabilidade e valida que o audit estático detecta
  await manager.applyCodeChange({
    sandboxId: sb.sandboxId,
    relativePath: 'src/unsafe.mjs',
    content: 'export const bad = (code) => new Function(code)()\n',
  })
  const auditDirty = await analyzeSandboxChanges(manager, sb.sandboxId)
  assert.equal(auditDirty.clean, false)
  assert.ok(auditDirty.highSeverityCount >= 1)

  // Simula sandbox antiga para testar cleanupExpiredSandboxes
  const internal = manager.activeSandboxes.get(sb.sandboxId)
  internal.createdAt = new Date(Date.now() - 48 * 60 * 60 * 1000).toISOString()
  const cleanup = await manager.cleanupExpiredSandboxes(24 * 60 * 60 * 1000)
  assert.equal(cleanup.removedCount, 1)
  assert.equal(manager.listActiveSandboxes().length, 0)
})

test('EngineeringTools.generatePluginScaffold e createEvolutionInspectionToolDefinitions', async () => {
  const manager = new SelfCodingSandboxManager({
    repoRoot: testRoot,
    sandboxBaseDir: sandboxRoot,
  })
  const tools = new EngineeringTools({ baseDir: testRoot, sandboxManager: manager })

  await assert.rejects(
    () => tools.generatePluginScaffold({
      pluginName: 'weather_helper',
      description: 'Consulta clima local',
    }),
    /SecurityViolation/,
  )

  const sb = await manager.createEvolutionSandbox('plugin-scaffold')
  const scaffoldTool = createPluginScaffoldToolDefinition({ baseDir: testRoot, sandboxManager: manager })
  const res = await scaffoldTool.handler({
    sandboxId: sb.sandboxId,
    pluginName: 'weather_helper',
    description: 'Consulta clima local',
    toolName: 'check_weather',
    toolDescription: 'Verifica clima da cidade informada',
  })

  assert.equal(res.success, true)
  assert.equal(res.isolated, true)
  assert.equal(res.requiresR2ApprovalToLoad, true)
  assert.ok(res.createdFiles.includes('plugins/weather_helper/index.mjs'))
  assert.ok(res.createdFiles.includes('plugins/weather_helper/weather_helper.test.mjs'))

  const gate = await manager.runQualityGate({ sandboxId: sb.sandboxId })
  assert.equal(gate.staticAudit.clean, true)
  assert.equal(gate.staticAudit.filesScanned, 2)

  const inspectDefs = createEvolutionInspectionToolDefinitions(manager)
  assert.equal(inspectDefs.length, 3)
  const listed = await inspectDefs[0].handler({})
  assert.equal(listed.sandboxes.length, 1)
  assert.equal(listed.sandboxes[0].sandboxId, sb.sandboxId)

  const inspected = await inspectDefs[1].handler({ sandboxId: sb.sandboxId })
  assert.equal(inspected.found, true)
  assert.equal(inspected.modifiedFiles.length, 2)

  const reviewBundle = await inspectDefs[2].handler({ sandboxId: sb.sandboxId })
  assert.equal(reviewBundle.requiresR2Approval, true)
  assert.equal(reviewBundle.filesCount, 2)
  assert.equal(reviewBundle.staticAudit.clean, true)
  assert.ok(reviewBundle.files.every((f) => f.changeType === 'created'))

  await manager.discardSandbox(sb.sandboxId)
})

test('CodebaseMap: mapeia módulos, símbolos e bloqueia traversal e diretórios sensíveis', async () => {
  await fs.mkdir(path.join(testRoot, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(testRoot, 'src', 'engine.mjs'),
    "import { helper } from './helper.mjs'\nexport class Engine {}\nexport function startEngine() { return helper() }\n",
    'utf8',
  )
  await fs.writeFile(
    path.join(testRoot, 'src', 'helper.mjs'),
    'export const helper = () => true\n',
    'utf8',
  )

  const map = await mapProjectArchitecture({ baseDir: testRoot, subdirectory: 'src' })
  assert.equal(map.totalModules, 2)
  assert.equal(map.languageCounts['.mjs'], 2)
  const engine = map.modules.find((m) => m.path === 'src/engine.mjs')
  assert.ok(engine.symbols.includes('class:Engine'))
  assert.ok(engine.symbols.includes('fn:startEngine'))
  assert.ok(engine.imports.includes('./helper.mjs'))

  await assert.rejects(
    () => mapProjectArchitecture({ baseDir: testRoot, subdirectory: '../outside' }),
    /SecurityViolation/,
  )
  await assert.rejects(
    () => mapProjectArchitecture({ baseDir: testRoot, subdirectory: '.git' }),
    /SecurityViolation/,
  )

  const toolDef = createCodebaseMapToolDefinition({ baseDir: testRoot })
  assert.equal(toolDef.name, 'inspect_project_architecture')
  const toolRes = await toolDef.handler({ subdirectory: 'src', maxDepth: 3, includeSymbols: true })
  assert.equal(toolRes.totalModules, 2)
})

test('JarvisRuntimeServices: telemetria sanitizada, broadcast de alertas e integração com createAgentRunner', async () => {
  const services = new JarvisRuntimeServices({
    projectRoot: testRoot,
    sandboxBaseDir: sandboxRoot,
    tickIntervalMs: 50,
  })

  const receivedAlerts = []
  const unsubscribe = services.subscribeAlerts((alert) => receivedAlerts.push(alert))

  services.start()
  services._handleAlert({
    type: 'hardware_pressure',
    level: 'warning',
    message: 'VRAM acima de 85%',
  })

  assert.equal(receivedAlerts.length, 1)
  assert.equal(receivedAlerts[0].type, 'hardware_pressure')

  const telemetry = services.getTelemetry()
  assert.equal(telemetry.ok, true)
  assert.equal(telemetry.version, '4.0')
  assert.equal(telemetry.scheduler.running, true)
  assert.ok(telemetry.scheduler.jobsCount >= 1)
  assert.equal(telemetry.recentAlerts.length, 1)

  const runner = createAgentRunner({ allowWrites: false, runtimeServices: services })
  const toolNames = runner.toolRegistry.getDefinitions().map((t) => t.name)
  for (const expected of [
    'create_evolution_sandbox',
    'run_sandbox_quality_gate',
    'propose_evolution',
    'list_evolution_sandboxes',
    'inspect_sandbox_proposal',
    'get_sandbox_review_bundle',
    'inspect_project_architecture',
    'generate_plugin_scaffold',
    'develop_software_feature',
    'list_active_plugins',
    'unload_plugin',
    'list_scheduled_tasks',
    'toggle_scheduled_task',
    'inspect_local_web_app',
  ]) {
    assert.ok(toolNames.includes(expected), `Ferramenta 4.0 ausente no AgentRunner: ${expected}`)
  }

  unsubscribe()
  services.stop()
  await services.scheduler.waitForIdle()
})
