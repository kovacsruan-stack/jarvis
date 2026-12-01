import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import os from 'node:os'
import fs from 'node:fs/promises'
import { PracticalTools } from '../bridge/agent/practical_tools.mjs'

const testDir = path.join(os.tmpdir(), 'jarvis_test_practical_' + process.pid)

test.before(async () => {
  await fs.mkdir(testDir, { recursive: true })
  await fs.writeFile(path.join(testDir, 'sample.txt'), 'Linha 1: Hello JARVIS\nLinha 2: Teste de busca\nLinha 3: Outra linha', 'utf8')
})

test.after(async () => {
  await fs.rm(testDir, { recursive: true, force: true }).catch(() => {})
})

test('PracticalTools.searchDocument: encontra linhas correspondentes', async () => {
  const tools = new PracticalTools({ baseDir: testDir })
  const result = await tools.searchDocument({ relativePath: 'sample.txt', query: 'busca' })

  assert.equal(result.totalMatches, 1)
  assert.equal(result.matches[0].line, 2)
  assert.ok(result.matches[0].snippet.includes('Teste de busca'))
})

test('PracticalTools.searchDocument: bloqueia path traversal', async () => {
  const tools = new PracticalTools({ baseDir: testDir })
  await assert.rejects(
    () => tools.searchDocument({ relativePath: '../../../../windows/system32/cmd.exe', query: 'cmd' }),
    /viola os limites/
  )
})

test('PracticalTools.searchDocument: bloqueia caminhos irmãos com prefixo semelhante', async () => {
  const siblingDir = `${testDir}-evil`
  await fs.mkdir(siblingDir, { recursive: true })
  await fs.writeFile(path.join(siblingDir, 'secret.txt'), 'conteúdo externo', 'utf8')

  const tools = new PracticalTools({ baseDir: testDir })
  await assert.rejects(
    () => tools.searchDocument({
      relativePath: `../${path.basename(siblingDir)}/secret.txt`,
      query: 'externo'
    }),
    /viola os limites/
  )

  await fs.rm(siblingDir, { recursive: true, force: true })
})

test('PracticalTools.analyzeProjectCode: conta arquivos e extensoes', async () => {
  const tools = new PracticalTools({ baseDir: testDir })
  const stats = await tools.analyzeProjectCode()

  assert.ok(stats.totalFiles >= 1)
  assert.equal(stats.extensionCounts['.txt'], 1)
})

test('PracticalTools.manageTasks: suporta ciclo completo add, list, complete, delete com workspace', async () => {
  const taskStorePath = path.join(testDir, '.jarvis', 'tasks.json')
  const tools = new PracticalTools({ baseDir: testDir, taskStorePath })

  // 1. Add
  const addRes = await tools.manageTasks({
    action: 'add',
    workspace: 'development',
    task: { title: 'Implementar testes', priority: 'high' }
  })
  assert.equal(addRes.success, true)
  assert.equal(addRes.task.status, 'pending')
  const taskId = addRes.task.id

  // 2. List
  const listRes = await tools.manageTasks({ action: 'list', workspace: 'development' })
  assert.equal(listRes.count >= 1, true)
  assert.equal(listRes.summary.pending >= 1, true)
  assert.equal(listRes.summary.completed, 0)

  // 3. Update
  const updateRes = await tools.manageTasks({
    action: 'update',
    workspace: 'development',
    taskId,
    task: { title: 'Implementar testes de integração', priority: 'high' },
  })
  assert.equal(updateRes.success, true)
  assert.equal(updateRes.task.title, 'Implementar testes de integração')

  // 4. Complete
  const compRes = await tools.manageTasks({ action: 'complete', workspace: 'development', taskId })
  assert.equal(compRes.success, true)
  assert.equal(compRes.task.status, 'completed')

  // 5. Delete
  const delRes = await tools.manageTasks({ action: 'delete', workspace: 'development', taskId })
  assert.equal(delRes.success, true)
})

test('PracticalTools.compareTexts: calcula diferencas e similaridade', () => {
  const tools = new PracticalTools({ baseDir: testDir })
  const textA = 'linha 1\nlinha 2\nlinha 3'
  const textB = 'linha 1\nlinha modificada\nlinha 3'

  const diff = tools.compareTexts({ textA, textB })
  assert.equal(diff.linesCountA, 3)
  assert.equal(diff.linesCountB, 3)
  assert.equal(diff.additionsCount, 1)
  assert.equal(diff.deletionsCount, 1)
  assert.ok(diff.similarityScore > 0 && diff.similarityScore < 1.0)
})

