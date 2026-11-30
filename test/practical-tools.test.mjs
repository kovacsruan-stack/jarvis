import test from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import fs from 'node:fs/promises'
import { PracticalTools } from '../bridge/agent/practical_tools.mjs'

const testDir = path.resolve('test_scratch_practical')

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

test('PracticalTools.manageTasks: suporta ciclo completo add, list, complete, delete com workspace', () => {
  const tools = new PracticalTools({ baseDir: testDir })

  // 1. Add
  const addRes = tools.manageTasks({
    action: 'add',
    workspace: 'development',
    task: { title: 'Implementar testes', priority: 'high' }
  })
  assert.equal(addRes.success, true)
  assert.equal(addRes.task.status, 'pending')
  const taskId = addRes.task.id

  // 2. List
  const listRes = tools.manageTasks({ action: 'list', workspace: 'development' })
  assert.equal(listRes.count >= 1, true)

  // 3. Complete
  const compRes = tools.manageTasks({ action: 'complete', workspace: 'development', taskId })
  assert.equal(compRes.success, true)
  assert.equal(compRes.task.status, 'completed')

  // 4. Delete
  const delRes = tools.manageTasks({ action: 'delete', workspace: 'development', taskId })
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