test('PracticalTools.networkDiagnostic: verifica localhost ou rejeita host fora da allowlist', async () => {
  const tools = new PracticalTools({ baseDir: testDir })

  // Rejeição de host arbitrário e portas inválidas
  await assert.rejects(
    () => tools.networkDiagnostic({ host: 'malicious-domain.com' }),
    /allowlist segura/
  )
  await assert.rejects(
    () => tools.networkDiagnostic({ host: '127.0.0.1', port: 70000 }),
    /porta deve ser um inteiro/
  )

  // Diagnóstico seguro em 127.0.0.1
  const diag = await tools.networkDiagnostic({ host: '127.0.0.1', port: 19999 })
  assert.equal(diag.host, '127.0.0.1')
  assert.ok(['port_closed', 'error', 'reachable', 'timeout'].includes(diag.status))
})

test('PracticalTools.getActivityReport: retorna metricas da sessao', () => {
  const tools = new PracticalTools({ baseDir: testDir })
  const report = tools.getActivityReport({ totalTurns: 10, toolsUsed: 4, cacheHits: 2, activeWorkspace: 'ads' })

  assert.equal(report.totalTurnsProcessed, 10)
  assert.equal(report.toolsUsedCount, 4)
  assert.equal(report.cacheHits, 2)
  assert.equal(report.activeWorkspace, 'ads')
})

test('PracticalTools.exportReport: grava arquivo Markdown seguro', async () => {
  const tools = new PracticalTools({ baseDir: testDir })
  const result = await tools.exportReport({
    targetFile: 'reports/audit.md',
    title: 'Auditoria de Teste',
    content: 'Tudo funcionando perfeitamente.'
  })

  assert.equal(result.success, true)
  const savedContent = await fs.readFile(path.join(testDir, 'reports/audit.md'), 'utf8')
  assert.ok(savedContent.includes('# Auditoria de Teste'))
  assert.ok(savedContent.includes('Tudo funcionando perfeitamente.'))
})

test('PracticalTools.manageTasks: mantém tarefas após reinicializar a instância e isola workspaces', async () => {
  const taskStorePath = path.join(testDir, '.jarvis', 'persistent-tasks.json')
  const firstInstance = new PracticalTools({ baseDir: testDir, taskStorePath })
  const created = await firstInstance.manageTasks({
    action: 'add',
    workspace: 'studio_rk',
    task: { title: 'Revisar agenda', description: 'Confirmar horários', dueDate: '2026-12-01', priority: 'high' },
  })

  const secondInstance = new PracticalTools({ baseDir: testDir, taskStorePath })
  const persisted = await secondInstance.manageTasks({ action: 'list', workspace: 'studio_rk' })
  const isolated = await secondInstance.manageTasks({ action: 'list', workspace: 'development' })

  assert.equal(persisted.count, 1)
  assert.equal(persisted.tasks[0].id, created.task.id)
  assert.equal(persisted.tasks[0].dueDate, '2026-12-01')
  assert.equal(isolated.count, 0)
})

test('PracticalTools.manageTasks: serializa gravações concorrentes e valida entrada', async () => {
  const taskStorePath = path.join(testDir, '.jarvis', 'concurrent-tasks.json')
  const tools = new PracticalTools({ baseDir: testDir, taskStorePath })
  const results = await Promise.all(
    Array.from({ length: 20 }, (_, index) => tools.manageTasks({
      action: 'add',
      workspace: 'development',
      task: { title: 'Tarefa ' + index },
    })),
  )
  const list = await tools.manageTasks({ action: 'list', workspace: 'development' })

  assert.equal(results.every((result) => result.success), true)
  assert.equal(list.count, 20)
  await assert.rejects(
    () => tools.manageTasks({ action: 'add', workspace: '../outside', task: { title: 'Inválida' } }),
    /workspace deve conter/,
  )
  await assert.rejects(
    () => tools.manageTasks({ action: 'add', workspace: 'development', task: { title: 'Data inválida', dueDate: '2026-02-30' } }),
    /dueDate deve ser uma data válida/,
  )
  await assert.rejects(
    () => tools.manageTasks({ action: 'add', workspace: 'development', task: { title: 'api_key=sk_live_1234567890abcdef' } }),
    /não podem armazenar/,
  )
})

test('PracticalTools.manageTasks: não sobrescreve arquivo persistente corrompido', async () => {
  const taskStorePath = path.join(testDir, '.jarvis', 'corrupt-tasks.json')
  await fs.mkdir(path.dirname(taskStorePath), { recursive: true })
  await fs.writeFile(taskStorePath, '{invalid-json', 'utf8')
  const tools = new PracticalTools({ baseDir: testDir, taskStorePath })

  await assert.rejects(
    () => tools.manageTasks({ action: 'add', workspace: 'personal', task: { title: 'Não sobrescrever' } }),
    /corrompido/,
  )
  assert.equal(await fs.readFile(taskStorePath, 'utf8'), '{invalid-json')
})
